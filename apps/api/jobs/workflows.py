"""Reusable execution framework for durable background jobs.

This module owns the infrastructure procedure shared by asynchronous domain
workflows: claim with a fencing token, execute, normalize failures, retry
transient database errors, and persist one terminal result. Domain modules only
need to implement ``execute`` and describe their safe failure contract.
"""

from __future__ import annotations

import logging
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import timedelta
from random import SystemRandom
from typing import Any
from uuid import uuid4

from django.core.exceptions import ObjectDoesNotExist, ValidationError
from django.db import DatabaseError, transaction
from django.utils import timezone

from config.telemetry import extract_trace_context, traced_span

from .models import Job
from .services import record_worker_failure

logger = logging.getLogger(__name__)
RUNNING_CLAIM_TIMEOUT = timedelta(minutes=45)


@dataclass(frozen=True)
class WorkflowResult:
    """Domain result and optional progress update before finalization."""

    payload: dict[str, Any]
    progress_message: str = ""


class WorkflowFailure(Exception):
    """A safe, terminal domain failure that belongs in durable job state."""

    def __init__(self, code: str, detail: str, payload: dict[str, Any] | None = None):
        super().__init__(detail)
        self.code = code
        self.detail = detail
        self.payload = payload or {"code": code}


def claim_job(job_id: str) -> Job | None:
    """Claim a queued or stale-running job with a fresh fencing token."""
    with transaction.atomic():
        job = Job.objects.select_for_update().select_related("owner").get(pk=job_id)
        if job.status in {Job.Status.SUCCEEDED, Job.Status.FAILED, Job.Status.CANCELLED}:
            return None
        if job.status == Job.Status.RUNNING:
            age = (timezone.now() - job.updated_at).total_seconds()
            if age < RUNNING_CLAIM_TIMEOUT.total_seconds():
                return None
        job.status = Job.Status.RUNNING
        job.execution_token = uuid4()
        job.started_at = job.started_at or timezone.now()
        job.save(update_fields=("status", "execution_token", "started_at", "updated_at"))
        return job


def persist_claim_failure(job_id: str, *, task: Any) -> bool:
    """Terminally record an exhausted claim failure without exposing DB details."""
    try:
        with transaction.atomic():
            job = Job.objects.select_for_update().get(pk=job_id)
            if job.status != Job.Status.QUEUED:
                return True
            job.status = Job.Status.FAILED
            job.error_code = "claim_failed"
            job.error_message = "The job could not be claimed by a worker."
            job.completed_at = timezone.now()
            job.save(
                update_fields=(
                    "status",
                    "error_code",
                    "error_message",
                    "completed_at",
                    "updated_at",
                )
            )
            record_worker_failure(
                job,
                task_name=job.task_name,
                failure_code="claim_failed",
                failure_kind="claim_retry_exhausted",
                safe_message="The job could not be claimed by a worker.",
                attempt_count=task.request.retries + 1,
                max_attempts=task.max_retries + 1,
                metadata={"error_type": "DatabaseError"},
            )
    except DatabaseError:
        logger.exception("Unable to persist exhausted claim failure for job %s", job_id)
        return False
    return True


def persist_context_failure(job: Job, *, task: Any) -> bool:
    """Terminally record a context-write failure only for the current claim."""
    try:
        with transaction.atomic():
            updated = Job.objects.filter(
                pk=job.pk,
                status=Job.Status.RUNNING,
                execution_token=job.execution_token,
            ).update(
                status=Job.Status.FAILED,
                error_code="context_failed",
                error_message="The worker could not persist task correlation context.",
                completed_at=timezone.now(),
                updated_at=timezone.now(),
            )
            if not updated:
                return False
            record_worker_failure(
                job,
                task_name=job.task_name,
                failure_code="context_failed",
                failure_kind="context_persistence_failure",
                safe_message="The worker could not persist task correlation context.",
                attempt_count=task.request.retries + 1,
                max_attempts=task.max_retries + 1,
                metadata={"error_type": "DatabaseError"},
            )
    except DatabaseError:
        logger.exception("Unable to persist task context failure for job %s", job.pk)
        return False
    return True


def apply_task_context(job: Job, task: Any):
    """Persist broker correlation headers and return their extracted trace context."""
    headers = getattr(task.request, "headers", None) or {}
    payload = dict(job.payload or {})
    traceparent = headers.get("traceparent")
    correlation_id = headers.get("x-correlation-id")
    if traceparent and not payload.get("traceparent"):
        payload["traceparent"] = str(traceparent)
        parts = str(traceparent).split("-")
        if len(parts) == 4 and len(parts[1]) == 32 and len(parts[2]) == 16:
            payload.setdefault("trace_id", parts[1])
            payload.setdefault("span_id", parts[2])
    if correlation_id and not payload.get("correlation_id"):
        payload["correlation_id"] = str(correlation_id)[:128]
    if payload != (job.payload or {}):
        updated = Job.objects.filter(pk=job.pk, execution_token=job.execution_token).update(
            payload=payload, updated_at=timezone.now()
        )
        if updated != 1:
            raise DatabaseError("Job execution claim is no longer valid")
        job.payload = payload
    return extract_trace_context(headers)


def requeue_job(job: Job) -> None:
    """Release a claim only when the caller still owns its fencing token."""
    Job.objects.filter(
        pk=job.pk, status=Job.Status.RUNNING, execution_token=job.execution_token
    ).update(status=Job.Status.QUEUED, execution_token=None, updated_at=timezone.now())


def retry_after_context_failure(job: Job, *, task: Any, exc: DatabaseError) -> None:
    """Attempt to release the claim, but never let recovery block Celery retry."""
    try:
        requeue_job(job)
    except DatabaseError:
        logger.exception("Unable to requeue job %s after context persistence failure", job.pk)
    raise task.retry(exc=exc, countdown=retry_countdown(task))


def retry_countdown(task: Any) -> int:
    """Return bounded jittered backoff shared by Celery job adapters."""
    ceiling = min(2**task.request.retries * 10, 300)
    return SystemRandom().randint(0, ceiling)


def validation_payload(exc: ValidationError) -> dict[str, Any]:
    """Convert Django validation errors into JSON-safe durable job payloads."""
    if hasattr(exc, "message_dict"):
        return {str(key): list(values) for key, values in exc.message_dict.items()}
    return {"errors": [str(message) for message in exc.messages]}


class DurableJobWorkflow(ABC):
    """Template method for the consistent durable-job execution procedure."""

    name: str
    start_message: str

    def run(self, *, task: Any, job_id: str) -> str:
        try:
            job = claim_job(job_id)
        except DatabaseError as exc:
            if task.request.retries < task.max_retries:
                raise task.retry(exc=exc, countdown=retry_countdown(task))
            persist_claim_failure(job_id, task=task)
            return str(job_id)
        if job is None:
            return str(job_id)

        try:
            parent_context = apply_task_context(job, task)
        except DatabaseError as exc:
            if task.request.retries < task.max_retries:
                retry_after_context_failure(job, task=task, exc=exc)
            persist_context_failure(job, task=task)
            return str(job_id)
        with traced_span(self.name, self.span_attributes(job), parent_context=parent_context):
            job.update_progress(10, self.start_message, execution_token=job.execution_token)
            try:
                result = self.execute(job)
            except WorkflowFailure as exc:
                self._mark_failed(job, task, exc.code, exc.detail, exc.payload)
            except ValidationError as exc:
                self._mark_failed(
                    job,
                    task,
                    "validation_error",
                    "The workflow failed validation.",
                    validation_payload(exc),
                )
            except (ObjectDoesNotExist, KeyError, TypeError, ValueError) as exc:
                self._mark_failed(
                    job,
                    task,
                    self.failure_code,
                    self.failure_message,
                    {"error": type(exc).__name__},
                )
            except DatabaseError as exc:
                if task.request.retries >= task.max_retries:
                    self._mark_failed(
                        job,
                        task,
                        self.failure_code,
                        self.failure_message,
                        {"error": type(exc).__name__, "retries_exhausted": True},
                        failure_kind="retry_exhausted",
                    )
                    return str(job.pk)
                requeue_job(job)
                raise task.retry(exc=exc, countdown=retry_countdown(task))
            except Exception as exc:
                logger.exception("Durable workflow %s failed for job %s", self.name, job.pk)
                self._mark_failed(
                    job,
                    task,
                    self.failure_code,
                    self.failure_message,
                    {"error": type(exc).__name__},
                )
            else:
                if result.progress_message:
                    job.update_progress(
                        90, result.progress_message, execution_token=job.execution_token
                    )
                job.mark_succeeded(
                    result_payload=result.payload,
                    execution_token=job.execution_token,
                )
        return str(job.pk)

    def _mark_failed(
        self,
        job: Job,
        task: Any,
        code: str,
        message: str,
        payload: dict[str, Any],
        *,
        failure_kind: str = "task_terminal_failure",
    ) -> None:
        job.mark_failed(code, message, payload, execution_token=job.execution_token)
        record_worker_failure(
            job,
            task_name=job.task_name,
            failure_code=code,
            failure_kind=failure_kind,
            safe_message=message,
            attempt_count=task.request.retries + 1,
            max_attempts=task.max_retries + 1,
            metadata={"error_type": payload.get("error", "")},
        )

    @property
    @abstractmethod
    def failure_code(self) -> str:
        """Stable terminal error code for unexpected permanent failures."""

    @property
    @abstractmethod
    def failure_message(self) -> str:
        """Safe terminal error message with no private input data."""

    @abstractmethod
    def execute(self, job: Job) -> WorkflowResult:
        """Perform the domain operation using only durable job state."""

    def span_attributes(self, job: Job) -> dict[str, Any]:
        return {"job.id": str(job.pk), "job.trace_id": job.payload.get("trace_id")}
