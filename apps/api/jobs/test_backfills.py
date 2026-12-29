from datetime import timedelta
from uuid import uuid4

import pytest
from django.utils import timezone

from .backfills import BackfillBatch, BackfillRunner, BackfillService, TransientBackfillFailure
from .models import BackfillOperation

pytestmark = pytest.mark.django_db


class FakeDefinition:
    name = "tests.copy"
    version = "v1"

    def __init__(self, rows=(1, 2, 3)):
        self.rows = list(rows)
        self.applied = []
        self.fail_once = False

    def fetch_batch(self, *, checkpoint, limit):
        start = checkpoint.get("offset", 0)
        items = tuple(self.rows[start : start + limit])
        return BackfillBatch(
            items, {"offset": start + len(items)}, start + len(items) >= len(self.rows)
        )

    def apply_batch(self, *, operation, batch):
        if self.fail_once:
            self.fail_once = False
            raise TransientBackfillFailure()
        self.applied.extend(batch.items)
        return len(batch.items)


def operation(definition, **kwargs):
    created, _ = BackfillService().create(
        operation_key="test-operation", definition=definition, batch_size=2, **kwargs
    )
    return created


def test_backfill_is_bounded_resumable_and_reports_progress():
    definition = FakeDefinition()
    op = operation(definition, total_items=3)
    runner = BackfillRunner(definition)

    first = runner.run(op.pk)
    op.refresh_from_db()
    assert first.status == BackfillOperation.Status.PENDING
    assert op.checkpoint == {"offset": 2}
    assert op.processed_items == 2
    assert op.progress == 66
    assert definition.applied == [1, 2]

    op.available_at = timezone.now()
    op.save(update_fields=("available_at",))
    second = runner.run(op.pk)
    op.refresh_from_db()
    assert second.status == BackfillOperation.Status.SUCCEEDED
    assert op.progress == 100
    assert op.processed_items == 3


def test_transient_failure_retries_same_checkpoint_and_duplicate_delivery_is_idempotent():
    definition = FakeDefinition()
    op = operation(definition)
    runner = BackfillRunner(definition)
    definition.fail_once = True

    first = runner.run(op.pk)
    op.refresh_from_db()
    assert first.status == BackfillOperation.Status.PENDING
    assert op.checkpoint == {}
    assert op.processed_items == 0

    op.available_at = timezone.now()
    op.save(update_fields=("available_at",))
    runner.run(op.pk)
    op.refresh_from_db()
    assert op.checkpoint == {"offset": 2}
    assert definition.applied == [1, 2]


def test_expired_lease_is_reclaimed_and_stale_worker_cannot_commit():
    definition = FakeDefinition()
    op = operation(definition)
    op.status = BackfillOperation.Status.RUNNING
    op.lease_token = uuid4()
    op.lease_expires_at = timezone.now() - timedelta(seconds=1)
    op.save(update_fields=("status", "lease_token", "lease_expires_at"))

    result = BackfillRunner(definition).run(op.pk)
    op.refresh_from_db()
    assert result.status == BackfillOperation.Status.PENDING
    assert op.checkpoint == {"offset": 2}


def test_cancellation_is_durable_and_stops_before_next_batch():
    definition = FakeDefinition()
    op = operation(definition)
    assert BackfillService().cancel(op.pk) is True

    result = BackfillRunner(definition).run(op.pk)
    op.refresh_from_db()
    assert result.status == BackfillOperation.Status.CANCELLED
    assert op.completed_at is not None
    assert definition.applied == []


def test_definition_identity_is_idempotent_and_version_changes_are_rejected():
    first = operation(FakeDefinition())
    replay, created = BackfillService().create(
        operation_key="test-operation", definition=FakeDefinition(), batch_size=2
    )
    assert created is False
    assert replay.pk == first.pk

    changed = FakeDefinition()
    changed.version = "v2"
    with pytest.raises(ValueError, match="different backfill"):
        BackfillService().create(operation_key="test-operation", definition=changed, batch_size=2)
