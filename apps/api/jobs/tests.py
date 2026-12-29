import socket
from contextlib import contextmanager
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import NAMESPACE_DNS, uuid4, uuid5

import pytest
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import DatabaseError, IntegrityError
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Job, OutboxMessage, SchedulerLease, WorkerFailure
from .services import (
    DELIVERY_ERROR_SUMMARY,
    JobIdempotencyConflict,
    JobRelay,
    JobService,
    UnknownTaskError,
    task_policy,
    task_queue,
)
from .workflows import (
    DurableJobWorkflow,
    WorkflowResult,
    apply_task_context,
    claim_job,
    persist_claim_failure,
    persist_context_failure,
    retry_after_context_failure,
)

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
    assert job.outbox.last_error == DELIVERY_ERROR_SUMMARY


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


def test_default_relay_owner_is_instance_specific():
    from jobs.tasks import RELAY_OWNER_TOKEN

    assert RELAY_OWNER_TOKEN != uuid5(NAMESPACE_DNS, socket.gethostname())


def test_same_owner_lease_loss_stops_publish_before_fencing():
    user = get_user_model().objects.create_user("lease-loss-owner")
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="lease-loss-1",
        payload={},
    )
    owner_token = uuid4()
    assert JobRelay.acquire_scheduler_lease(owner_token) is True
    sender = Mock(return_value="should-not-publish")
    relay = JobRelay()

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(relay, "renew_scheduler_lease", lambda token: False)
        result = relay.relay_pending_messages(send=sender, owner_token=owner_token)

    job.refresh_from_db()
    assert result["sent"] == 0
    assert sender.call_count == 0
    assert job.outbox.status == OutboxMessage.Status.PROCESSING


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
    outbox.attempt_count = outbox.max_attempts
    outbox.save(update_fields=("status", "attempt_count"))

    with pytest.raises(PermissionError):
        JobRelay().replay_dead_message(message_id=outbox.pk, operator=user)
    JobRelay().replay_dead_message(message_id=outbox.pk, operator=operator)
    outbox.refresh_from_db()
    job.refresh_from_db()
    assert outbox.status == OutboxMessage.Status.PENDING
    assert outbox.attempt_count == 0
    assert job.status == Job.Status.QUEUED

    result = JobRelay().relay_pending_messages(
        send=Mock(side_effect=RuntimeError("broker secret detail"))
    )
    assert result["retried"] == 1
    outbox.refresh_from_db()
    assert outbox.last_error == DELIVERY_ERROR_SUMMARY
    assert "broker secret detail" not in outbox.last_error


def test_exhausted_delivery_is_durable_without_raw_error_leakage():
    user = get_user_model().objects.create_user("poison-owner")
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="poison-delivery-1",
        payload={},
    )
    outbox = job.outbox
    outbox.max_attempts = 1
    outbox.save(update_fields=("max_attempts",))

    result = JobRelay().relay_pending_messages(
        send=Mock(side_effect=RuntimeError("private broker response"))
    )

    assert result["dead"] == 1
    outbox.refresh_from_db()
    job.refresh_from_db()
    assert outbox.last_error == DELIVERY_ERROR_SUMMARY
    assert "private broker response" not in outbox.last_error
    failure = job.worker_failures.get()
    assert failure.failure_kind == "outbox_dead_letter"
    assert failure.metadata == {"error_type": "RuntimeError"}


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


def test_registered_task_owns_declared_queue():
    assert task_queue("reports.tasks.export") == "reports"
    assert task_queue("scoring.tasks.calculate") == "scoring"
    assert task_policy("reports.tasks.export").queue == "reports"


def test_task_policy_requires_live_registration(monkeypatch):
    from config.celery import app

    monkeypatch.setattr(app.loader, "import_default_modules", lambda: None)
    monkeypatch.delitem(app.tasks, "reports.tasks.export", raising=False)
    with pytest.raises(UnknownTaskError):
        task_policy("reports.tasks.export")


def test_exhausted_claim_failure_is_durable():
    user = get_user_model().objects.create_user("claim-failure-owner")
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="claim-failure-1",
        payload={},
    )
    task = SimpleNamespace(request=SimpleNamespace(retries=3), max_retries=3)

    assert persist_claim_failure(str(job.pk), task=task) is True
    job.refresh_from_db()
    assert job.status == Job.Status.FAILED
    assert job.error_code == "claim_failed"
    failure = job.worker_failures.get()
    assert failure.failure_kind == "claim_retry_exhausted"
    assert failure.attempt_count == 4


def test_claim_failure_cannot_overwrite_a_newer_running_claim():
    user = get_user_model().objects.create_user("concurrent-claim-owner")
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="concurrent-claim-1",
        payload={},
    )
    claimed = claim_job(str(job.pk))
    task = SimpleNamespace(request=SimpleNamespace(retries=3), max_retries=3)

    assert persist_claim_failure(str(job.pk), task=task) is True
    claimed.refresh_from_db()
    assert claimed.status == Job.Status.RUNNING
    assert not claimed.worker_failures.exists()


def test_context_failure_is_fenced_and_terminal():
    user = get_user_model().objects.create_user("context-failure-owner")
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="context-failure-1",
        payload={},
    )
    claimed = claim_job(str(job.pk))
    task = SimpleNamespace(request=SimpleNamespace(retries=3), max_retries=3)

    assert persist_context_failure(claimed, task=task) is True
    claimed.refresh_from_db()
    assert claimed.status == Job.Status.FAILED
    assert claimed.error_code == "context_failed"
    assert claimed.worker_failures.get().failure_kind == "context_persistence_failure"


def test_worker_span_uses_extracted_parent_context(monkeypatch):
    user = get_user_model().objects.create_user("span-parent-owner")
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="span-parent-1",
        payload={},
    )
    parent = object()
    observed = {}

    @contextmanager
    def fake_span(name, attributes=None, parent_context=None):
        observed.update(name=name, parent_context=parent_context)
        yield None

    class ProbeWorkflow(DurableJobWorkflow):
        name = "probe"
        start_message = "Starting probe"

        @property
        def failure_code(self):
            return "probe_failed"

        @property
        def failure_message(self):
            return "The probe failed."

        def execute(self, job):
            return WorkflowResult({})

    monkeypatch.setattr("jobs.workflows.apply_task_context", lambda job, task: parent)
    monkeypatch.setattr("jobs.workflows.traced_span", fake_span)
    task = SimpleNamespace(request=SimpleNamespace(retries=0), max_retries=3)

    assert ProbeWorkflow().run(task=task, job_id=str(job.pk)) == str(job.pk)
    assert observed == {"name": "probe", "parent_context": parent}


def test_task_headers_are_extracted_into_durable_job_context():
    user = get_user_model().objects.create_user("worker-trace-owner")
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="worker-trace-1",
        payload={},
    )
    job.payload.pop("correlation_id")
    job.save(update_fields=("payload",))
    job = claim_job(str(job.pk))
    task = SimpleNamespace(
        request=SimpleNamespace(
            headers={
                "traceparent": "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01",
                "x-correlation-id": "corr-worker",
            }
        )
    )

    apply_task_context(job, task)
    job.refresh_from_db()
    assert job.payload["traceparent"].startswith("00-aaaa")
    assert job.payload["trace_id"] == "a" * 32
    assert job.payload["span_id"] == "b" * 16
    assert job.payload["correlation_id"] == "corr-worker"


def test_management_command_replays_only_for_staff_operator():
    user = get_user_model().objects.create_user("command-owner")
    operator = get_user_model().objects.create_user("command-operator", is_staff=True)
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="command-replay-1",
        payload={},
    )
    outbox = job.outbox
    outbox.status = OutboxMessage.Status.DEAD
    outbox.save(update_fields=("status",))

    with pytest.raises(CommandError):
        call_command("replay_dead_job", str(outbox.pk), operator=user.username)
    call_command("replay_dead_job", str(outbox.pk), operator=operator.username)
    outbox.refresh_from_db()
    assert outbox.status == OutboxMessage.Status.PENDING


def test_celery_publish_carries_w3c_and_correlation_headers(monkeypatch):
    user = get_user_model().objects.create_user("broker-trace-owner")
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="broker-trace-1",
        payload={"traceparent": "00-abc-def-01", "correlation_id": "corr-3"},
    )
    sent = {}

    class Result:
        id = "celery-trace-2"

    def send_task(name, **kwargs):
        sent.update(name=name, **kwargs)
        return Result()

    monkeypatch.setattr("config.celery.app.send_task", send_task)
    JobRelay._send_to_celery(job.outbox)

    assert sent["queue"] == "reports"
    assert sent["headers"] == {
        "traceparent": "00-abc-def-01",
        "x-correlation-id": "corr-3",
    }


def test_retry_after_context_failure_still_retries_when_requeue_raises_database_error(monkeypatch):
    user = get_user_model().objects.create_user("context-retry-owner")
    job, _ = JobService(relay=Mock()).create(
        owner=user,
        task_name="reports.tasks.export",
        idempotency_key="context-retry-1",
        payload={},
    )
    claimed = claim_job(str(job.pk))
    original_error = DatabaseError("context persistence failed")

    class RetryTriggered(Exception):
        pass

    retry_calls = []

    def fake_retry(*, exc, countdown):
        retry_calls.append((exc, countdown))
        return RetryTriggered("retrying")

    task = SimpleNamespace(
        request=SimpleNamespace(retries=1),
        max_retries=3,
        retry=fake_retry,
    )
    monkeypatch.setattr(
        "jobs.workflows.requeue_job",
        Mock(side_effect=DatabaseError("db unavailable during requeue")),
    )
    monkeypatch.setattr("jobs.workflows.retry_countdown", lambda _task: 15)

    with pytest.raises(RetryTriggered):
        retry_after_context_failure(claimed, task=task, exc=original_error)

    assert retry_calls == [(original_error, 15)]


def test_acquire_scheduler_lease_handles_cold_start_unique_constraint_race(monkeypatch):
    monkeypatch.setattr(
        SchedulerLease.objects,
        "create",
        Mock(side_effect=IntegrityError("duplicate key value violates unique constraint")),
    )

    assert JobRelay.acquire_scheduler_lease(uuid4()) is False
