from __future__ import annotations

import importlib.util
from pathlib import Path


def _module():
    path = Path(__file__).parents[1] / "scripts" / "compare-async-runs.py"
    spec = importlib.util.spec_from_file_location("compare_async_runs", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_comparison_rejects_non_alternating_sequence():
    compare = _module()
    runs = [
        {"valid": True, "sequence": 1, "revision": "baseline"},
        {"valid": True, "sequence": 2, "revision": "baseline"},
        {"valid": True, "sequence": 3, "revision": "treatment"},
        {"valid": True, "sequence": 4, "revision": "treatment"},
    ]
    assert compare._validate_alternation(runs, 2) == "baseline and treatment revisions must alternate"


def test_comparison_requires_pressure_and_valid_gates(tmp_path):
    compare = _module()
    run = tmp_path / "run"
    run.mkdir()
    (run / "evidence.json").write_text(
        '{"pressure_reached": false, "throughput_jobs_per_second": 10}', encoding="utf-8"
    )
    (run / "manifest.json").write_text(
        '{"revision": "baseline", "sequence": 1}', encoding="utf-8"
    )
    (run / "gates.json").write_text('{"verdict": "PASS", "gates": []}', encoding="utf-8")
    result = compare._load_run(run, "baseline")
    assert result["valid"] is False
    assert "pressure" in result["reason"]
