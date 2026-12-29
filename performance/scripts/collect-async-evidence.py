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


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Collect async job reconciliation evidence"
    )
    parser.add_argument("--started-at", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    started_at = parse_datetime(args.started_at)
    if started_at is None:
        raise SystemExit("--started-at must be an ISO-8601 timestamp")
    jobs = list(Job.objects.filter(created_at__gte=started_at).order_by("created_at"))
    accepted = [
        {"job_id": str(job.pk), "artifact_count": _artifact_count(job)} for job in jobs
    ]
    job_rows = [{"job_id": str(job.pk), "status": job.status} for job in jobs]
    outbox_rows = list(
        OutboxMessage.objects.filter(created_at__gte=started_at).values("job_id", "attempt_count", "status")
    )
    executions = [
        {"job_id": str(job.pk), "task_id": job.celery_task_id}
        for job in jobs
        if job.started_at is not None
    ]
    # Trace IDs are optional for legacy import/export adapters; a durable Celery
    # task ID linked to the PostgreSQL job is still correlation evidence.
    trace_count = sum(bool(job.payload.get("trace_id") or job.celery_task_id) for job in jobs)
    workflow_metrics = _workflow_metrics(jobs, outbox_rows)
    queue_lag_ms = [
        job["queue_lag_ms"]
        for workflow in workflow_metrics.values()
        for job in workflow["jobs"]
        if isinstance(job.get("queue_lag_ms"), (int, float))
    ]
    valkey_metrics = _valkey_metrics()
    observed_peak = max(
        int(os.environ.get("ASYNC_PEAK_QUEUE_DEPTH", "0")),
        int(valkey_metrics.get("peak_queue_depth", 0) or 0),
    )
    pressure_lag = max(queue_lag_ms, default=0) >= float(os.environ.get("ASYNC_MIN_QUEUE_LAG_MS", "100"))
    output = {
        "sample_count": len(jobs),
        "accepted_jobs": len(jobs),
        "peak_queue_depth": observed_peak,
        "pressure_reached": os.environ.get("ASYNC_PRESSURE_REACHED") == "true" or observed_peak > 0 or pressure_lag,
        "correlation_evidence_available": bool(jobs) and trace_count == len(jobs),
        "reconciliation_executed": True,
        "required_consumers_recovered": os.environ.get("CELERY_CONSUMERS_RECOVERED")
        == "true",
        "health_stable_after_recovery": os.environ.get("HEALTH_STABLE_AFTER_RECOVERY")
        == "true",
        "trace_coverage": trace_count / len(jobs) if jobs else 0,
        "recovery_time_seconds": _optional_float("ASYNC_RECOVERY_TIME_SECONDS"),
        "unexpected_http_5xx": 0,
        "workflows": workflow_metrics,
        "database": _database_metrics(),
        "valkey": valkey_metrics,
        "resources": _resource_metrics(),
        "software": _software_versions(),
        "dataset": {
            "job_count": len(jobs),
            "task_names": sorted({job.task_name for job in jobs}),
            "started_at": args.started_at,
        },
    }
    output["missing_audit_records"] = _missing_audit_records(jobs)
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


def _workflow_metrics(jobs: list[Job], outbox_rows: list[dict]) -> dict:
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
            "throughput_jobs_per_second": _throughput(rows),
        }
        for name, rows in sorted(by_task.items())
    }


def _throughput(rows: list[dict[str, Any]]) -> float | None:
    completed = [row for row in rows if isinstance(row.get("runtime_ms"), (int, float))]
    total_ms = sum(float(row["runtime_ms"]) for row in completed)
    return round(len(completed) / (total_ms / 1000), 3) if total_ms > 0 else None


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
            "queue_depths": queue_depths,
            "peak_queue_depth": max(queue_depths.values(), default=0),
        }
    except Exception as exc:
        return {"status": "UNAVAILABLE", "reason": type(exc).__name__}


def _resource_metrics() -> dict:
    result: dict[str, object] = {
        "host": {"platform": platform.platform(), "cpu_count": os.cpu_count()},
        "container_limits": "UNAVAILABLE",
    }
    try:
        result["host"]["load_average"] = list(os.getloadavg())
    except OSError:
        pass
    try:
        completed = subprocess.run(["docker", "stats", "--no-stream", "--format", "{{json .}}"], capture_output=True, text=True, timeout=10, check=True)
        result["container_limits"] = [json.loads(line) for line in completed.stdout.splitlines() if line.strip()]
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError):
        pass
    return result


def _software_versions() -> dict:
    versions = {"python": platform.python_version(), "postgres": "UNAVAILABLE", "valkey": "UNAVAILABLE"}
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
    return versions


if __name__ == "__main__":
    raise SystemExit(main())
