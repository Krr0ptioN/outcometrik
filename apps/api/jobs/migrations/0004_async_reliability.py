import uuid

import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("jobs", "0003_job_execution_token")]

    operations = [
        migrations.AddField(
            model_name="outboxmessage",
            name="replayed_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.CreateModel(
            name="SchedulerLease",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True, primary_key=True, serialize=False, verbose_name="ID"
                    ),
                ),
                ("name", models.CharField(max_length=100, unique=True)),
                ("owner_token", models.UUIDField()),
                ("generation", models.PositiveIntegerField(default=1)),
                ("expires_at", models.DateTimeField()),
                ("heartbeat_at", models.DateTimeField()),
            ],
            options={
                "indexes": [
                    models.Index(fields=["name", "expires_at"], name="scheduler_lease_expiry_idx")
                ]
            },
        ),
        migrations.CreateModel(
            name="WorkerFailure",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4, editable=False, primary_key=True, serialize=False
                    ),
                ),
                ("task_name", models.CharField(max_length=200)),
                ("queue_name", models.CharField(max_length=100)),
                ("celery_task_id", models.CharField(blank=True, max_length=255)),
                ("attempt_count", models.PositiveIntegerField(default=0)),
                ("max_attempts", models.PositiveIntegerField(default=0)),
                ("failure_code", models.CharField(max_length=100)),
                ("failure_kind", models.CharField(max_length=50)),
                ("safe_message", models.CharField(max_length=1000)),
                ("correlation_id", models.CharField(blank=True, max_length=128)),
                ("trace_id", models.CharField(blank=True, max_length=32)),
                ("span_id", models.CharField(blank=True, max_length=16)),
                ("metadata", models.JSONField(blank=True, default=dict)),
                ("replayed_at", models.DateTimeField(blank=True, null=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "job",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="worker_failures",
                        to="jobs.job",
                    ),
                ),
            ],
            options={
                "indexes": [
                    models.Index(
                        fields=["created_at", "failure_kind"], name="worker_failure_created_idx"
                    ),
                    models.Index(fields=["job", "created_at"], name="worker_failure_job_idx"),
                ]
            },
        ),
    ]
