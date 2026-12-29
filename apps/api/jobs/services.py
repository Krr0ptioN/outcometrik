from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

from django.db import IntegrityError, models, transaction
from django.utils import timezone
from wireup import injectable

from config.telemetry import current_trace_ids

from .models import Job, OutboxMessage, SchedulerLease, WorkerFailure

logger = logging.getLogger(__name__)
OUTBOX_CLAIM_TIMEOUT = timedelta(minutes=5)
SCHEDULER_LEASE_DURATION = timedelta(seconds=15)
DELIVERY_ERROR_SUMMARY = "The broker did not accept the job for delivery."


@dataclass(frozen=True)
class TaskPolicy:
    queue: str
    max_retries: int
    poison_action: str = "dead_letter"


TASK_POLICIES = {
    "reports.tasks.export": TaskPolicy("reports", 3),
    "scoring.tasks.calculate": TaskPolicy("scoring", 3),
    "scoring.tasks.publish": TaskPolicy("scoring", 3),
    "gradebook.tasks.apply_grade_import": TaskPolicy("imports", 3),
    "gradebook.tasks.apply_roster_import": TaskPolicy("imports", 3),
}


class UnknownTaskError(ValueError):
    """A task is not part of the explicitly owned asynchronous surface."""


def task_policy(task_name: str) -> TaskPolicy:
    try:
        policy = TASK_POLICIES[task_name]
    except KeyError:
        raise UnknownTaskError("The requested background task is not allowed.") from None
    from config.celery import app

    app.loader.import_default_modules()
    registered = app.tasks.get(task_name)
    if registered is None:
        raise UnknownTaskError("The requested background task is not registered.")
    route = app.amqp.router.route({}, task_name, args=(), kwargs={})
    queue = route.get("queue")
    queue_name = getattr(queue, "name", queue) or app.conf.task_default_queue
    declared_queues = {item.name for item in app.conf.task_queues}
    if queue_name not in declared_queues or queue_name != policy.queue:
        raise UnknownTaskError("The requested background task does not own its queue.")
    return policy


def task_queue(task_name: str) -> str:
    return task_policy(task_name).queue


def record_worker_failure(
    job: Job,
    *,
    task_name: str,
    failure_code: str,
    failure_kind: str,
    safe_message: str,
    attempt_count: int,
    max_attempts: int,
    metadata: dict[str, Any] | None = None,
) -> WorkerFailure:
    payload = job.payload or {}
    return WorkerFailure.objects.create(
        job=job,
        task_name=task_name,
        queue_name=task_queue(task_name),
        celery_task_id=job.celery_task_id,
        attempt_count=attempt_count,
        max_attempts=max_attempts,
        failure_code=failure_code,
        failure_kind=failure_kind,
        safe_message=safe_message[:1000],
        correlation_id=str(payload.get("correlation_id", ""))[:128],
        trace_id=str(payload.get("trace_id", ""))[:32],
        span_id=str(payload.get("span_id", ""))[:16],
        metadata=metadata or {},
    )


class JobIdempotencyConflict(ValueError):
    """The same idempotency key was reused for a different request."""


def request_fingerprint(task_name: str, payload: dict[str, Any]) -> str:
    # Trace metadata is observability context, not request identity. A retry or
    # replay may legitimately arrive with a different trace identifier.
    fingerprint_payload = {
        key: value
        for key, value in payload.items()
        if key not in {"trace_id", "span_id", "traceparent", "correlation_id"}
    }
    encoded = json.dumps(
        {"task_name": task_name, "payload": fingerprint_payload},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    ).encode()
    return hashlib.sha256(encoded).hexdigest()


@injectable
class JobRelay:
    """Infrastructure service that delivers durable outbox messages to Celery."""

    def relay_pending_messages(
        self,
        *,
        limit: int = 100,
        send: Callable[[OutboxMessage], str] | None = None,
        owner_token: UUID | None = None,
    ) -> dict[str, int]:
        """Relay committed outbox rows with retries and stale-claim recovery."""
        if owner_token is not None and not self.acquire_scheduler_lease(owner_token):
            return {"claimed": 0, "sent": 0, "retried": 0, "dead": 0, "skipped": 1}
        sender = send or self._send_to_celery
        now = timezone.now()
        claimed = self._claim_outbox_messages(limit=limit, now=now)
        sent = retried = dead = 0
        for message in claimed:
            if owner_token is not None and not self.renew_scheduler_lease(owner_token):
                break
            try:
                task_id = sender(message)
            except Exception as exc:
                logger.exception("Unable to relay outbox message %s", message.pk)
                if owner_token is not None and not self.lease_is_valid(owner_token):
                    break
                if message.attempt_count >= message.max_attempts:
                    if self._mark_outbox_dead(message, DELIVERY_ERROR_SUMMARY, owner_token):
                        record_worker_failure(
                            message.job,
                            task_name=message.task_name,
                            failure_code="delivery_failed",
                            failure_kind="outbox_dead_letter",
                            safe_message="The job could not be delivered to the worker queue.",
                            attempt_count=message.attempt_count,
                            max_attempts=message.max_attempts,
                            metadata={"error_type": type(exc).__name__},
                        )
                        dead += 1
                else:
                    if self._reschedule_outbox(
                        message, DELIVERY_ERROR_SUMMARY, now=now, owner_token=owner_token
                    ):
                        retried += 1
            else:
                if owner_token is not None and not self.lease_is_valid(owner_token):
                    break
                if self._mark_outbox_sent(message, task_id, owner_token):
                    sent += 1
        return {"claimed": len(claimed), "sent": sent, "retried": retried, "dead": dead}

    @staticmethod
    def acquire_scheduler_lease(owner_token: UUID, *, now=None) -> bool:
        now = now or timezone.now()
        expires_at = now + SCHEDULER_LEASE_DURATION
        with transaction.atomic():
            lease = (
                SchedulerLease.objects.select_for_update().filter(name="jobs.relay_outbox").first()
            )
            if lease is None:
                try:
                    with transaction.atomic():
                        SchedulerLease.objects.create(
                            name="jobs.relay_outbox",
                            owner_token=owner_token,
                            expires_at=expires_at,
                            heartbeat_at=now,
                        )
                except IntegrityError:
                    return False
                return True
            if lease.owner_token != owner_token and lease.expires_at > now:
                return False
            lease.owner_token = owner_token
            lease.generation += 1
            lease.expires_at = expires_at
            lease.heartbeat_at = now
            lease.save(update_fields=("owner_token", "generation", "expires_at", "heartbeat_at"))
            return True

    @staticmethod
    def renew_scheduler_lease(owner_token: UUID, *, now=None) -> bool:
        now = now or timezone.now()
        updated = SchedulerLease.objects.filter(
            name="jobs.relay_outbox", owner_token=owner_token, expires_at__gt=now
        ).update(
            expires_at=now + SCHEDULER_LEASE_DURATION,
            heartbeat_at=now,
        )
        return updated == 1

    @staticmethod
    def lease_is_valid(owner_token: UUID, *, now=None) -> bool:
        now = now or timezone.now()
        return SchedulerLease.objects.filter(
            name="jobs.relay_outbox", owner_token=owner_token, expires_at__gt=now
        ).exists()

    @staticmethod
    def _claim_outbox_messages(*, limit: int, now) -> list[OutboxMessage]:
        stale_before = now - OUTBOX_CLAIM_TIMEOUT
        with transaction.atomic():
            messages = list(
                OutboxMessage.objects.select_for_update(skip_locked=True)
                .filter(
                    models.Q(status=OutboxMessage.Status.PENDING, available_at__lte=now)
                    | (
                        models.Q(status=OutboxMessage.Status.PROCESSING)
                        & models.Q(locked_at__lt=stale_before)
                    )
                )
                .order_by("created_at")[:limit]
            )
            for message in messages:
                message.status = OutboxMessage.Status.PROCESSING
                message.attempt_count += 1
                message.locked_at = now
                message.save(update_fields=("status", "attempt_count", "locked_at", "updated_at"))
        return messages

    @staticmethod
    def _send_to_celery(message: OutboxMessage) -> str:
        from config.celery import app

        result = app.send_task(
            message.task_name,
            kwargs={"job_id": str(message.job_id), "payload": message.payload},
            task_id=str(message.job_id),
            queue=task_queue(message.task_name),
            headers={
                "traceparent": message.payload.get("traceparent", ""),
                "x-correlation-id": message.payload.get("correlation_id", ""),
            },
        )
        return result.id

    @staticmethod
    def _mark_outbox_sent(
        message: OutboxMessage, task_id: str, owner_token: UUID | None = None
    ) -> bool:
        now = timezone.now()
        with transaction.atomic():
            if (
                owner_token is not None
                and not SchedulerLease.objects.select_for_update()
                .filter(name="jobs.relay_outbox", owner_token=owner_token, expires_at__gt=now)
                .exists()
            ):
                return False
            updated = OutboxMessage.objects.filter(
                pk=message.pk, status=OutboxMessage.Status.PROCESSING
            ).update(
                status=OutboxMessage.Status.SENT,
                sent_at=now,
                locked_at=None,
                last_error="",
                updated_at=now,
            )
            if updated:
                Job.objects.filter(pk=message.job_id, status=Job.Status.QUEUED).update(
                    celery_task_id=task_id[:255], updated_at=now
                )
        return bool(updated)

    @staticmethod
    def _reschedule_outbox(
        message: OutboxMessage,
        safe_error: str,
        *,
        now,
        owner_token: UUID | None = None,
    ) -> bool:
        delay = min(300, 2 ** min(message.attempt_count, 8))
        with transaction.atomic():
            lease_now = timezone.now()
            if (
                owner_token is not None
                and not SchedulerLease.objects.select_for_update()
                .filter(name="jobs.relay_outbox", owner_token=owner_token, expires_at__gt=lease_now)
                .exists()
            ):
                return False
            updated = OutboxMessage.objects.filter(
                pk=message.pk, status=OutboxMessage.Status.PROCESSING
            ).update(
                status=OutboxMessage.Status.PENDING,
                available_at=now + timedelta(seconds=delay),
                locked_at=None,
                last_error=safe_error[:1000],
                updated_at=now,
            )
        return updated == 1

    @staticmethod
    def _mark_outbox_dead(
        message: OutboxMessage, safe_error: str, owner_token: UUID | None = None
    ) -> bool:
        now = timezone.now()
        with transaction.atomic():
            if (
                owner_token is not None
                and not SchedulerLease.objects.select_for_update()
                .filter(name="jobs.relay_outbox", owner_token=owner_token, expires_at__gt=now)
                .exists()
            ):
                return False
            updated = OutboxMessage.objects.filter(
                pk=message.pk, status=OutboxMessage.Status.PROCESSING
            ).update(
                status=OutboxMessage.Status.DEAD,
                locked_at=None,
                last_error=safe_error[:1000],
                updated_at=now,
            )
            if updated:
                Job.objects.filter(pk=message.job_id, status=Job.Status.QUEUED).update(
                    status=Job.Status.FAILED,
                    error_code="delivery_failed",
                    error_message="The job could not be delivered to the worker queue.",
                    completed_at=now,
                    updated_at=now,
                )
        return updated == 1

    def replay_dead_message(self, *, message_id: UUID, operator: Any) -> OutboxMessage:
        if not getattr(operator, "is_staff", False):
            raise PermissionError("Only operators can replay dead-lettered jobs.")
        with transaction.atomic():
            message = (
                OutboxMessage.objects.select_for_update().select_related("job").get(pk=message_id)
            )
            if message.status != OutboxMessage.Status.DEAD:
                raise ValueError("Only dead-lettered messages can be replayed.")
            task_policy(message.task_name)
            message.status = OutboxMessage.Status.PENDING
            message.available_at = timezone.now()
            message.locked_at = None
            message.attempt_count = 0
            message.replayed_at = timezone.now()
            message.last_error = ""
            message.save(
                update_fields=(
                    "status",
                    "available_at",
                    "locked_at",
                    "attempt_count",
                    "replayed_at",
                    "last_error",
                    "updated_at",
                )
            )
            Job.objects.filter(pk=message.job_id, status=Job.Status.FAILED).update(
                status=Job.Status.QUEUED,
                error_code="",
                error_message="",
                completed_at=None,
                updated_at=timezone.now(),
            )
            WorkerFailure.objects.filter(
                job=message.job, failure_kind="outbox_dead_letter", replayed_at__isnull=True
            ).update(replayed_at=timezone.now())
        return message


@injectable
class JobService:
    """Application service for durable job lifecycle and owner-scoped reads."""

    def __init__(self, relay: JobRelay):
        self.relay = relay

    def create(
        self,
        *,
        owner: Any,
        task_name: str,
        idempotency_key: str,
        payload: dict[str, Any] | None = None,
    ) -> tuple[Job, bool]:
        clean_task_name = task_name.strip()
        clean_key = idempotency_key.strip()
        if not clean_task_name or not clean_key:
            raise ValueError("task_name and idempotency_key are required")
        if len(clean_key) > 128:
            raise ValueError("idempotency_key must be 128 characters or fewer")
        task_policy(clean_task_name)
        request_payload = dict(payload or {})
        request_payload.setdefault("correlation_id", str(uuid4()))
        trace_id, span_id = current_trace_ids()
        if trace_id and not request_payload.get("trace_id"):
            request_payload["trace_id"] = trace_id
        if span_id and not request_payload.get("span_id"):
            request_payload["span_id"] = span_id
        if trace_id and span_id and not request_payload.get("traceparent"):
            request_payload["traceparent"] = f"00-{trace_id}-{span_id}-01"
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
                    OutboxMessage.objects.create(
                        job=job, task_name=clean_task_name, payload=request_payload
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

        return job, created

    def get_for_owner(self, *, job_id: UUID, owner: Any) -> Job | None:
        return Job.objects.filter(pk=job_id, owner=owner).first()

    def relay_pending_messages(
        self,
        *,
        limit: int = 100,
        send: Callable[[OutboxMessage], str] | None = None,
        owner_token: UUID | None = None,
    ) -> dict[str, int]:
        return self.relay.relay_pending_messages(limit=limit, send=send, owner_token=owner_token)
