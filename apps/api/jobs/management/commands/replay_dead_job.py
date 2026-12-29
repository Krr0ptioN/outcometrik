from uuid import UUID

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError

from jobs.services import JobRelay


class Command(BaseCommand):
    help = "Replay one dead-lettered job through the durable PostgreSQL outbox."

    def add_arguments(self, parser):
        parser.add_argument("message_id", type=UUID)
        parser.add_argument(
            "--operator", required=True, help="Staff username authorizing the replay"
        )

    def handle(self, *args, **options):
        operator = get_user_model().objects.filter(username=options["operator"]).first()
        if operator is None or not operator.is_staff:
            raise CommandError("A staff operator is required to replay a dead-lettered job.")
        try:
            message = JobRelay().replay_dead_message(
                message_id=options["message_id"], operator=operator
            )
        except Exception as exc:
            if isinstance(exc, (ValueError, PermissionError)):
                raise CommandError(str(exc)) from None
            raise
        self.stdout.write(self.style.SUCCESS(f"Replayed outbox message {message.pk}"))
