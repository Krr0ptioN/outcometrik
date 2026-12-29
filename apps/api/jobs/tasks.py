import os
import socket
from uuid import NAMESPACE_DNS, UUID, uuid4, uuid5

from celery import shared_task

from academic.services import academic_service_provider

from .services import JobService

RELAY_OWNER_TOKEN = (
    UUID(os.environ["CELERY_RELAY_OWNER_TOKEN"])
    if os.getenv("CELERY_RELAY_OWNER_TOKEN")
    else uuid5(NAMESPACE_DNS, f"{socket.gethostname()}:{os.getpid()}:{uuid4()}")
)


@shared_task(name="jobs.relay_outbox", ignore_result=True)
def relay_outbox() -> dict[str, int]:
    return academic_service_provider.provide(JobService).relay_pending_messages(
        owner_token=RELAY_OWNER_TOKEN
    )
