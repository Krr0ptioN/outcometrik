from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Callable
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction

from .models import Job

Dispatch = Callable[[UUID], str]
logger = logging.getLogger(__name__)


class JobIdempotencyConflict(ValueError):
    """The same idempotency key was reused for a different request."""


def request_fingerprint(task_name: str, payload: dict[str, Any]) -> str:
    encoded = json.dumps(
        {"task_name": task_name, "payload": payload},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    ).encode()
    return hashlib.sha256(encoded).hexdigest()


def create_job(
    *,
    owner: Any,
    task_name: str,
    idempotency_key: str,
    payload: dict[str, Any] | None = None,
    dispatch: Dispatch | None = None,
) -> tuple[Job, bool]:
    """Create one durable job and dispatch it only after its transaction commits.

    Repeating the same request returns the original record without dispatching it again.
    A reused key with a different request is rejected deterministically.
    """
    clean_task_name = task_name.strip()
    clean_key = idempotency_key.strip()
    if not clean_task_name or not clean_key:
        raise ValueError("task_name and idempotency_key are required")
    if len(clean_key) > 128:
        raise ValueError("idempotency_key must be 128 characters or fewer")
    request_payload = payload or {}
    fingerprint = request_fingerprint(clean_task_name, request_payload)

    with transaction.atomic():
        try:
            with transaction.atomic():
                job = Job.objects.create(
                    owner=owner,
                    task_name=clean_task_name,
                    idempotency_key=clean_key,
                    request_fingerprint=fingerprint,
                    payload=request_payload,
                )
        except IntegrityError:
            job = Job.objects.get(owner=owner, idempotency_key=clean_key)
            created = False
            if job.request_fingerprint != fingerprint:
                raise JobIdempotencyConflict(
                    "idempotency_key was already used with a different request"
                ) from None
        else:
            created = True

        if created and dispatch is not None:
            transaction.on_commit(lambda: _dispatch(job.pk, dispatch))
    return job, created


def _dispatch(job_id: UUID, dispatch: Dispatch) -> None:
    try:
        task_id = dispatch(job_id)
    except Exception:
        logger.exception("Unable to dispatch durable job %s", job_id)
        Job.objects.filter(pk=job_id, status=Job.Status.QUEUED).update(
            error_code="dispatch_pending",
            error_message="The job is awaiting queue delivery.",
        )
        return
    Job.objects.filter(pk=job_id, status=Job.Status.QUEUED).update(celery_task_id=task_id[:255])


def job_for_owner(job_id: UUID, owner: Any) -> Job | None:
    return Job.objects.filter(pk=job_id, owner=owner).first()
