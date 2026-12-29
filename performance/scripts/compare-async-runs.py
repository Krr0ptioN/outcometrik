#!/usr/bin/env python3
"""Compare compact async evidence directories without turning noise into a win."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from async_resilience.statistics import compare


def _load(path: Path) -> dict[str, Any]:
    candidate = path / "evidence.json" if path.is_dir() else path
    return json.loads(candidate.read_text(encoding="utf-8"))


def _runtime_samples(paths: list[Path]) -> list[float]:
    values: list[float] = []
    for path in paths:
        evidence = _load(path)
        for workflow in evidence.get("workflows", {}).values():
            for job in workflow.get("jobs", []):
                runtime = job.get("runtime_ms")
                if isinstance(runtime, (int, float)):
                    values.append(float(runtime))
    return values


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, nargs="+", required=True)
    parser.add_argument("--treatment", type=Path, nargs="+", required=True)
    parser.add_argument("--minimum-repetitions", type=int, default=5)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    baseline = _runtime_samples(args.baseline)
    treatment = _runtime_samples(args.treatment)
    result = compare(baseline, treatment)
    result["repetitions"] = {"baseline": len(args.baseline), "treatment": len(args.treatment)}
    if min(len(args.baseline), len(args.treatment)) < args.minimum_repetitions:
        result["verdict"] = "INVALID"
        result["limitation"] = f"at least {args.minimum_repetitions} alternating repetitions are required"
    result["alternation_required"] = True
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"verdict": result["verdict"], "baseline_samples": len(baseline), "treatment_samples": len(treatment)}))
    return 0 if result["verdict"] in {"TREATMENT_FASTER", "TREATMENT_SLOWER", "NO_CLAIM"} else 1


if __name__ == "__main__":
    raise SystemExit(main())
