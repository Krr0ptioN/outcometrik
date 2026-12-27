"""Deterministic PostgreSQL index, HOT-update safety, and query-plan guards (PERF-09)."""

from __future__ import annotations

import json
import uuid

import pytest
from access.models import RoleAssignment
from django.db import connection, transaction

from academic.models import Grade, OutcomeScore

pytestmark = [
    pytest.mark.django_db,
    pytest.mark.skipif(
        connection.vendor != "postgresql",
        reason="PostgreSQL index/plan guards require PostgreSQL.",
    ),
]


def _pg_indexes_for_tables(tables: tuple[str, ...]) -> dict[str, dict[str, str]]:
    with connection.cursor() as cur:
        cur.execute(
            """
            SELECT tablename, indexname, indexdef
            FROM pg_indexes
            WHERE schemaname = 'public' AND tablename = ANY(%s)
            """,
            [list(tables)],
        )
        rows = cur.fetchall()
    result: dict[str, dict[str, str]] = {t: {} for t in tables}
    for table, name, definition in rows:
        result.setdefault(table, {})[name] = definition
    return result


def _collect_plan_nodes(node: dict, out: list[dict]) -> None:
    out.append(node)
    for child in node.get("Plans", ()):
        _collect_plan_nodes(child, out)


def _explain_with_seqscan_off(qs) -> list[dict]:
    with transaction.atomic(), connection.cursor() as cur:
        cur.execute("SET LOCAL enable_seqscan = off")
        cur.execute("SET LOCAL enable_bitmapscan = off")
        raw = qs.explain(format="json")
    payload = json.loads(raw)
    nodes: list[dict] = []
    _collect_plan_nodes(payload[0]["Plan"], nodes)
    return nodes


def test_perf09_kept_indexes_exist_and_redundant_indexes_removed():
    """Verify kept PERF-09 indexes exist and redundant/duplicate indexes stay removed."""
    tables = (
        "academic_grade",
        "academic_outcomescore",
        "academic_publication",
        "access_roleassignment",
    )
    by_table = _pg_indexes_for_tables(tables)

    # Kept indexes present with exact expected definitions
    assert "grade_offering_created_id_idx" in by_table["academic_grade"]
    assert (
        "(offering_id, created_at, id)"
        in by_table["academic_grade"]["grade_offering_created_id_idx"]
    )
    assert "outcome_score_run_stu_ord_idx" in by_table["academic_outcomescore"]
    assert (
        "(run_id, student_id, level, outcome_code, id)"
        in by_table["academic_outcomescore"]["outcome_score_run_stu_ord_idx"]
    )
    assert "oscore_run_lvl_code_cov_idx" in by_table["academic_outcomescore"]
    assert "INCLUDE" in by_table["academic_outcomescore"]["oscore_run_lvl_code_cov_idx"].upper()
    assert "unique_active_role" in by_table["access_roleassignment"]

    # Redundant / duplicate indexes removed
    assert "grade_enrollment_idx" not in by_table["academic_grade"]
    single_col_enr_indexes = [
        name
        for name, definition in by_table["academic_grade"].items()
        if definition.rstrip().endswith("(enrollment_id)")
    ]
    assert single_col_enr_indexes == [], (
        f"Unexpected redundant single-column enrollment_id index: {single_col_enr_indexes}"
    )
    assert "outcome_score_run_code_idx" not in by_table["academic_outcomescore"]
    assert "outcome_score_run_lvl_code_idx" not in by_table["academic_outcomescore"]
    assert "pub_run_idx" not in by_table["academic_publication"]
    assert "access_role_user_id_eefb12_idx" not in by_table["access_roleassignment"]


def test_academic_grade_indexes_preserve_hot_updates():
    """Guard against indexing frequently mutated Grade columns (destroys PostgreSQL HOT)."""
    mutated_columns = ("state", "points_earned", "version", "updated_at")
    by_table = _pg_indexes_for_tables(("academic_grade",))
    for name, definition in by_table["academic_grade"].items():
        cols_part = definition.split("(", 1)[1] if "(" in definition else definition
        for col in mutated_columns:
            assert col not in cols_part, (
                f"Index {name} on academic_grade references mutated column '{col}', "
                f"which breaks PostgreSQL HOT updates: {definition}"
            )


def test_perf09_planner_index_usability_guards():
    """Verify PostgreSQL can plan Index / Index-Only Scans using each kept PERF-09 index."""
    dummy_uuid = uuid.uuid4()

    # 1. OutcomeScore student drill-down -> Index Only Scan with no Sort node
    qs_drilldown = (
        OutcomeScore.objects.filter(run_id=dummy_uuid, student_id=1)
        .order_by("level", "student_id", "outcome_code", "id")
        .values_list("level", "student_id", "outcome_code", "id")
    )
    nodes = _explain_with_seqscan_off(qs_drilldown)
    assert any(
        n.get("Node Type") == "Index Only Scan"
        and n.get("Index Name") in {"outcome_score_run_stu_ord_idx", "oscore_run_lvl_code_cov_idx"}
        for n in nodes
    ), nodes
    assert not any(n.get("Node Type") == "Sort" for n in nodes), nodes

    # 2. OutcomeScore cohort aggregation -> Index Only Scan on oscore_run_lvl_code_cov_idx
    qs_cohort = (
        OutcomeScore.objects.filter(run_id=dummy_uuid, level=OutcomeScore.Level.CUMULATIVE_PO)
        .order_by("outcome_code", "id")
        .values_list("outcome_code", "status", "value", "student_id", "program_outcome_id")
    )
    nodes = _explain_with_seqscan_off(qs_cohort)
    assert any(
        n.get("Node Type") == "Index Only Scan"
        and n.get("Index Name") == "oscore_run_lvl_code_cov_idx"
        for n in nodes
    ), nodes

    # 3. Grade offering ordered list -> Index Only Scan on grade_offering_created_id_idx (no Sort)
    qs_grades = (
        Grade.objects.filter(offering_id=dummy_uuid)
        .order_by("created_at", "id")
        .values_list("offering_id", "created_at", "id")[:50]
    )
    nodes = _explain_with_seqscan_off(qs_grades)
    assert any(
        n.get("Node Type") in {"Index Scan", "Index Only Scan"}
        and n.get("Index Name") == "grade_offering_created_id_idx"
        for n in nodes
    ), nodes
    assert not any(n.get("Node Type") == "Sort" for n in nodes), nodes

    # 4. RoleAssignment active lookup -> Index Only Scan on unique_active_role
    qs_roles = RoleAssignment.objects.filter(
        user_id=1, scope_id=dummy_uuid, role_id="student", revoked_at__isnull=True
    ).values_list("scope_id", flat=True)
    nodes = _explain_with_seqscan_off(qs_roles)
    assert any(
        n.get("Node Type") == "Index Only Scan" and n.get("Index Name") == "unique_active_role"
        for n in nodes
    ), nodes
