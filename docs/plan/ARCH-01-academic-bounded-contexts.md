# ARCH-01 — Academic bounded-context migration plan

## Goal and invariants

Move the academic Django domain into reusable Nx libraries beneath `libs/modules/` while
keeping one Django process and one default PostgreSQL database. Every existing `/api/v1/`
route, permission, serializer and frontend contract remains stable. Existing `academic_*`
tables remain the physical schema; model ownership moves with state-only migration
operations (`SeparateDatabaseAndState`) and does not create data-copy migrations.

## Context ownership

| Module | Owns | Depends on |
| --- | --- | --- |
| `catalog` | Institution, department, program, term, course, program-course, offering, program membership, instructor assignment, workspace/catalog operations | `access` contracts only |
| `curriculum` | Syllabus, learning outcome, syllabus assessment, program outcome sets/outcomes, course-PO contributions, assessment-LO and LO-PO mappings, curriculum policy decisions | `catalog` public selectors |
| `gradebook` | Enrollment, enrollment status event, gradebook assessment, grade batch, grade, grade history, grade import record | `catalog` public selectors |
| `scoring` | Calculation runs, outcome scores, publications, scoring staleness and cohort analytics | Public `catalog`, `curriculum`, and `gradebook` interfaces |

Dependency direction is `catalog -> curriculum/gradebook -> scoring` (arrows point from
consumer to provider). `curriculum` and `gradebook` may both depend on `catalog`; neither
may import the other. `scoring` is the composition boundary for calculations spanning the
other contexts. Shared auth/identity capabilities remain owned by `access`. There is no
shared `academic` domain module after the migration; compatibility imports at the API
boundary may remain temporarily and must delegate to public module exports.

## Migration sequence

1. Add the context contracts and Nx/Python package scaffolding, then establish public
   selector/service interfaces for existing cross-context reads.
2. Move catalog models and services. Preserve their physical table names explicitly and
   transfer Django migration state with `SeparateDatabaseAndState` only.
3. Move curriculum models, services, serializers, controllers and tests. Depend on catalog
   through public interfaces and preserve route registration at the API composition layer.
4. Move gradebook models, services, serializers, controllers and tests with the same
   state-only table handoff.
5. Move scoring models/services and cohort analytics after its provider interfaces are
   stable. Keep reports and route composition at the existing application boundary.
6. Remove compatibility shims only after import searches, migration checks and API E2E
   prove that no consumer still uses them.

Each move must preserve model fields, constraints, indexes, ordering, `db_table`, and
`related_name` behavior. For every context transfer, the old app migration removes model
state without database operations, and the new app migration adds equivalent state while
retaining the existing table name. Cross-app foreign keys update migration state to the
new app label without issuing physical FK/table changes. The default database alias remains
the only configured database and all operations retain standard transaction semantics.

## Compatibility and validation gates

- Keep URL composition and public wire serializers at the existing API boundary until a
  context has moved completely; route paths and permission behavior must not change.
- Keep old import paths as thin compatibility exports during each migration slice. New
  module code may import only another module's documented public API.
- Add model/table ownership checks and query-backed compatibility tests before each
  migration handoff. Run the owning module tests and API contract tests after each slice.
- Before completion, run the full backend unit/integration suite, lint/format checks,
  `makemigrations --check`, and API E2E suite. Verify all Django connections use only
  `default` and that no migration proposes table create/drop/rename operations for moved
  tables.

## Current rollout state

This issue is a cross-context migration, not a single mechanical file move. The API still
registers `academic` as the HTTP composition app and retains serializers, controllers,
migrations, and most domain services and tests there. Catalog structure and program services
and their visibility rules now live in `libs/modules/catalog`, and their API controllers consume
the module's services. Curriculum, gradebook, and scoring service layers, remaining catalog
services, serializers, context controllers, and context test moves still need their handoffs.
The existing `libs/modules/access` and `libs/modules/calc` libraries establish package and Nx
conventions. Implementation must complete the numbered context handoffs before this issue can be
considered done.

## Remaining execution plan (2026-12-20)

The live tree confirms that only catalog structure/program services and catalog visibility
queries have moved. The remaining implementation is grouped by ownership, with compatibility
imports kept until call sites and tests move:

1. **Catalog:** move offering, instructor assignment, workspace, and revision services;
   export catalog selectors/services and update registrations and catalog-focused tests.
2. **Curriculum:** move outcomes, syllabi, assessments, policy decisions, and their
   validators. Keep catalog interactions on catalog's public API.
3. **Gradebook:** move enrollment, grades, grade validation, grade import, and roster import;
   depend on catalog contracts and access only.
4. **Scoring:** move calculation, publication, cohort analytics, and student profile logic;
   use public contracts from provider contexts.
5. **HTTP and tests:** move context-owned serializers/controllers and tests where doing so
   preserves API composition and routes; leave cross-context workflow composition in
   `apps/api/academic`. Remove shims only after import searches and tests.
6. **Closeout:** run backend and architecture checks, Docker and lockfile validation, review
   the full diff, commit the safe completed scope, and open a PR only if the issue is complete
   and GitHub status is verifiable.

At each context boundary, verify import direction, unchanged route/permission/wire contracts,
stable `academic_*` table mappings, and state-only migration operations before proceeding.
