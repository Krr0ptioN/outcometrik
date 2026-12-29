from __future__ import annotations

import logging
from uuid import UUID

from celery import shared_task
from django.core.exceptions import PermissionDenied
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import DatabaseError, transaction

from config.telemetry import traced_span
from jobs.services import record_worker_failure
from jobs.workflows import (
    apply_task_context,
    claim_job,
    persist_claim_failure,
    persist_context_failure,
    requeue_job,
    retry_after_context_failure,
    retry_countdown,
)

from .models import ReportExportArtifact
from .services import ExportNotFound, ExportTooLarge, ReportExportService, ReportGenerationError

logger = logging.getLogger(__name__)


@shared_task(
    bind=True,
    name="reports.tasks.export",
    max_retries=3,
    retry_backoff=True,
    retry_backoff_max=300,
    retry_jitter=True,
)
def export_report(self, *, job_id: str, payload: dict) -> str:
    """Render one export once, keeping PostgreSQL job state authoritative."""
    del payload  # The persisted job payload is the source of truth, not task arguments.
    try:
        job = claim_job(job_id)
    except DatabaseError as exc:
        if self.request.retries < self.max_retries:
            raise self.retry(exc=exc, countdown=retry_countdown(self))
        persist_claim_failure(job_id, task=self)
        return str(job_id)
    if job is None:
        return str(job_id)
    try:
        parent_context = apply_task_context(job, self)
    except DatabaseError as exc:
        if self.request.retries < self.max_retries:
            retry_after_context_failure(job, task=self, exc=exc)
        persist_context_failure(job, task=self)
        return str(job_id)
    job.update_progress(10, "Preparing report export", execution_token=job.execution_token)
    payload = job.payload

    stored_name = None
    try:
        service = ReportExportService(actor=job.owner)
        with traced_span(
            "reports.tasks.export",
            {"job.id": str(job.pk)},
            parent_context=parent_context,
        ):
            rendered = service.export(
                publication_id=UUID(str(payload["publication_id"])),
                format=str(payload["format"]),
                scope=str(payload["scope"]),
                program_id=(
                    UUID(str(payload["program_id"])) if payload.get("program_id") else None
                ),
                audit=False,
                enforce_limit=False,
            )
            authorized = service.authorize(
                publication_id=UUID(str(payload["publication_id"])),
                scope=str(payload["scope"]),
                program_id=(
                    UUID(str(payload["program_id"])) if payload.get("program_id") else None
                ),
                enforce_limit=False,
            )
        with transaction.atomic():
            locked_job = type(job).objects.select_for_update().get(pk=job.pk)
            artifact = ReportExportArtifact.objects.filter(job_id=job.pk).first()
            if artifact is None:
                artifact = ReportExportArtifact(
                    job=job,
                    content_type=rendered.content_type,
                    filename=rendered.filename,
                    size_bytes=len(rendered.content),
                )
                artifact.file.save(rendered.filename, ContentFile(rendered.content), save=False)
                stored_name = artifact.file.name
                artifact.save()
            service.record_audit(
                report=authorized.report,
                scopes=authorized.scopes,
                format=str(payload["format"]),
                scope=str(payload["scope"]),
                rows=authorized.rows,
                include_evidence=authorized.include_evidence,
                content_bytes=rendered.content,
                job_id=job.pk,
            )
            locked_job.mark_succeeded(
                f"reports/exports/{job.pk}/download",
                execution_token=job.execution_token,
            )
    except (PermissionDenied, ExportNotFound, ExportTooLarge) as exc:
        job.mark_failed(
            type(exc).__name__.lower(),
            "The export is no longer available.",
            execution_token=job.execution_token,
        )
        record_worker_failure(
            job,
            task_name=job.task_name,
            failure_code=type(exc).__name__.lower(),
            failure_kind="task_terminal_failure",
            safe_message="The export is no longer available.",
            attempt_count=self.request.retries + 1,
            max_attempts=self.max_retries + 1,
        )
    except (ReportGenerationError, DatabaseError, OSError) as exc:
        if stored_name and not ReportExportArtifact.objects.filter(file=stored_name).exists():
            default_storage.delete(stored_name)
        if self.request.retries < self.max_retries:
            requeue_job(job)
            raise self.retry(exc=exc, countdown=retry_countdown(self))
        job.mark_failed(
            "export_failed",
            "The report could not be generated.",
            execution_token=job.execution_token,
        )
        record_worker_failure(
            job,
            task_name=job.task_name,
            failure_code="export_failed",
            failure_kind="retry_exhausted",
            safe_message="The report could not be generated.",
            attempt_count=self.request.retries + 1,
            max_attempts=self.max_retries + 1,
            metadata={"error_type": type(exc).__name__},
        )
    except (KeyError, TypeError, ValueError) as exc:
        if stored_name and not ReportExportArtifact.objects.filter(file=stored_name).exists():
            default_storage.delete(stored_name)
        job.mark_failed(
            "export_failed",
            "The report export payload is invalid.",
            {"error": type(exc).__name__},
            execution_token=job.execution_token,
        )
        record_worker_failure(
            job,
            task_name=job.task_name,
            failure_code="export_failed",
            failure_kind="poison_message",
            safe_message="The report export payload is invalid.",
            attempt_count=self.request.retries + 1,
            max_attempts=self.max_retries + 1,
            metadata={"error_type": type(exc).__name__},
        )
    except Exception as exc:
        logger.exception("Report export task failed for job %s", job.pk)
        if stored_name and not ReportExportArtifact.objects.filter(file=stored_name).exists():
            default_storage.delete(stored_name)
        job.mark_failed(
            "export_failed",
            "The report could not be generated.",
            {"error": type(exc).__name__},
            execution_token=job.execution_token,
        )
        record_worker_failure(
            job,
            task_name=job.task_name,
            failure_code="export_failed",
            failure_kind="task_terminal_failure",
            safe_message="The report could not be generated.",
            attempt_count=self.request.retries + 1,
            max_attempts=self.max_retries + 1,
            metadata={"error_type": type(exc).__name__},
        )
    return str(job.pk)
