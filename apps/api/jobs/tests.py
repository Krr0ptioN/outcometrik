from datetime import timedelta
from unittest.mock import Mock
from uuid import uuid4

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Job, OutboxMessage, SchedulerLease, WorkerFailure
from .services import JobIdempotencyConflict, JobRelay, JobService, UnknownTaskError

pytestmark = pytest.mark.django_db


def test_create_job_is_idempotent_and_dispatches_once():
    user = get_user_model().objects.create_user("job-owner")
    relay = Mock()
    service = JobService(relay=relay)

    job, created = service.create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="export-1",
        payload={"format": "pdf"},
    )
    assert created is True
    assert job.status == Job.Status.QUEUED
    assert relay.wake.call_count == 0

    job.refresh_from_db()
    assert relay.wake.call_count == 0
    assert job.celery_task_id == ""
    assert job.outbox.status == OutboxMessage.Status.PENDING

    replay, created = service.create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="export-1",
        payload={"format": "pdf"},
    )
    assert created is False
    assert replay.pk == job.pk
    assert relay.wake.call_count == 0


def test_job_service_is_registered_with_wireup():
    from academic.services import academic_service_provider

    service = academic_service_provider.provide(JobService)
    assert isinstance(service, JobService)
    assert isinstance(service.relay, JobRelay)


def test_outbox_relay_marks_delivery_and_assigns_task_id():
    user = get_user_model().objects.create_user("job-owner")
    service = JobService(relay=JobRelay())
    job, _ = service.create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="export-1",
        payload={"format": "pdf"},
    )

    result = service.relay_pending_messages(send=lambda message: "celery-123")
    job.refresh_from_db()

    assert result == {"claimed": 1, "sent": 1, "retried": 0, "dead": 0}
    assert job.celery_task_id == "celery-123"
    assert job.outbox.status == OutboxMessage.Status.SENT


def test_outbox_relay_retries_valkey_failure_without_losing_message():
    user = get_user_model().objects.create_user("job-owner")
    service = JobService(relay=JobRelay())
    job, _ = service.create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="export-1",
        payload={"format": "pdf"},
    )

    result = service.relay_pending_messages(send=Mock(side_effect=ConnectionError("Valkey down")))
    job.refresh_from_db()

    assert result == {"claimed": 1, "sent": 0, "retried": 1, "dead": 0}
    assert job.status == Job.Status.QUEUED
    assert job.outbox.status == OutboxMessage.Status.PENDING
    assert job.outbox.attempt_count == 1
    assert job.outbox.last_error == "Valkey down"


def test_idempotency_key_cannot_change_request():
    user = get_user_model().objects.create_user("job-owner")
    JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="export-1",
        payload={"format": "pdf"},
    )

    with pytest.raises(JobIdempotencyConflict):
        JobService(relay=Mock()).create(
            owner=user,
            task_name="reports.tasks.export",
            idempotency_key="export-1",
            payload={"format": "csv"},
        )

    with pytest.raises(JobIdempotencyConflict):
        JobService(relay=Mock()).create(
            owner=user,
            task_name="scoring.tasks.calculate",
            idempotency_key="export-1",
            payload={"format": "pdf"},
        )


def test_trace_metadata_does_not_change_request_identity():
    user = get_user_model().objects.create_user("job-trace-owner")
    service = JobService(relay=Mock())
    first, created = service.create(
        owner=user,
        task_name="scoring.tasks.calculate",
        idempotency_key="scoring-1",
        payload={"program_id": "program-1", "trace_id": "trace-a"},
    )
    replay, replayed = service.create(
        owner=user,
        task_name="scoring.tasks.calculate",
        idempotency_key="scoring-1",
        payload={"program_id": "program-1", "trace_id": "trace-b"},
    )

    assert created is True
    assert replayed is False
    assert replay.pk == first.pk


def test_job_service_captures_active_trace_metadata_without_changing_identity(monkeypatch):
    user = get_user_model().objects.create_user("job-trace-capture-owner")
    monkeypatch.setattr("jobs.services.current_trace_ids", lambda: ("trace-a", "span-a"))

    job, created = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="export-trace-capture",
        payload={"format": "pdf"},
    )

    assert created is True
    assert job.payload["trace_id"] == "trace-a"
    assert job.payload["span_id"] == "span-a"


def test_job_transitions_store_terminal_error_and_progress():
    user = get_user_model().objects.create_user("job-owner")
    job = Job.objects.create(
        owner=user,
        task_name="scoring.run",
        idempotency_key="run-1",
        request_fingerprint="fingerprint",
    )

    job.mark_running()
    job.update_progress(40, "Calculating")
    job.mark_failed("calculation_failed", "The calculation could not be completed")
    job.refresh_from_db()

    assert job.status == Job.Status.FAILED
    assert job.progress == 40
    assert job.error_code == "calculation_failed"
    assert job.completed_at is not None


def test_job_status_is_owner_scoped_and_does_not_expose_payload():
    owner = get_user_model().objects.create_user("job-owner")
    stranger = get_user_model().objects.create_user("job-stranger")
    job = Job.objects.create(
        owner=owner,
        task_name="reports.tasks.export",
        idempotency_key="export-1",
        request_fingerprint="fingerprint",
        payload={"private": "input"},
        status=Job.Status.SUCCEEDED,
        progress=100,
        result_reference="artifact-1",
        completed_at=timezone.now(),
    )

    client = APIClient()
    client.force_authenticate(owner)
    response = client.get(f"/api/v1/jobs/{job.pk}/")
    assert response.status_code == 200
    assert response.data["status"] == "succeeded"
    assert response.data["result_reference"] == "artifact-1"
    assert "payload" not in response.data

    client.force_authenticate(stranger)
    assert client.get(f"/api/v1/jobs/{job.pk}/").status_code == 404


def test_task_submission_requires_owned_task_family():
    user = get_user_model().objects.create_user("task-owner")

    with pytest.raises(UnknownTaskError):
        JobService(relay=Mock()).create(
            owner=user,
            task_name="unknown.tasks.poison",
            idempotency_key="poison-1",
            payload={},
        )


def test_relay_lease_fences_duplicate_scheduler_and_expires():
    first = uuid4()
    second = uuid4()
    now = timezone.now()

    assert JobRelay.acquire_scheduler_lease(first, now=now) is True
    assert JobRelay.acquire_scheduler_lease(second, now=now) is False
    assert JobRelay.acquire_scheduler_lease(second, now=now + timedelta(seconds=16)) is True

    lease = SchedulerLease.objects.get(name="jobs.relay_outbox")
    assert lease.owner_token == second
    assert lease.generation == 2


def test_terminal_failure_is_durable_and_correlated():
    user = get_user_model().objects.create_user("failure-owner")
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="failure-1",
        payload={"traceparent": "00-trace-span-01", "correlation_id": "corr-1"},
    )
    job.mark_failed("export_failed", "The report could not be generated.")
    WorkerFailure.objects.create(
        job=job,
        task_name=job.task_name,
        queue_name="reports",
        attempt_count=4,
        max_attempts=4,
        failure_code="export_failed",
        failure_kind="retry_exhausted",
        safe_message="The report could not be generated.",
        correlation_id=job.payload["correlation_id"],
        trace_id="trace",
    )
    failure = job.worker_failures.get()
    assert failure.queue_name == "reports"
    assert failure.attempt_count == failure.max_attempts
    assert failure.correlation_id == "corr-1"


def test_dead_letter_replay_requires_operator_and_restores_queue():
    user = get_user_model().objects.create_user("replay-owner")
    operator = get_user_model().objects.create_user("operator", is_staff=True)
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="replay-1",
        payload={},
    )
    job.mark_failed("delivery_failed", "The job could not be delivered to the worker queue.")
    outbox = job.outbox
    outbox.status = OutboxMessage.Status.DEAD
    outbox.save(update_fields=("status",))

    with pytest.raises(PermissionError):
        JobRelay().replay_dead_message(message_id=outbox.pk, operator=user)
    JobRelay().replay_dead_message(message_id=outbox.pk, operator=operator)
    outbox.refresh_from_db()
    job.refresh_from_db()
    assert outbox.status == OutboxMessage.Status.PENDING
    assert job.status == Job.Status.QUEUED


def test_relay_preserves_correlation_headers():
    user = get_user_model().objects.create_user("trace-owner")
    _job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="trace-1",
        payload={"traceparent": "00-abc-def-01", "correlation_id": "corr-2"},
    )
    captured = {}

    def send(message):
        captured.update(message.payload)
        return "celery-trace-1"

    JobRelay().relay_pending_messages(send=send)
    assert captured["traceparent"] == "00-abc-def-01"
    assert captured["correlation_id"] == "corr-2"
