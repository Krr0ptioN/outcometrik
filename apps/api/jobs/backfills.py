"""Worker-driven online backfill contracts and execution.

Backfill definitions are domain-owned adapters. They must return a stable,
ordered batch and apply it idempotently. The framework persists the cursor only
after the adapter's batch transaction commits, so a redelivery safely repeats a
partially completed batch.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import timedelta
from typing import Any, Protocol
from uuid import UUID, uuid4

from django.db import DatabaseError, IntegrityError, transaction
from django.utils import timezone

from .models import BackfillOperation

logger = logging.getLogger(__name__)
DEFAULT_LEASE = timedelta(minutes=10)


@dataclass(frozen=True, slots=True)
class BackfillBatch:
    """A bounded, ordered unit of domain work."""

    items: tuple[Any, ...]
    next_checkpoint: dict[str, Any]
    complete: bool = False


class BackfillDefinition(Protocol):
    """The small seam domain modules implement for a reusable backfill."""

    name: str
    version: str

    def fetch_batch(self, *, checkpoint: dict[str, Any], limit: int) -> BackfillBatch: ...

    def apply_batch(self, *, operation: BackfillOperation, batch: BackfillBatch) -> int: ...


class BackfillFailure(Exception):
    """A safe, terminal failure contract for a backfill operation."""

    def __init__(self, code: str, detail: str):
        super().__init__(detail)
        self.code = code
        self.detail = detail


class TransientBackfillFailure(Exception):
    """A failure that leaves the cursor unchanged and may be retried."""


@dataclass(frozen=True, slots=True)
class BackfillRun:
    status: str
    processed: int = 0
    checkpoint: dict[str, Any] | None = None


class BackfillService:
    """Creates and controls durable backfill operations."""

    def create(
        self,
        *,
        operation_key: str,
        definition: BackfillDefinition,
        batch_size: int = 500,
        total_items: int | None = None,
    ) -> tuple[BackfillOperation, bool]:
        key = operation_key.strip()
        if not key:
            raise ValueError("operation_key is required")
        if batch_size < 1:
            raise ValueError("batch_size must be positive")
        try:
            with transaction.atomic():
                operation = BackfillOperation.objects.create(
                    operation_key=key,
                    definition_name=definition.name,
                    definition_version=definition.version,
                    batch_size=batch_size,
                    total_items=total_items,
                )
        except IntegrityError:
            operation = BackfillOperation.objects.get(operation_key=key)
            if (
                operation.definition_name != definition.name
                or operation.definition_version != definition.version
                or operation.batch_size != batch_size
            ):
                raise ValueError(
                    "operation_key was already used with a different backfill"
                ) from None
            return operation, False
        return operation, True

    def cancel(self, operation_id: UUID) -> bool:
        """Request cancellation without interrupting a committed batch."""
        updated = BackfillOperation.objects.filter(
            pk=operation_id,
            status__in=(BackfillOperation.Status.PENDING, BackfillOperation.Status.RUNNING),
        ).update(cancel_requested=True, updated_at=timezone.now())
        return bool(updated)


class BackfillRunner:
    """Runs exactly one fenced batch, making restart and throttling explicit."""

    def __init__(
        self,
        definition: BackfillDefinition,
        *,
        lease_duration: timedelta = DEFAULT_LEASE,
        throttle: timedelta = timedelta(0),
    ) -> None:
        self.definition = definition
        self.lease_duration = lease_duration
        self.throttle = throttle

    def run(self, operation_id: UUID) -> BackfillRun:
        operation = self._claim(operation_id)
        if operation is None:
            current = BackfillOperation.objects.get(pk=operation_id)
            return BackfillRun(current.status, current.processed_items, current.checkpoint)

        if operation.cancel_requested:
            self._cancel(operation, "Cancellation requested before the next batch.")
            return BackfillRun(BackfillOperation.Status.CANCELLED, operation.processed_items)

        try:
            batch = self.definition.fetch_batch(
                checkpoint=operation.checkpoint.copy(), limit=operation.batch_size
            )
            if not batch.items and not batch.complete:
                raise BackfillFailure("empty_batch", "The backfill could not advance its cursor.")
            with transaction.atomic():
                processed = self.definition.apply_batch(operation=operation, batch=batch)
                if processed < 0 or processed > len(batch.items):
                    raise BackfillFailure(
                        "invalid_batch_result", "The backfill returned an invalid batch count."
                    )
                current = BackfillOperation.objects.select_for_update().get(pk=operation.pk)
                self._assert_lease(current, operation.lease_token)
                current.checkpoint = batch.next_checkpoint
                current.processed_items += processed
                current.progress = self._progress(current, batch.complete)
                current.progress_message = f"Processed {current.processed_items} items."[:500]
                current.lease_token = None
                current.lease_expires_at = None
                if batch.complete:
                    current.status = BackfillOperation.Status.SUCCEEDED
                    current.progress = 100
                    current.completed_at = timezone.now()
                else:
                    current.status = BackfillOperation.Status.PENDING
                    current.available_at = timezone.now() + self.throttle
                current.save(
                    update_fields=(
                        "checkpoint",
                        "processed_items",
                        "progress",
                        "progress_message",
                        "lease_token",
                        "lease_expires_at",
                        "status",
                        "available_at",
                        "completed_at",
                        "updated_at",
                    )
                )
            return BackfillRun(current.status, current.processed_items, current.checkpoint)
        except TransientBackfillFailure:
            self._release(operation)
            return BackfillRun(BackfillOperation.Status.PENDING, operation.processed_items)
        except BackfillFailure as exc:
            self._fail(operation, exc.code, exc.detail)
            return BackfillRun(BackfillOperation.Status.FAILED, operation.processed_items)
        except DatabaseError:
            self._release(operation)
            raise
        except Exception:
            logger.exception("Backfill %s failed", operation.pk)
            self._fail(operation, "backfill_failed", "The backfill could not be completed.")
            return BackfillRun(BackfillOperation.Status.FAILED, operation.processed_items)

    def _claim(self, operation_id: UUID) -> BackfillOperation | None:
        now = timezone.now()
        with transaction.atomic():
            operation = BackfillOperation.objects.select_for_update().get(pk=operation_id)
            if operation.status in {
                BackfillOperation.Status.SUCCEEDED,
                BackfillOperation.Status.FAILED,
                BackfillOperation.Status.CANCELLED,
            }:
                return None
            if operation.cancel_requested:
                return operation
            if (
                operation.status == BackfillOperation.Status.PENDING
                and operation.available_at > now
            ):
                return None
            if operation.status == BackfillOperation.Status.RUNNING and (
                operation.lease_expires_at is None or operation.lease_expires_at > now
            ):
                return None
            operation.status = BackfillOperation.Status.RUNNING
            operation.lease_token = uuid4()
            operation.lease_expires_at = now + self.lease_duration
            operation.started_at = operation.started_at or now
            operation.save(
                update_fields=(
                    "status",
                    "lease_token",
                    "lease_expires_at",
                    "started_at",
                    "updated_at",
                )
            )
            return operation

    @staticmethod
    def _assert_lease(operation: BackfillOperation, token: UUID | None) -> None:
        if token is None or operation.lease_token != token:
            raise BackfillFailure("stale_lease", "The backfill lease is no longer valid.")

    def _release(self, operation: BackfillOperation) -> None:
        BackfillOperation.objects.filter(pk=operation.pk, lease_token=operation.lease_token).update(
            status=BackfillOperation.Status.PENDING,
            lease_token=None,
            lease_expires_at=None,
            available_at=timezone.now() + self.throttle,
            updated_at=timezone.now(),
        )

    @staticmethod
    def _cancel(operation: BackfillOperation, message: str) -> None:
        BackfillOperation.objects.filter(pk=operation.pk, lease_token=operation.lease_token).update(
            status=BackfillOperation.Status.CANCELLED,
            error_code="cancelled",
            error_message=message,
            lease_token=None,
            lease_expires_at=None,
            completed_at=timezone.now(),
            updated_at=timezone.now(),
        )

    @staticmethod
    def _fail(operation: BackfillOperation, code: str, message: str) -> None:
        BackfillOperation.objects.filter(pk=operation.pk, lease_token=operation.lease_token).update(
            status=BackfillOperation.Status.FAILED,
            error_code=code[:100],
            error_message=message[:1000],
            lease_token=None,
            lease_expires_at=None,
            completed_at=timezone.now(),
            updated_at=timezone.now(),
        )

    @staticmethod
    def _progress(operation: BackfillOperation, complete: bool) -> int:
        if complete:
            return 100
        if not operation.total_items:
            return operation.progress
        return min(99, operation.processed_items * 100 // operation.total_items)
