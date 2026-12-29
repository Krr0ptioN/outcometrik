"""Small, dependency-free summaries for comparable async benchmark runs."""

from __future__ import annotations

from math import sqrt
from statistics import median
from typing import Iterable


def percentile(values: Iterable[float], percentile_value: float) -> float | None:
    ordered = sorted(float(value) for value in values)
    if not ordered:
        return None
    if len(ordered) == 1:
        return ordered[0]
    rank = (len(ordered) - 1) * percentile_value / 100
    lower = int(rank)
    upper = min(lower + 1, len(ordered) - 1)
    return ordered[lower] + (ordered[upper] - ordered[lower]) * (rank - lower)


def summarize(values: Iterable[float]) -> dict[str, float | int | None]:
    ordered = sorted(float(value) for value in values)
    if not ordered:
        return {"n": 0, "median": None, "range": None, "p50": None, "p95": None, "p99": None}
    return {
        "n": len(ordered),
        "median": median(ordered),
        "range": ordered[-1] - ordered[0],
        "p50": percentile(ordered, 50),
        "p95": percentile(ordered, 95),
        "p99": percentile(ordered, 99),
    }


def compare(
    baseline: Iterable[float],
    treatment: Iterable[float],
    higher_is_better: bool = False,
) -> dict[str, object]:
    """Compare samples and suppress a performance claim when noise dominates.

    A positive claim is only returned when both sides have five observations and
    the median delta exceeds 5% and one pooled standard error. Otherwise the
    result is explicitly ``NO_CLAIM`` rather than implying a win from noise.
    """

    before = [float(value) for value in baseline]
    after = [float(value) for value in treatment]
    before_summary = summarize(before)
    after_summary = summarize(after)
    if not before or not after:
        return {"verdict": "UNAVAILABLE", "baseline": before_summary, "treatment": after_summary}
    before_mean = sum(before) / len(before)
    after_mean = sum(after) / len(after)
    before_var = sum((value - before_mean) ** 2 for value in before) / max(len(before) - 1, 1)
    after_var = sum((value - after_mean) ** 2 for value in after) / max(len(after) - 1, 1)
    standard_error = sqrt(before_var / len(before) + after_var / len(after))
    median_delta = float(after_summary["median"]) - float(before_summary["median"])
    relative_delta = median_delta / float(before_summary["median"]) if before_summary["median"] else None
    comparable = len(before) >= 5 and len(after) >= 5
    meaningful = comparable and relative_delta is not None and abs(relative_delta) > 0.05 and abs(median_delta) > standard_error
    improved = median_delta > 0 if higher_is_better else median_delta < 0
    return {
        "verdict": "TREATMENT_FASTER" if meaningful and improved else "TREATMENT_SLOWER" if meaningful else "NO_CLAIM",
        "baseline": before_summary,
        "treatment": after_summary,
        "median_delta": median_delta,
        "relative_delta": relative_delta,
        "noise_standard_error": standard_error,
        "comparable": comparable,
    }
