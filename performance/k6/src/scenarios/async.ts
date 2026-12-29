import type { Options } from 'k6/options';
import http from 'k6/http';
import { check, sleep } from 'k6';
import { sha256 } from 'k6/crypto';
import { signIn, signOut } from '@outcometrik/access';
import { buildSummaryHandler, loadConfig } from '../config';
import { installK6Transport } from '../transport';

const config = loadConfig();
installK6Transport(config.baseUrl);
const peakVus = Number.parseInt(__ENV.ASYNC_PEAK_VUS ?? '10', 10) || 10;
const pollLimit = Number.parseInt(__ENV.ASYNC_POLL_LIMIT ?? '120', 10) || 120;

export const options: Options = {
  stages: [
    { duration: __ENV.ASYNC_WARMUP ?? '15s', target: 2 },
    { duration: __ENV.ASYNC_PRESSURE_RAMP ?? '15s', target: peakVus },
    { duration: __ENV.ASYNC_PRESSURE_HOLD ?? '45s', target: peakVus },
    { duration: __ENV.ASYNC_RECOVERY ?? '30s', target: 2 },
    { duration: '10s', target: 0 },
  ],
  thresholds: { http_req_failed: ['rate<0.05'], checks: ['rate>0.95'] },
  tags: { scenario: 'async-resilience' },
};

type Json = Record<string, unknown>;

function request(method: string, path: string, body?: Json): Json | null {
  const csrf =
    http.cookieJar().cookiesForURL(config.baseUrl).csrftoken?.[0] ?? '';
  const response = http.request(
    method,
    `${config.baseUrl}${path}`,
    body ? JSON.stringify(body) : null,
    {
      headers: {
        'Content-Type': 'application/json',
        ...(csrf ? { 'X-CSRFToken': csrf } : {}),
      },
      tags: { name: `${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')}` },
      timeout: '30s',
    },
  );
  check(response, {
    [`${method} ${path} accepted`]: (r) => r.status >= 200 && r.status < 300,
  });
  if (response.status < 200 || response.status >= 300) return null;
  try {
    return JSON.parse(String(response.body)) as Json;
  } catch {
    return null;
  }
}

function submit(path: string, payload: Json, key: string): string | null {
  const csrf =
    http.cookieJar().cookiesForURL(config.baseUrl).csrftoken?.[0] ?? '';
  const response = http.post(
    `${config.baseUrl}${path}`,
    JSON.stringify(payload),
    {
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
        ...(csrf ? { 'X-CSRFToken': csrf } : {}),
      },
      tags: { name: `POST ${path}` },
      timeout: '30s',
    },
  );
  check(response, { [`async ${path} accepted`]: (r) => r.status === 202 });
  if (response.status !== 202) return null;
  let responsePayload: Json;
  try {
    responsePayload = JSON.parse(String(response.body)) as Json;
  } catch {
    return null;
  }
  return typeof responsePayload.job_id === 'string'
    ? responsePayload.job_id
    : null;
}

function waitForJob(jobId: string): Json | null {
  for (let attempt = 0; attempt < pollLimit; attempt += 1) {
    const job = request('GET', `/api/v1/jobs/${jobId}/`);
    if (
      job &&
      typeof job.status === 'string' &&
      ['succeeded', 'failed', 'cancelled'].includes(job.status)
    )
      return job;
    sleep(0.5);
  }
  return null;
}

async function runAsyncWorkload(): Promise<void> {
  const suffix = `${__VU}-${__ITER}-${Date.now()}`;
  await signIn(config.instructorUser, config.userPassword);
  const instructor = request('GET', '/api/v1/workspaces/instructor/');
  const offerings = Array.isArray(instructor?.offerings)
    ? (instructor.offerings as Json[])
    : [];
  const offering = offerings[0];
  check(instructor, { 'async dataset has offering': () => Boolean(offering) });
  if (!offering) return;

  const template = request(
    'GET',
    `/api/v1/grades/import/template/?offering=${String(offering.id)}`,
  );
  const csv = template?.sample_csv;
  if (typeof csv !== 'string') return;
  if (__VU === 1 && __ITER === 0) {
    const importJob = submit(
      '/api/v1/grades/import/apply/',
      {
        offering: offering.id,
        csv_text: csv,
        idempotency_key: `perf-async-import-${suffix}`,
        file_checksum: sha256(csv, 'hex'),
        expected_input_revision: null,
        filename: 'perf-async.csv',
      },
      `perf-async-import-${suffix}`,
    );
    if (importJob) waitForJob(importJob);
  }

  const scoreJob = submit(
    '/api/v1/calculation-runs/offering/async/',
    { offering: offering.id },
    `perf-async-score-${suffix}`,
  );
  let run: Json | null = null;
  if (scoreJob) {
    const completed = waitForJob(scoreJob);
    const result = completed?.result as Json | undefined;
    const runId = result?.run_id;
    if (typeof runId === 'string')
      run = request('GET', `/api/v1/calculation-runs/${runId}/`);
  }

  await signOut();
  await signIn(config.coordinatorUser, config.userPassword);
  const coordinator = request('GET', '/api/v1/workspaces/coordinator/');
  const coordinatorOfferings = Array.isArray(coordinator?.offerings)
    ? (coordinator.offerings as Json[])
    : [];
  const coordinatorPrograms = Array.isArray(coordinator?.programs)
    ? (coordinator.programs as Json[])
    : [];
  const programId =
    (offering.program_id as string | undefined) ??
    (coordinatorOfferings[0]?.program_id as string | undefined) ??
    (coordinatorPrograms[0]?.id as string | undefined);
  if (run && programId && __VU === 1) {
    const currentPublications = request(
      'GET',
      `/api/v1/publications/?program=${programId}&offering=${String(offering.id)}`,
    );
    const currentItems = Array.isArray(currentPublications?.results)
      ? (currentPublications.results as Json[])
      : Array.isArray(currentPublications)
        ? (currentPublications as unknown as Json[])
        : [];
    const currentSeries = Array.isArray(currentItems)
      ? currentItems
          .filter((item: Json) => item.offering === offering.id)
          .map((item: Json) => Number(item.series_version) || 0)
      : [];
    const expectedSeriesVersion =
      currentSeries.length > 0 ? Math.max(...currentSeries) : 0;
    const publicationJob = submit(
      '/api/v1/publications/async/',
      {
        run: run.id,
        expected_series_version: expectedSeriesVersion,
        expected_input_hash: run.input_hash,
        audience: 'faculty',
        idempotency_key: `perf-async-publication-${suffix}`,
      },
      `perf-async-publication-${suffix}`,
    );
    if (publicationJob) waitForJob(publicationJob);
  }
  const publications = programId
    ? request('GET', `/api/v1/publications/?program=${programId}`)
    : null;
  const publicationItems = Array.isArray(publications?.results)
    ? (publications.results as Json[])
    : Array.isArray(publications)
      ? (publications as unknown as Json[])
      : [];
  const publication = publicationItems[0];
  if (publication && programId) {
    const reportJob = request(
      'GET',
      `/api/v1/reports/exports/?publication_id=${String(publication.id)}&format=csv&scope=cohort&program_id=${programId}`,
    );
    if (typeof reportJob?.job_id === 'string') waitForJob(reportJob.job_id);
  }
  await signOut();
}

export default async function asyncScenario(): Promise<void> {
  await runAsyncWorkload();
}

export const handleSummary = buildSummaryHandler('async-resilience');
