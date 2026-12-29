import os
import socket
from uuid import NAMESPACE_DNS, UUID, uuid4, uuid5

from celery import shared_task
from django.utils import timezone

from academic.services import academic_service_provider

from .backfills import BackfillRunner
from .services import JobService

BACKFILL_DEFINITIONS = {}

RELAY_OWNER_TOKEN = (
    UUID(os.environ["CELERY_RELAY_OWNER_TOKEN"])
    if os.getenv("CELERY_RELAY_OWNER_TOKEN")
    else uuid5(NAMESPACE_DNS, f"{socket.gethostname()}:{os.getpid()}:{uuid4()}")
)


def register_backfill(definition) -> None:
    """Register a domain-owned definition during worker startup."""
    BACKFILL_DEFINITIONS[definition.name] = definition


@shared_task(name="jobs.relay_outbox", ignore_result=True)
def relay_outbox() -> dict[str, int]:
    return academic_service_provider.provide(JobService).relay_pending_messages(
        owner_token=RELAY_OWNER_TOKEN
    )


@shared_task(bind=True, name="jobs.run_backfill", ignore_result=True)
def run_backfill(task, *, operation_id: str) -> None:
    """Execute one bounded batch and redeliver while work remains."""
    from .models import BackfillOperation

    operation = BackfillOperation.objects.get(pk=operation_id)
    definition = BACKFILL_DEFINITIONS.get(operation.definition_name)
    if definition is None or definition.version != operation.definition_version:
        operation.status = BackfillOperation.Status.FAILED
        operation.error_code = "definition_unavailable"
        operation.error_message = "The backfill definition is unavailable for this worker version."
        operation.completed_at = timezone.now()
        operation.save(
            update_fields=("status", "error_code", "error_message", "completed_at", "updated_at")
        )
        return

    result = BackfillRunner(definition).run(operation.pk)
    if result.status == BackfillOperation.Status.PENDING:
        raise task.retry(countdown=1)
