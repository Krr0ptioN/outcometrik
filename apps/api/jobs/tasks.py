import os
import socket
from uuid import NAMESPACE_DNS, UUID, uuid5

from celery import shared_task

from academic.services import academic_service_provider

from .services import JobService


@shared_task(name="jobs.relay_outbox", ignore_result=True)
def relay_outbox() -> dict[str, int]:
    owner = os.getenv("CELERY_RELAY_OWNER_TOKEN")
    owner_token = UUID(owner) if owner else uuid5(NAMESPACE_DNS, socket.gethostname())
    return academic_service_provider.provide(JobService).relay_pending_messages(
        owner_token=owner_token
    )
