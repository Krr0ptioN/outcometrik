from celery import shared_task

from .services import relay_pending_messages


@shared_task(name="jobs.relay_outbox", ignore_result=True)
def relay_outbox() -> None:
    relay_pending_messages()
