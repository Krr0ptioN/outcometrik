"""Read-only contracts exposed by the catalog bounded context."""

from dataclasses import dataclass
from typing import Protocol
from uuid import UUID


@dataclass(frozen=True, slots=True)
class ProgramSnapshot:
    id: UUID
    department_id: UUID
    code: str
    status: str
    input_revision: int


@dataclass(frozen=True, slots=True)
class OfferingSnapshot:
    id: UUID
    program_id: UUID
    course_id: UUID
    term_id: UUID
    section: str
    status: str
    input_revision: int


class CatalogSelectors(Protocol):
    """Queries other contexts may request without importing catalog models."""

    def get_program(self, program_id: UUID) -> ProgramSnapshot | None: ...

    def get_offering(self, offering_id: UUID) -> OfferingSnapshot | None: ...
