from dataclasses import FrozenInstanceError
from uuid import uuid4

import pytest
from catalog import OfferingSnapshot, ProgramSnapshot
from curriculum import LearningOutcomeSnapshot
from gradebook import EligibleEnrollmentSnapshot
from scoring import ScoringSelectors


def test_context_contracts_are_importable_from_public_packages() -> None:
    assert ScoringSelectors.__module__ == "scoring.inputs"


def test_context_snapshots_are_immutable_values() -> None:
    offering = OfferingSnapshot(
        id=uuid4(),
        program_id=uuid4(),
        course_id=uuid4(),
        term_id=uuid4(),
        section="A",
        status="active",
        input_revision=0,
    )
    program = ProgramSnapshot(
        id=uuid4(), department_id=uuid4(), code="CSE", status="active", input_revision=0
    )
    outcome = LearningOutcomeSnapshot(id=uuid4(), code="LO1", title="Design", sequence=1)
    enrollment = EligibleEnrollmentSnapshot(
        id=uuid4(), student_id=uuid4(), status="enrolled", attempt_number=1
    )

    with pytest.raises(FrozenInstanceError):
        offering.status = "archived"

    assert (program.code, outcome.code, enrollment.status) == ("CSE", "LO1", "enrolled")
