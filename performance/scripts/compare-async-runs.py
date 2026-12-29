#!/usr/bin/env python3
"""Compare valid alternating async runs without turning noise into a win."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from async_resilience.gates import HARD_ZERO_FIELDS, REQUIRED_WORKFLOWS
from async_resilience.statistics import compare


def _paths(path: Path) -> tuple[Path, Path, Path]:
    directory = path if path.is_dir() else path.parent
    evidence = path / "evidence.json" if path.is_dir() else path
    return evidence, directory / "gates.json", directory / "manifest.json"


def _read_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def _load_run(path: Path, label: str) -> dict[str, Any]:
    evidence_path, gates_path, manifest_path = _paths(path)
    missing = [str(item) for item in (evidence_path, gates_path, manifest_path) if not item.is_file()]
    if missing:
        return {"path": str(path), "revision": label, "valid": False, "reason": f"missing run artifact(s): {', '.join(missing)}"}
    evidence = _read_json(evidence_path)
    gates = _read_json(gates_path)
    manifest = _read_json(manifest_path)
    gate_rows = {row.get("name"): row for row in gates.get("gates", [])}
    invalid_reasons: list[str] = []
    if gates.get("verdict") != "PASS":
        invalid_reasons.append(f"overall gate verdict is {gates.get('verdict', 'missing')}")
    if evidence.get("collection_error") or evidence.get("collector_failures"):
        invalid_reasons.append("collector failure is present")
    if evidence.get("pressure_reached") is not True:
        invalid_reasons.append("measurable queue pressure is missing")
    for name in ("collector_availability", "k6_exit_code", "workflow_coverage"):
        if gate_rows.get(name, {}).get("verdict") != "PASS":
            invalid_reasons.append(f"{name} gate is not PASS")
    for name in ("required_consumers_recovered", "health_stable_after_recovery", "reconciliation_executed"):
        if gate_rows.get(name, {}).get("verdict") != "PASS":
            invalid_reasons.append(f"{name} recovery gate is not PASS")
    for name in HARD_ZERO_FIELDS:
        if gate_rows.get(name, {}).get("verdict") != "PASS":
            invalid_reasons.append(f"{name} correctness gate is not PASS")
    coverage = evidence.get("workflow_coverage")
    if not isinstance(coverage, dict) or any(
        not isinstance(coverage.get(name), dict)
        or coverage[name].get("count", 0) < 1
        or coverage[name].get("succeeded") != coverage[name].get("count")
        or coverage[name].get("terminal") != coverage[name].get("count")
        for name in REQUIRED_WORKFLOWS
    ):
        invalid_reasons.append("required workflow coverage is incomplete")
    throughput = evidence.get("throughput_jobs_per_second")
    if not isinstance(throughput, (int, float)) or throughput <= 0:
        invalid_reasons.append("authoritative wall-clock throughput is unavailable")
    return {
        "path": str(path),
        "revision": manifest.get("revision", label),
        "sequence": manifest.get("sequence"),
        "repetition": manifest.get("repetition"),
        "valid": not invalid_reasons,
        "reason": "; ".join(invalid_reasons),
        "throughput": float(throughput) if isinstance(throughput, (int, float)) else None,
    }


def _validate_alternation(runs: list[dict[str, Any]], minimum: int) -> str | None:
    if len(runs) < minimum * 2:
        return f"at least {minimum} baseline and {minimum} treatment runs are required"
    if any(not run["valid"] for run in runs):
        return "all runs must be valid, pressured, recovered, and correct before comparison"
    if any(not isinstance(run.get("sequence"), int) for run in runs):
        return "manifest sequence numbers are required to validate alternation"
    ordered = sorted(runs, key=lambda run: run["sequence"])
    sequences = [run["sequence"] for run in ordered]
    if sequences != list(range(1, len(ordered) + 1)):
        return "manifest sequence numbers must be contiguous and start at 1"
    revisions = [run["revision"] for run in ordered]
    if any(revision not in {"baseline", "treatment"} for revision in revisions):
        return "each manifest revision must be exactly baseline or treatment"
    if any(revisions[index] == revisions[index - 1] for index in range(1, len(revisions))):
        return "baseline and treatment revisions must alternate"
    if sum(revision == "baseline" for revision in revisions) < minimum or sum(revision == "treatment" for revision in revisions) < minimum:
        return f"alternating sequence must contain at least {minimum} runs for each revision"
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, nargs="+", required=True)
    parser.add_argument("--treatment", type=Path, nargs="+", required=True)
    parser.add_argument("--minimum-repetitions", type=int, default=5)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    runs = [_load_run(path, "baseline") for path in args.baseline]
    runs.extend(_load_run(path, "treatment") for path in args.treatment)
    alternation_error = _validate_alternation(runs, args.minimum_repetitions)
    if alternation_error:
        result: dict[str, Any] = {"verdict": "INVALID", "reason": alternation_error, "runs": runs, "alternation_required": True}
    else:
        baseline = [run["throughput"] for run in runs if run["revision"] == "baseline"]
        treatment = [run["throughput"] for run in runs if run["revision"] == "treatment"]
        result = compare(baseline, treatment, higher_is_better=True)
        result.update({"runs": runs, "alternation_required": True, "minimum_repetitions": args.minimum_repetitions})
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"verdict": result["verdict"], "runs": len(runs)}))
    return 0 if result["verdict"] in {"TREATMENT_FASTER", "TREATMENT_SLOWER", "NO_CLAIM"} else 1


if __name__ == "__main__":
    raise SystemExit(main())
