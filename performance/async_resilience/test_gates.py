from __future__ import annotations

from .gates import GatePolicy, REQUIRED_WORKFLOWS, Verdict, evaluate_gates
from .reconciliation import reconcile_run
from .report import aggregate_verdict
from .statistics import compare, summarize


def _valid_evidence() -> dict:
    return {
        field: 0
        for field in (
            "lost_accepted_jobs",
            "duplicate_business_effects",
            "duplicate_artifacts",
            "missing_audit_records",
            "orphaned_outbox_messages",
            "permanently_stuck_jobs",
            "incorrect_results",
            "inconsistent_publications",
            "unauthorized_artifact_access",
            "invalid_state_transitions",
            "unexpected_http_5xx",
        )
    } | {
        "sample_count": 20,
        "accepted_jobs": 4,
        "peak_queue_depth": 2,
        "pressure_reached": True,
        "correlation_evidence_available": True,
        "reconciliation_executed": True,
        "required_consumers_recovered": True,
        "health_stable_after_recovery": True,
        "trace_coverage": 1.0,
        "recovery_time_seconds": 10,
        "k6_exit_code": 0,
        "workflow_coverage": {
            name: {"count": 1, "succeeded": 1, "terminal": 1, "job_ids": [name]}
            for name in REQUIRED_WORKFLOWS
        },
    }


def test_hard_correctness_violation_fails_even_when_latency_is_good():
    evidence = _valid_evidence() | {"duplicate_artifacts": 1}
    gates = evaluate_gates(evidence)
    assert aggregate_verdict(gates) is Verdict.FAIL
    assert (
        next(g for g in gates if g.name == "duplicate_artifacts").verdict
        is Verdict.FAIL
    )


def test_missing_pressure_invalidates_run_instead_of_passing():
    evidence = _valid_evidence() | {"pressure_reached": False}
    gates = evaluate_gates(evidence)
    assert aggregate_verdict(gates) is Verdict.INVALID


def test_small_sample_is_insufficient_data():
    gates = evaluate_gates(
        _valid_evidence() | {"sample_count": 3}, GatePolicy(minimum_samples=20)
    )
    assert aggregate_verdict(gates) is Verdict.INSUFFICIENT_DATA


def test_reconciliation_reports_missing_lifecycle_evidence():
    result = reconcile_run(
        accepted=[{"job_id": "a"}, {"job_id": "b"}],
        jobs=[{"job_id": "a", "status": "succeeded"}],
        outbox=[{"job_id": "a"}],
        executions=[{"job_id": "a"}],
    )
    assert result["lost_accepted_jobs"] == 1
    assert result["missing_outbox"] == ["b"]
    assert result["missing_execution_evidence"] == ["b"]


def test_reconciliation_counts_duplicate_execution_as_business_risk():
    result = reconcile_run(
        accepted=[{"job_id": "a", "artifact_count": 1}],
        jobs=[{"job_id": "a", "status": "succeeded"}],
        outbox=[{"job_id": "a"}],
        executions=[{"job_id": "a"}, {"job_id": "a"}],
    )
    assert result["duplicate_business_effects"] == 1


def test_missing_collector_is_invalid_not_zero():
    evidence = _valid_evidence() | {"collection_error": "postgres unavailable"}
    gates = evaluate_gates(evidence)
    assert next(g for g in gates if g.name == "collector_availability").verdict is Verdict.INVALID


def test_missing_correctness_metric_is_invalid_not_zero():
    evidence = _valid_evidence() | {"incorrect_results": None}
    assert next(g for g in evaluate_gates(evidence) if g.name == "incorrect_results").verdict is Verdict.INVALID


def test_nonzero_k6_exit_is_invalid():
    evidence = _valid_evidence() | {"k6_exit_code": 1}
    assert next(g for g in evaluate_gates(evidence) if g.name == "k6_exit_code").verdict is Verdict.INVALID


def test_incomplete_workflow_coverage_fails():
    coverage = _valid_evidence()["workflow_coverage"] | {
        "scoring.tasks.publish": {"count": 1, "succeeded": 0, "terminal": 1, "job_ids": ["publish"]}
    }
    evidence = _valid_evidence() | {"workflow_coverage": coverage}
    assert next(g for g in evaluate_gates(evidence) if g.name == "workflow_coverage").verdict is Verdict.FAIL


def test_summary_contains_required_percentiles_and_range():
    result = summarize([10, 20, 30, 40, 50])
    assert result["median"] == 30
    assert result["range"] == 40
    assert result["p50"] == 30
    assert result["p95"] is not None
    assert result["p99"] is not None


def test_comparison_does_not_claim_a_win_inside_noise():
    result = compare([100, 101, 99, 100, 100], [99, 100, 100, 101, 100])
    assert result["verdict"] == "NO_CLAIM"
