import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Rate, Counter } from 'k6/metrics';

// Per-workflow latency trends aligned with performance/thresholds/targets.json
const tHealth = new Trend('sdk_health_ms', true);
const tWebSsr = new Trend('sdk_web_ssr_ms', true);
const tOfferingsStaff = new Trend('sdk_crud_offerings_staff_ms', true);
const tGradebookFull = new Trend('sdk_gradebook_full_ms', true);
const tPubListStaff = new Trend('sdk_publication_list_staff_ms', true);
const tPubListStudent = new Trend('sdk_publication_list_student_ms', true);
const tEvidenceStudent = new Trend('sdk_evidence_student_drilldown_ms', true);
const tAnalyticsProgram = new Trend('sdk_analytics_cohort_program_ms', true);
const tAnalyticsTrends = new Trend('sdk_analytics_trends_ms', true);
const errRate = new Rate('outcometrik_error_rate');
const workflowIters = new Counter('outcometrik_workflow_iterations');

const BASE_URL = (__ENV.BASE_URL || '').replace(/\/+$/, '');
const PASSWORD = __ENV.DEMO_PASSWORD;
const STAFF_USERNAME = __ENV.STAFF_USERNAME;
const STUDENT_USERNAME = __ENV.STUDENT_USERNAME;
if (!BASE_URL || !PASSWORD || !STAFF_USERNAME || !STUDENT_USERNAME) {
  throw new Error('BASE_URL, DEMO_PASSWORD, STAFF_USERNAME, and STUDENT_USERNAME are required');
}
const SCENARIO = __ENV.SCENARIO || 'smoke';
const SOAK_DURATION = __ENV.SOAK_DURATION || '3m';
const SCALE_VUS = Number(__ENV.SCALE_VUS || 25);
const SCALE_DURATION = __ENV.SCALE_DURATION || '30s';
const CHAOS_VUS = Number(__ENV.CHAOS_VUS || 10);
const CHAOS_DURATION = __ENV.CHAOS_DURATION || '50s';

function buildOptions() {
  const base = {
    insecureSkipTLSVerify: true,
    summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
    thresholds: {
      http_req_failed: ['rate<0.05'],
    },
  };
  if (SCENARIO === 'smoke') {
    return { ...base, vus: 2, duration: '20s' };
  }
  if (SCENARIO === 'load') {
    return {
      ...base,
      stages: [
        { duration: '15s', target: 10 },
        { duration: '45s', target: 20 },
        { duration: '15s', target: 0 },
      ],
    };
  }
  if (SCENARIO === 'stress') {
    return {
      ...base,
      stages: [
        { duration: '15s', target: 5 },
        { duration: '20s', target: 15 },
        { duration: '20s', target: 30 },
        { duration: '20s', target: 50 },
        { duration: '20s', target: 75 },
        { duration: '20s', target: 100 },
        { duration: '15s', target: 0 },
      ],
    };
  }
  if (SCENARIO === 'spike') {
    return {
      ...base,
      stages: [
        { duration: '15s', target: 5 },
        { duration: '10s', target: 80 },
        { duration: '25s', target: 80 },
        { duration: '10s', target: 5 },
        { duration: '20s', target: 5 },
        { duration: '5s', target: 0 },
      ],
    };
  }
  if (SCENARIO === 'soak') {
    return {
      ...base,
      stages: [
        { duration: '15s', target: 20 },
        { duration: SOAK_DURATION, target: 20 },
        { duration: '15s', target: 0 },
      ],
    };
  }
  if (SCENARIO === 'scale_ab') {
    return { ...base, vus: SCALE_VUS, duration: SCALE_DURATION };
  }
  if (SCENARIO === 'chaos') {
    return { ...base, vus: CHAOS_VUS, duration: CHAOS_DURATION };
  }
  return { ...base, vus: 5, duration: '20s' };
}

export const options = buildOptions();

function safeJson(res) {
  try {
    return res.json();
  } catch {
    return null;
  }
}

function loginOnce(username) {
  http.cookieJar().clear(BASE_URL);
  const s = http.get(`${BASE_URL}/api/auth/session/`);
  const csrf = (s.cookies.csrftoken && s.cookies.csrftoken[0] && s.cookies.csrftoken[0].value) || '';
  const res = http.post(
    `${BASE_URL}/api/auth/login/`,
    JSON.stringify({ username, password: PASSWORD }),
    {
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': csrf,
        Referer: `${BASE_URL}/`,
      },
      cookies: { csrftoken: csrf },
    },
  );
  if (res.status !== 200) {
    throw new Error(`setup() login failed for ${username}: HTTP ${res.status} ${res.body}`);
  }
  const sessionid = (res.cookies.sessionid && res.cookies.sessionid[0] && res.cookies.sessionid[0].value) || '';
  const newCsrf = (res.cookies.csrftoken && res.cookies.csrftoken[0] && res.cookies.csrftoken[0].value) || csrf;
  http.cookieJar().clear(BASE_URL);
  return { sessionid, csrftoken: newCsrf };
}

export function setup() {
  // Authenticate 2 personas ONCE (well within LoginThrottle 10/min) and discover live seeded IDs
  const staffCookies = loginOnce(STAFF_USERNAME);
  const studentCookies = loginOnce(STUDENT_USERNAME);

  const staffParams = { cookies: staffCookies };
  const studentParams = { cookies: studentCookies };

  let offeringId = null;
  const rOff = http.get(`${BASE_URL}/api/v1/offerings/`, staffParams);
  if (rOff.status === 200) {
    const body = safeJson(rOff);
    const items = Array.isArray(body) ? body : (body && body.results) || [];
    if (items.length > 0) offeringId = items[0].id;
  }

  let programId = null;
  const rProg = http.get(`${BASE_URL}/api/v1/programs/`, staffParams);
  if (rProg.status === 200) {
    const body = safeJson(rProg);
    const items = Array.isArray(body) ? body : (body && body.results) || [];
    if (items.length > 0) programId = items[0].id;
  }

  let publicationId = null;
  const rPub = http.get(`${BASE_URL}/api/v1/publications/`, studentParams);
  if (rPub.status === 200) {
    const body = safeJson(rPub);
    const items = Array.isArray(body) ? body : (body && body.results) || [];
    if (items.length > 0) publicationId = items[0].id;
  }

  return { staffCookies, studentCookies, offeringId, programId, publicationId };
}

export default function (data) {
  const h = http.get(`${BASE_URL}/api/health/status`, { tags: { workflow: 'health' } });
  tHealth.add(h.timings.duration);
  const hOk = check(h, { 'health 200': (r) => r.status === 200 });
  errRate.add(!hOk);

  if (__ITER % 5 === 0) {
    const w = http.get(`${BASE_URL}/`, { tags: { workflow: 'web_ssr' } });
    tWebSsr.add(w.timings.duration);
    errRate.add(w.status !== 200);
  }

  const isStaff = (__VU % 2) === 1;
  if (isStaff) {
    const params = (wf) => ({ cookies: data.staffCookies, tags: { workflow: wf } });

    const rOff = http.get(`${BASE_URL}/api/v1/offerings/`, params('crud_offerings_staff'));
    tOfferingsStaff.add(rOff.timings.duration);
    errRate.add(rOff.status !== 200);

    if (data.offeringId) {
      const rGrades = http.get(`${BASE_URL}/api/v1/grades/?offering=${data.offeringId}`, params('gradebook_full'));
      tGradebookFull.add(rGrades.timings.duration);
      errRate.add(rGrades.status !== 200);
    }

    const rPub = http.get(`${BASE_URL}/api/v1/publications/`, params('publication_list_staff'));
    tPubListStaff.add(rPub.timings.duration);
    errRate.add(rPub.status !== 200);

    if (data.programId) {
      const rAna = http.get(
        `${BASE_URL}/api/v1/analytics/cohort/?program_id=${data.programId}`,
        params('analytics_cohort_program'),
      );
      tAnalyticsProgram.add(rAna.timings.duration);
      errRate.add(rAna.status !== 200);

      const rTr = http.get(
        `${BASE_URL}/api/v1/analytics/trends/?program_id=${data.programId}&po_set_version=2`,
        params('analytics_trends'),
      );
      tAnalyticsTrends.add(rTr.timings.duration);
      errRate.add(rTr.status !== 200);
    }
  } else {
    const params = (wf) => ({ cookies: data.studentCookies, tags: { workflow: wf } });

    const rWs = http.get(`${BASE_URL}/api/v1/workspaces/student/`, params('student_workspace'));
    errRate.add(rWs.status !== 200);

    const rPub = http.get(`${BASE_URL}/api/v1/publications/`, params('publication_list_student'));
    tPubListStudent.add(rPub.timings.duration);
    errRate.add(rPub.status !== 200);

    if (data.publicationId) {
      const rEv = http.get(
        `${BASE_URL}/api/v1/publications/${data.publicationId}/student-profile/`,
        params('evidence_student_drilldown'),
      );
      tEvidenceStudent.add(rEv.timings.duration);
      errRate.add(rEv.status !== 200);
    }
  }

  workflowIters.add(1);
  sleep(0.15);
}
