#!/usr/bin/env python3
"""Collect run-scoped durable job evidence from the isolated Django database."""

from __future__ import annotations

import argparse
import json
import os
import platform
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "apps/api"))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

import django

django.setup()

from django.db import connection
from django.utils.dateparse import parse_datetime
from jobs.models import Job, OutboxMessage
from access.models import AuditEvent
from async_resilience.statistics import summarize
from async_resilience.gates import REQUIRED_WORKFLOWS


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Collect async job reconciliation evidence"
    )
    parser.add_argument("--started-at", required=True)
    parser.add_argument("--finished-at", required=True)
    parser.add_argument("--queue-samples", type=Path, required=True)
    parser.add_argument("--k6-summary", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    started_at = parse_datetime(args.started_at)
    finished_at = parse_datetime(args.finished_at)
    if started_at is None or finished_at is None:
        raise SystemExit("--started-at must be an ISO-8601 timestamp")
    jobs = list(Job.objects.filter(created_at__gte=started_at, created_at__lte=finished_at).order_by("created_at"))
    accepted = [
        {"job_id": str(job.pk), "artifact_count": _artifact_count(job)} for job in jobs
    ]
    job_rows = [{"job_id": str(job.pk), "status": job.status} for job in jobs]
    outbox_rows = list(
        OutboxMessage.objects.filter(created_at__gte=started_at, created_at__lte=finished_at).values("job_id", "attempt_count", "status")
    )
    executions = [
        {"job_id": str(job.pk), "task_id": job.celery_task_id}
        for job in jobs
        if job.started_at is not None
    ]
    # Trace IDs are optional for legacy import/export adapters; a durable Celery
    # task ID linked to the PostgreSQL job is still correlation evidence.
    trace_count = sum(bool(job.payload.get("trace_id") or job.celery_task_id) for job in jobs)
    wall_clock_interval_seconds = max(0.0, (finished_at - started_at).total_seconds())
    workflow_metrics = _workflow_metrics(jobs, outbox_rows, wall_clock_interval_seconds)
    valkey_metrics = _valkey_metrics()
    queue_observation = _queue_observation(args.queue_samples)
    database_metrics = _database_metrics()
    resources = _resource_metrics()
    software = _software_versions()
    collector_failures = _collector_failures(
        database=database_metrics,
        valkey=valkey_metrics,
        queue=queue_observation,
        resources=resources,
        software=software,
    )
    k6_exit_code = _int_env("ASYNC_K6_EXIT_CODE")
    if k6_exit_code is None:
        collector_failures.append("k6 exit status unavailable")
    elif k6_exit_code != 0:
        collector_failures.append(f"k6 exited with status {k6_exit_code}")
    if collector_failures:
        collection_error = "; ".join(dict.fromkeys(collector_failures))
    else:
        collection_error = None
    workflow_coverage = _workflow_coverage(workflow_metrics)
    correctness = _correctness_metrics(jobs)
    http_error_rate, unexpected_http_5xx = _k6_error_metrics(args.k6_summary)
    if http_error_rate is None:
        collector_failures.append("k6 summary: HTTP error metric is unavailable")
        collection_error = "; ".join(dict.fromkeys(collector_failures))
    output = {
        "sample_count": len(jobs),
        "accepted_jobs": len(jobs),
        "peak_queue_depth": queue_observation.get("peak_depth"),
        "pressure_reached": queue_observation.get("pressure_reached"),
        "correlation_evidence_available": bool(jobs) and trace_count == len(jobs),
        "reconciliation_executed": True,
        "required_consumers_recovered": os.environ.get("CELERY_CONSUMERS_RECOVERED")
        == "true",
        "health_stable_after_recovery": os.environ.get("HEALTH_STABLE_AFTER_RECOVERY")
        == "true",
        "trace_coverage": trace_count / len(jobs) if jobs else 0,
        "recovery_time_seconds": _optional_float("ASYNC_RECOVERY_TIME_SECONDS"),
        "unexpected_http_5xx": unexpected_http_5xx,
        "http_error_rate": http_error_rate,
        "k6_exit_code": k6_exit_code,
        "collector_failures": collector_failures,
        "collection_error": collection_error,
        "wall_clock_interval_seconds": wall_clock_interval_seconds,
        "throughput_jobs_per_second": (
            round(len([job for job in jobs if job.status == Job.Status.SUCCEEDED]) / wall_clock_interval_seconds, 3)
            if wall_clock_interval_seconds > 0 else None
        ),
        "workflows": workflow_metrics,
        "workflow_coverage": workflow_coverage,
        "database": database_metrics,
        "valkey": valkey_metrics,
        "queue_observation": queue_observation,
        "resources": resources,
        "software": software,
        "dataset": {
            "job_count": len(jobs),
            "task_names": sorted({job.task_name for job in jobs}),
            "started_at": args.started_at,
        },
    }
    output["missing_audit_records"] = _missing_audit_records(jobs)
    output.update(correctness)
    from async_resilience.reconciliation import reconcile_run

    output.update(reconcile_run(accepted, job_rows, outbox_rows, executions))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    return 0


def _artifact_count(job: Job) -> int:
    try:
        from reports.models import ReportExportArtifact
    except ImportError:
        return 0
    return ReportExportArtifact.objects.filter(job_id=job.pk).count()


def _optional_float(name: str) -> float | None:
    value = os.environ.get(name)
    return float(value) if value else None


def _int_env(name: str) -> int | None:
    value = os.environ.get(name)
    try:
        return int(value) if value is not None else None
    except ValueError:
        return None


def _queue_observation(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {"status": "UNAVAILABLE", "reason": "queue sampler output is missing"}
    samples: list[dict[str, Any]] = []
    try:
        for line in path.read_text(encoding="utf-8").splitlines():
            sample = json.loads(line)
            if isinstance(sample, dict) and isinstance(sample.get("depth"), int):
                samples.append(sample)
    except (OSError, json.JSONDecodeError) as exc:
        return {"status": "UNAVAILABLE", "reason": type(exc).__name__}
    if not samples:
        return {"status": "UNAVAILABLE", "reason": "queue sampler collected no samples"}
    depths = [int(sample["depth"]) for sample in samples]
    minimum = int(os.environ.get("ASYNC_MINIMUM_PRESSURE_QUEUE_DEPTH", "1"))
    return {
        "status": "AVAILABLE",
        "sample_count": len(samples),
        "samples": samples,
        "peak_depth": max(depths),
        "pressure_reached": max(depths) >= minimum,
        "sampling_started_at": samples[0].get("timestamp"),
        "sampling_finished_at": samples[-1].get("timestamp"),
    }


def _k6_error_metrics(path: Path) -> tuple[float | None, int | None]:
    if not path.is_file():
        return None, None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        rate = payload["metrics"]["http_req_failed"]["values"]["rate"]
        if not isinstance(rate, (int, float)):
            return None, None
        # k6 exposes the reliable aggregate failure rate, not an exact status
        # count. A zero rate is the only case that proves zero HTTP failures.
        return float(rate), 0 if rate == 0 else None
    except (OSError, KeyError, TypeError, ValueError, json.JSONDecodeError):
        return None, None


def _collector_failures(**collectors: dict[str, Any]) -> list[str]:
    failures: list[str] = []
    for name, result in collectors.items():
        if result.get("status") != "AVAILABLE":
            failures.append(f"{name}: {result.get('reason', 'UNAVAILABLE')}")
        if result.get("pg_stat_statements") == "UNAVAILABLE":
            failures.append(f"{name}.pg_stat_statements: UNAVAILABLE")
    return failures


def _workflow_coverage(workflows: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    coverage: dict[str, dict[str, Any]] = {}
    for task_name in REQUIRED_WORKFLOWS:
        rows = workflows.get(task_name, {}).get("jobs", [])
        coverage[task_name] = {
            "count": len(rows),
            "succeeded": sum(row.get("status") == Job.Status.SUCCEEDED for row in rows),
            "terminal": sum(row.get("status") in {Job.Status.SUCCEEDED, Job.Status.FAILED, Job.Status.CANCELLED} for row in rows),
            "job_ids": [row["job_id"] for row in rows],
        }
    return coverage


def _correctness_metrics(jobs: list[Job]) -> dict[str, Any]:
    """Return measured invariants and explicit unavailable checks.

    The normal workload does not exercise an unauthorized artifact request or
    observe every in-memory transition. Those checks remain null so the gate
    runner emits INVALID instead of treating an unmeasured invariant as zero.
    """

    from scoring.models import CalculationRun, Publication

    incorrect_results = 0
    inconsistent_publications = 0
    for job in jobs:
        if job.status != Job.Status.SUCCEEDED:
            continue
        if job.task_name == "scoring.tasks.calculate":
            run_id = job.result_payload.get("run_id")
            if not run_id or not CalculationRun.objects.filter(
                pk=run_id,
                status=CalculationRun.Status.COMPLETED,
                is_complete_for_publication=True,
            ).exists():
                incorrect_results += 1
        elif job.task_name == "scoring.tasks.publish":
            publication_id = job.result_payload.get("publication_id")
            if not publication_id or not Publication.objects.filter(
                pk=publication_id, run_id=job.payload.get("run_id")
            ).exists():
                inconsistent_publications += 1
    return {
        "incorrect_results": incorrect_results,
        "inconsistent_publications": inconsistent_publications,
        "unauthorized_artifact_access": None,
        "invalid_state_transitions": None,
        "correctness_unavailable": [
            "unauthorized_artifact_access",
            "invalid_state_transitions",
        ],
    }


def _workflow_metrics(jobs: list[Job], outbox_rows: list[dict], wall_clock_interval_seconds: float) -> dict:
    by_task: dict[str, list[dict[str, Any]]] = defaultdict(list)
    outbox_by_job = {str(row["job_id"]): row for row in outbox_rows}
    for job in jobs:
        runtime_ms = None
        queue_lag_ms = None
        if job.started_at is not None:
            queue_lag_ms = max(0.0, (job.started_at - job.created_at).total_seconds() * 1000)
        if job.started_at is not None and job.completed_at is not None:
            runtime_ms = max(0.0, (job.completed_at - job.started_at).total_seconds() * 1000)
        outbox = outbox_by_job.get(str(job.pk), {})
        by_task[job.task_name].append(
            {
                "job_id": str(job.pk),
                "status": job.status,
                "queue_lag_ms": queue_lag_ms,
                "runtime_ms": runtime_ms,
                "retries": max(0, int(outbox.get("attempt_count", 1) or 1) - 1),
            }
        )
    return {
        name: {
            "count": len(rows),
            "jobs": rows,
            "runtime_ms": summarize(
                row["runtime_ms"] for row in rows if isinstance(row.get("runtime_ms"), (int, float))
            ),
            "queue_lag_ms": summarize(
                row["queue_lag_ms"] for row in rows if isinstance(row.get("queue_lag_ms"), (int, float))
            ),
            "throughput_jobs_per_second": round(
                sum(row["status"] == Job.Status.SUCCEEDED for row in rows) / wall_clock_interval_seconds,
                3,
            ) if wall_clock_interval_seconds > 0 else None,
        }
        for name, rows in sorted(by_task.items())
    }


def _missing_audit_records(jobs: list[Job]) -> int:
    if not jobs:
        return 0
    ids = {str(job.pk) for job in jobs}
    observed = set(
        str(value)
        for value in AuditEvent.objects.filter(metadata__job_id__in=ids).values_list("metadata", flat=True)
        for value in [value.get("job_id")]
        if value
    )
    # Only workflows that promise an audit event are checked. Imports and
    # publications emit domain events; the generic job itself does not.
    audited_tasks = {"gradebook.tasks.apply_grade_import", "scoring.tasks.publish", "reports.tasks.export"}
    expected = {str(job.pk) for job in jobs if job.task_name in audited_tasks and job.status == Job.Status.SUCCEEDED}
    return len(expected - observed)


def _database_metrics() -> dict:
    metrics: dict[str, object] = {"status": "UNAVAILABLE"}
    try:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT xact_commit, blks_read, blks_hit, tup_inserted, tup_updated, tup_deleted "
                "FROM pg_stat_database WHERE datname = current_database()"
            )
            row = cursor.fetchone()
            metrics = {"status": "AVAILABLE", "database": dict(zip(("transactions", "buffers_read", "buffers_hit", "rows_inserted", "rows_updated", "rows_deleted"), row or ())) }
            cursor.execute("SELECT count(*) FROM pg_locks WHERE NOT granted")
            metrics["lock_waits"] = int(cursor.fetchone()[0])
            try:
                cursor.execute("SELECT coalesce(sum(calls), 0), coalesce(sum(shared_blks_hit), 0), coalesce(sum(shared_blks_read), 0) FROM pg_stat_statements")
                calls, hits, reads = cursor.fetchone()
                metrics["query_counts"] = {"calls": int(calls), "buffers_hit": int(hits), "buffers_read": int(reads)}
            except Exception:
                metrics["pg_stat_statements"] = "UNAVAILABLE"
    except Exception as exc:
        metrics = {"status": "UNAVAILABLE", "reason": type(exc).__name__}
    return metrics


def _valkey_metrics() -> dict:
    try:
        import redis

        client = redis.Redis.from_url(os.environ.get("CELERY_BROKER_URL", "redis://127.0.0.1:6379/0"), decode_responses=True)
        info = client.info()
        queue_depths = {}
        for key in client.scan_iter(match="*", count=200):
            try:
                length = client.llen(key)
            except redis.ResponseError:
                continue
            if length:
                queue_depths[key] = length
        return {
            "status": "AVAILABLE",
            "memory_used_bytes": info.get("used_memory"),
            "keyspace_hits": info.get("keyspace_hits"),
            "evictions": info.get("evicted_keys"),
            "current_queue_depths": queue_depths,
        }
    except Exception as exc:
        return {"status": "UNAVAILABLE", "reason": type(exc).__name__}


def _resource_metrics() -> dict:
    result: dict[str, object] = {
        "status": "UNAVAILABLE",
        "host": {"platform": platform.platform(), "cpu_count": os.cpu_count()},
        "container_limits": "UNAVAILABLE",
    }
    try:
        result["host"]["load_average"] = list(os.getloadavg())
    except OSError:
        pass
    try:
        completed = subprocess.run(["docker", "stats", "--no-stream", "--format", "{{json .}}"], capture_output=True, text=True, timeout=10, check=True)
        limits = [json.loads(line) for line in completed.stdout.splitlines() if line.strip()]
        if limits:
            result["container_limits"] = limits
            result["status"] = "AVAILABLE"
        else:
            result["reason"] = "docker stats returned no containers"
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError):
        pass
    return result


def _software_versions() -> dict:
    versions = {"status": "UNAVAILABLE", "python": platform.python_version(), "postgres": "UNAVAILABLE", "valkey": "UNAVAILABLE"}
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT version()")
            versions["postgres"] = cursor.fetchone()[0].split(",", 1)[0]
    except Exception:
        pass
    try:
        import redis

        info = redis.Redis.from_url(os.environ.get("CELERY_BROKER_URL", "redis://127.0.0.1:6379/0")).info()
        versions["valkey"] = info.get("redis_version", "UNAVAILABLE")
    except Exception:
        pass
    if versions["postgres"] != "UNAVAILABLE" and versions["valkey"] != "UNAVAILABLE":
        versions["status"] = "AVAILABLE"
    return versions


if __name__ == "__main__":
    raise SystemExit(main())
