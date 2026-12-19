# Academic Django bounded contexts

The academic API is being split into Django libraries under `libs/modules/`. The first
migration slice establishes the package boundaries and dependency direction while the
existing `academic` app remains the compatibility and composition boundary.

## Ownership and dependencies

| Context | Intended ownership | Allowed module dependencies |
| --- | --- | --- |
| `catalog` | Institution, department, program, term, course, program-course, offering, program membership, instructor assignment, workspace/catalog operations | `access` |
| `curriculum` | Syllabus, learning outcome, syllabus assessment, program outcomes, contributions, mappings, curriculum policy decisions | `catalog` public API |
| `gradebook` | Enrollment, status events, assessments, batches, grades, histories, grade imports | `catalog` public API |
| `scoring` | Calculation runs, outcome scores, publication, staleness, cohort analytics | Public APIs from `catalog`, `curriculum`, and `gradebook` |

`curriculum` and `gradebook` have no dependency on each other. `scoring` composes reads
from each provider. HTTP routes, permissions, and wire serializers remain composed by
`apps/api/academic` while migrations are in progress.

The context packages exchange immutable snapshots and selector protocols rather than
importing another context's Django models. The API app will host transitional ORM adapters
until model state is handed off. GoF patterns are not required here: Python protocols
provide the small consumer-owned interfaces without adding runtime indirection.

## Database and compatibility invariants

- Django uses only the `default` database; these contexts do not configure databases.
- Preserve every existing `academic_*` table name and model behavior.
- Model-state transfers must use `SeparateDatabaseAndState`; do not copy data or rename
  tables.
- Keep `/api/v1/` paths, permissions, serializer fields, and frontend SDK contracts stable.
- Keep compatibility imports at the API boundary only, and migrate consumers toward the
  context public APIs before removing the old paths.

## Migration status

This slice adds Nx/Python package scaffolding and public cross-context read contracts.
It does not yet move Django models, services, serializers, controllers, or tests. Each
context's model transfer and corresponding state-only migrations remain subsequent work.
