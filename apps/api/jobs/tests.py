from unittest.mock import Mock

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Job, OutboxMessage
from .services import JobIdempotencyConflict, create_job, relay_pending_messages

pytestmark = pytest.mark.django_db


def test_create_job_is_idempotent_and_dispatches_once(django_capture_on_commit_callbacks):
    user = get_user_model().objects.create_user("job-owner")
    dispatch = Mock(return_value="celery-123")

    with django_capture_on_commit_callbacks(execute=True):
        job, created = create_job(
            owner=user,
            task_name="reports.export",
            idempotency_key="export-1",
            payload={"format": "pdf"},
            dispatch=dispatch,
        )
        assert created is True
        assert job.status == Job.Status.QUEUED
        assert dispatch.call_count == 0

    job.refresh_from_db()
    assert dispatch.call_count == 1
    assert job.celery_task_id == ""
    assert job.outbox.status == OutboxMessage.Status.PENDING

    replay, created = create_job(
        owner=user,
        task_name="reports.export",
        idempotency_key="export-1",
        payload={"format": "pdf"},
        dispatch=dispatch,
    )
    assert created is False
    assert replay.pk == job.pk
    assert dispatch.call_count == 1


def test_outbox_relay_marks_delivery_and_assigns_task_id():
    user = get_user_model().objects.create_user("job-owner")
    job, _ = create_job(
        owner=user,
        task_name="reports.export",
        idempotency_key="export-1",
        payload={"format": "pdf"},
    )

    result = relay_pending_messages(send=lambda message: "celery-123")
    job.refresh_from_db()

    assert result == {"claimed": 1, "sent": 1, "retried": 0, "dead": 0}
    assert job.celery_task_id == "celery-123"
    assert job.outbox.status == OutboxMessage.Status.SENT


def test_outbox_relay_retries_valkey_failure_without_losing_message():
    user = get_user_model().objects.create_user("job-owner")
    job, _ = create_job(
        owner=user,
        task_name="reports.export",
        idempotency_key="export-1",
        payload={"format": "pdf"},
    )

    result = relay_pending_messages(send=Mock(side_effect=ConnectionError("Valkey down")))
    job.refresh_from_db()

    assert result == {"claimed": 1, "sent": 0, "retried": 1, "dead": 0}
    assert job.status == Job.Status.QUEUED
    assert job.outbox.status == OutboxMessage.Status.PENDING
    assert job.outbox.attempt_count == 1
    assert job.outbox.last_error == "Valkey down"


def test_idempotency_key_cannot_change_request():
    user = get_user_model().objects.create_user("job-owner")
    create_job(
        owner=user,
        task_name="reports.export",
        idempotency_key="export-1",
        payload={"format": "pdf"},
    )

    with pytest.raises(JobIdempotencyConflict):
        create_job(
            owner=user,
            task_name="reports.export",
            idempotency_key="export-1",
            payload={"format": "csv"},
        )

    with pytest.raises(JobIdempotencyConflict):
        create_job(
            owner=user,
            task_name="scoring.run",
            idempotency_key="export-1",
            payload={"format": "pdf"},
        )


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
        task_name="reports.export",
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
