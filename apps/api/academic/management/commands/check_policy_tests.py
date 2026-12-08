"""Fail if a current approved policy decision links a test that does not exist.

Run in CI or locally, where the test files are present. Do not run it in a
production image that ships without tests.
"""

import ast
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from academic.models import PolicyDecision

# <repo>/apps/api and <repo>; node ids may be relative to either.
_API_ROOT = Path(__file__).resolve().parents[3]
_ROOTS = (_API_ROOT, _API_ROOT.parents[1])


def _function_exists(path: Path, name: str) -> bool:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    return any(
        isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef) and node.name == name
        for node in ast.walk(tree)
    )


class Command(BaseCommand):
    help = "Verify that every approved policy decision links existing tests."

    def handle(self, *args, **options):
        latest: dict[tuple, PolicyDecision] = {}
        for decision in PolicyDecision.objects.order_by("program_id", "question_key", "-revision"):
            latest.setdefault((decision.program_id, decision.question_key), decision)

        checked = 0
        missing = []
        for decision in latest.values():
            if decision.status != PolicyDecision.Status.APPROVED:
                continue
            for node_id in decision.linked_tests:
                checked += 1
                file_part, _, name = node_id.partition("::")
                name = name.split("[", 1)[0]
                path = next((r / file_part for r in _ROOTS if (r / file_part).is_file()), None)
                if path is None or not _function_exists(path, name):
                    missing.append(f"{decision.program_id} {decision.question_key}: {node_id}")

        if missing:
            raise CommandError("Approved decisions link missing tests:\n" + "\n".join(missing))
        self.stdout.write(f"OK: {checked} linked test(s) resolved.")
