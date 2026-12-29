#!/usr/bin/env python3
"""Comprehensive Outcometrik benchmark, scalability, and resilience orchestrator.

Drives cross-host k6 load from the configured worker host,
streams metrics to the configured Prometheus remote-write endpoint,
executes 1-vs-2 replica scalability A/B trials and live chaos drills (R1-R4),
and archives all raw JSON telemetry bundles under docs/reports/data/outcometrik/.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import shlex
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
KUBECONFIG = Path(os.environ["KUBECONFIG"])
K8S_SERVER = os.environ["K8S_SERVER"]
PROM_URL = os.environ["PROM_URL"]
LOKI_URL = os.environ["LOKI_URL"]
BASE_URL = os.environ["OUTCOMETRIK_BASE_URL"]
DEMO_PASSWORD = os.environ["DEMO_PASSWORD"]
STAFF_USERNAME = os.environ["STAFF_USERNAME"]
STUDENT_USERNAME = os.environ["STUDENT_USERNAME"]
PVE2_HOST = os.environ["PVE2_HOST"]
WORKER_LXC_ID = os.environ["WORKER_LXC_ID"]
DATA_LXC_ID = os.environ["DATA_LXC_ID"]


def run(cmd: list[str], *, check: bool = True, capture: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, check=check, text=True, capture_output=capture)


def kctl(*args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    return run(
        ["kubectl", f"--kubeconfig={KUBECONFIG}", f"--server={K8S_SERVER}", *args],
        check=check,
    )


def lxc_exec(lxc_id: str, script: str, *, check: bool = True) -> subprocess.CompletedProcess[str]:
    inner = f"export PATH=/run/current-system/sw/bin:$PATH; {script}"
    return run(
        [
            "ssh",
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=15",
            PVE2_HOST,
            f"pct exec {lxc_id} -- /run/current-system/sw/bin/bash -lc {shlex.quote(inner)}",
        ],
        check=check,
    )


def prom_query(expr: str) -> Any:
    url = f"{PROM_URL}/api/v1/query?query={urllib.parse.quote(expr)}"
    try:
        with urllib.request.urlopen(url, timeout=10) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        return {"error": str(exc)}


def prom_range(expr: str, start: float, end: float, step: int = 5) -> Any:
    qs = urllib.parse.urlencode({"query": expr, "start": f"{start:.0f}", "end": f"{end:.0f}", "step": f"{step}s"})
    url = f"{PROM_URL}/api/v1/query_range?{qs}"
    try:
        with urllib.request.urlopen(url, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        return {"error": str(exc)}


def loki_count(query: str, start_ns: int, end_ns: int) -> int:
    qs = urllib.parse.urlencode({"query": query, "start": str(start_ns), "end": str(end_ns), "limit": "5000"})
    url = f"{LOKI_URL}/loki/api/v1/query_range?{qs}"
    try:
        with urllib.request.urlopen(url, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return sum(len(s.get("values", [])) for s in data.get("data", {}).get("result", []))
    except Exception:
        return -1


def capture_pg17_snapshot() -> dict[str, Any]:
    sql = """
    SELECT json_build_object(
      'database', (
        SELECT row_to_json(d) FROM (
          SELECT datname, numbackends, xact_commit, xact_rollback,
                 blks_read, blks_hit,
                 CASE WHEN blks_hit + blks_read > 0
                      THEN round(100.0 * blks_hit / (blks_hit + blks_read), 4)
                      ELSE 100.0 END AS cache_hit_pct,
                 tup_returned, tup_fetched, tup_inserted, tup_updated, tup_deleted,
                 deadlocks, temp_files, temp_bytes
          FROM pg_stat_database WHERE datname = 'outcometrik'
        ) d
      ),
      'top_tables', (
        SELECT json_agg(t) FROM (
          SELECT relname, seq_scan, idx_scan, n_live_tup, n_dead_tup,
                 pg_total_relation_size(relid) AS total_bytes
          FROM pg_stat_user_tables
          ORDER BY (seq_scan + idx_scan) DESC
          LIMIT 15
        ) t
      ),
      'outbox', (
        SELECT json_build_object(
          'total', (SELECT count(*) FROM jobs_outboxmessage),
          'pending', (SELECT count(*) FROM jobs_outboxmessage WHERE status = 'pending'),
          'dead', (SELECT count(*) FROM jobs_outboxmessage WHERE status = 'dead')
        )
      ),
      'db_size_bytes', pg_database_size('outcometrik')
    );
    """
    res = lxc_exec(
        DATA_LXC_ID,
        f"su - postgres -s /run/current-system/sw/bin/sh -c \"psql -d outcometrik -tAc {shlex.quote(sql)}\"",
        check=False,
    )
    try:
        return json.loads(res.stdout.strip())
    except Exception:
        return {"raw": res.stdout.strip(), "stderr": res.stderr.strip()}


def upload_k6_script() -> None:
    script_path = REPO_ROOT / "tools/outcometrik/bench/k6-outcometrik.js"
    content = script_path.read_text(encoding="utf-8")
    proc = subprocess.run(
        [
            "ssh",
            "-o",
            "BatchMode=yes",
            PVE2_HOST,
            f"pct exec {WORKER_LXC_ID} -- /run/current-system/sw/bin/bash -lc 'mkdir -p /tmp/outcometrik-bench && cat > /tmp/outcometrik-bench/k6-outcometrik.js'",
        ],
        input=content,
        text=True,
        check=True,
    )
    assert proc.returncode == 0


def run_k6(
    name: str,
    scenario: str,
    out_dir: Path,
    *,
    extra_env: dict[str, str] | None = None,
    save_raw_samples: bool = False,
) -> dict[str, Any]:
    t_start = time.time()
    remote_summary = f"/tmp/outcometrik-bench/summary-{name}.json"
    remote_raw = f"/tmp/outcometrik-bench/raw-{name}.json"
    env_vars = {
        "BASE_URL": BASE_URL,
        "DEMO_PASSWORD": DEMO_PASSWORD,
        "SCENARIO": scenario,
        "K6_PROMETHEUS_RW_SERVER_URL": f"{PROM_URL}/api/v1/write",
        "K6_PROMETHEUS_RW_TREND_AS_NATIVE_HISTOGRAM": "false",
        "K6_PROMETHEUS_RW_TREND_STATS": "avg,min,med,p(90),p(95),p(99),max",
    }
    if extra_env:
        env_vars.update(extra_env)

    env_str = " ".join(f"{k}={shlex.quote(v)}" for k, v in env_vars.items())
    out_flags = f"--out experimental-prometheus-rw --summary-export={remote_summary}"
    if save_raw_samples:
        out_flags += f" --out json={remote_raw}"

    cmd = (
        f"rm -f {remote_summary} {remote_raw}; "
        f"{env_str} k6 run {out_flags} --tag run={name} --tag scenario={scenario} "
        f"/tmp/outcometrik-bench/k6-outcometrik.js"
    )
    print(f"==> Running k6 [{name}] (scenario={scenario})...")
    proc = lxc_exec(WORKER_LXC_ID, cmd, check=False)
    t_end = time.time()

    # Fetch summary JSON
    sum_proc = lxc_exec(WORKER_LXC_ID, f"cat {remote_summary}", check=False)
    summary_data: dict[str, Any] = {}
    if sum_proc.returncode == 0 and sum_proc.stdout.strip():
        try:
            summary_data = json.loads(sum_proc.stdout)
        except Exception:
            summary_data = {"parse_error": sum_proc.stdout[:500]}

    # Optionally extract raw http_req_duration samples for statistical tests
    raw_samples: list[float] = []
    if save_raw_samples:
        extract_py = (
            "import json, sys; "
            "vals = []; "
            f"f = open({remote_raw!r});\n"
            "for line in f:\n"
            "  d = json.loads(line)\n"
            "  if d.get('type') == 'Point' and d.get('metric') == 'http_req_duration':\n"
            "    vals.append(round(d['data']['value'], 3))\n"
            "print(json.dumps(vals))"
        )
        raw_proc = lxc_exec(WORKER_LXC_ID, f"python3 -c {shlex.quote(extract_py)}", check=False)
        if raw_proc.returncode == 0 and raw_proc.stdout.strip():
            try:
                raw_samples = json.loads(raw_proc.stdout)
            except Exception:
                raw_samples = []

    # Capture Prometheus CPU/RAM & Loki error count for this window
    prom_window = {
        "pve1_cpu_pct": prom_range(
            '100 - (avg(rate(node_cpu_seconds_total{mode="idle",instance=~".*:9100"}[30s])) * 100)',
            t_start,
            t_end,
        ),
        "pve2_cpu_pct": prom_range(
            '100 - (avg(rate(node_cpu_seconds_total{mode="idle",instance=~".*:9100"}[30s])) * 100)',
            t_start,
            t_end,
        ),
        "data_cpu_pct": prom_range(
            '100 - (avg(rate(node_cpu_seconds_total{mode="idle",instance=~".*:9100"}[30s])) * 100)',
            t_start,
            t_end,
        ),
        "k6_rps_series": prom_range("sum(rate(k6_http_reqs_total[15s]))", t_start, t_end),
        "k6_vus_series": prom_range("max(k6_vus)", t_start, t_end),
        "k6_p95_series": prom_range("max(k6_http_req_duration_p95)", t_start, t_end),
    }
    loki_total = loki_count('{namespace="outcometrik"}', int(t_start * 1e9), int(t_end * 1e9))
    loki_errors = loki_count('{namespace="outcometrik"} |~ "(?i)(error|exception|traceback| 50[0-9] )"', int(t_start * 1e9), int(t_end * 1e9))

    record = {
        "name": name,
        "scenario": scenario,
        "t_start": t_start,
        "t_end": t_end,
        "duration_s": round(t_end - t_start, 2),
        "exit_code": proc.returncode,
        "summary": summary_data,
        "raw_http_req_duration_ms": raw_samples,
        "prometheus": prom_window,
        "loki": {"total_lines": loki_total, "error_lines": loki_errors},
        "stdout_tail": "\n".join(proc.stdout.splitlines()[-25:]),
    }
    (out_dir / f"{name}.json").write_text(json.dumps(record, indent=2), encoding="utf-8")
    http_reqs = summary_data.get("metrics", {}).get("http_reqs", {})
    http_dur = summary_data.get("metrics", {}).get("http_req_duration", {})
    http_fail = summary_data.get("metrics", {}).get("http_req_failed", {})
    print(
        f"    -> {name}: reqs={http_reqs.get('count', 0)}, "
        f"rps={http_reqs.get('rate', 0):.1f}, "
        f"p50={http_dur.get('med', 0):.1f}ms, "
        f"p95={http_dur.get('p(95)', 0):.1f}ms, "
        f"p99={http_dur.get('p(99)', 0):.1f}ms, "
        f"fail={http_fail.get('value', 0)*100:.2f}%"
    )
    return record


def wait_rollout_replicas(expected: int, timeout_s: int = 120) -> float:
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        res = kctl("-n", "outcometrik", "get", "rollout", "outcometrik-api", "-o", "json", check=False)
        if res.returncode == 0:
            data = json.loads(res.stdout)
            status = data.get("status", {})
            if status.get("readyReplicas") == expected and status.get("phase") == "Healthy":
                return round(time.time() - t0, 2)
        time.sleep(2)
    return round(time.time() - t0, 2)


def run_chaos_drill(name: str, out_dir: Path, fault_fn) -> dict[str, Any]:
    fault_meta: dict[str, Any] = {}

    def trigger() -> None:
        time.sleep(10)
        fault_meta["fault_start"] = time.time()
        fault_fn(fault_meta)
        fault_meta["fault_end"] = time.time()

    thread = threading.Thread(target=trigger, daemon=True)
    thread.start()
    rec = run_k6(
        name,
        "chaos",
        out_dir,
        extra_env={"CHAOS_VUS": "10", "CHAOS_DURATION": "50s"},
        save_raw_samples=True,
    )
    thread.join(timeout=60)
    rec["chaos_meta"] = fault_meta
    (out_dir / f"{name}.json").write_text(json.dumps(rec, indent=2), encoding="utf-8")
    return rec


def main() -> int:
    parser = argparse.ArgumentParser(description="Run full Outcometrik benchmark, scalability & chaos suite.")
    parser.add_argument("--soak-duration", default="3m", help="Soak duration (default: 3m)")
    parser.add_argument("--run-id", default=dt.datetime.now(dt.UTC).strftime("%Y%m%dT%H%M%SZ"))
    parser.add_argument("--skip-worker-lifecycle", action="store_true", help="Assume the worker is already up and keep it up")
    args = parser.parse_args()

    out_dir = REPO_ROOT / "docs/reports/data/outcometrik" / args.run_id
    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"=== Outcometrik Comprehensive Benchmark Suite (RUN_ID={args.run_id}) ===")
    print(f"    Output dir: {out_dir}")

    if not args.skip_worker_lifecycle:
        print("==> Spinning up the ephemeral benchmark worker (just bench-up)...")
        run(["just", "bench-up"], capture=False)

    try:
        upload_k6_script()

        # Verify connectivity from the worker to the cluster nodes.
        print("==> Preflight: PG17 snapshot & worker connectivity")
        pg_before = capture_pg17_snapshot()
        (out_dir / "pg17_before.json").write_text(json.dumps(pg_before, indent=2), encoding="utf-8")

        # Phase 1: Progressive Load Ladder
        print("\n=== PHASE 1: Progressive Load Ladder (smoke -> load -> stress -> spike -> soak) ===")
        run_k6("01_smoke", "smoke", out_dir, save_raw_samples=True)
        time.sleep(10)
        run_k6("02_load", "load", out_dir, save_raw_samples=True)
        time.sleep(15)
        run_k6("03_stress", "stress", out_dir, save_raw_samples=False)
        time.sleep(20)
        run_k6("04_spike", "spike", out_dir, save_raw_samples=False)
        time.sleep(15)
        run_k6("05_soak", "soak", out_dir, extra_env={"SOAK_DURATION": args.soak_duration}, save_raw_samples=False)
        time.sleep(15)

        # Phase 2: Statistical Scalability A/B (1 Replica vs 2 Replicas, N=3 trials each)
        print("\n=== PHASE 2: Scalability A/B Study (1 Replica vs 2 Replicas, 3 trials each) ===")
        kctl("-n", "outcometrik", "patch", "rollout", "outcometrik-api", "--type=merge", "-p", '{"spec":{"replicas":1}}')
        wait_rollout_replicas(1)
        time.sleep(10)
        for trial in (1, 2, 3):
            run_k6(
                f"06_scale_1rep_t{trial}",
                "scale_ab",
                out_dir,
                extra_env={"SCALE_VUS": "25", "SCALE_DURATION": "30s"},
                save_raw_samples=True,
            )
            time.sleep(10)

        kctl("-n", "outcometrik", "patch", "rollout", "outcometrik-api", "--type=merge", "-p", '{"spec":{"replicas":2}}')
        wait_rollout_replicas(2)
        time.sleep(10)
        for trial in (1, 2, 3):
            run_k6(
                f"07_scale_2rep_t{trial}",
                "scale_ab",
                out_dir,
                extra_env={"SCALE_VUS": "25", "SCALE_DURATION": "30s"},
                save_raw_samples=True,
            )
            time.sleep(10)

        # Phase 3: Resilience & Fault-Tolerance Chaos Drills (R1 - R4)
        print("\n=== PHASE 3: Resilience & Fault-Tolerance Chaos Drills (R1 - R4) ===")

        # R1: Kill 1 of 2 API pods under active load
        def r1_kill_api_pod(meta: dict[str, Any]) -> None:
            pods = kctl("-n", "outcometrik", "get", "pods", "-l", "app.kubernetes.io/name=outcometrik-api", "-o", "jsonpath={.items[0].metadata.name}").stdout.strip()
            meta["killed_pod"] = pods
            t0 = time.time()
            kctl("-n", "outcometrik", "delete", "pod", pods, "--grace-period=0", "--force", check=False)
            meta["ttr_seconds"] = wait_rollout_replicas(2, timeout_s=90)
            meta["wall_recovery_s"] = round(time.time() - t0, 2)

        run_chaos_drill("08_chaos_r1_api_pod_kill", out_dir, r1_kill_api_pod)
        time.sleep(15)

        # R2: Valkey cache outage (FailOpenValkeyCache verification)
        def r2_valkey_cache_outage(meta: dict[str, Any]) -> None:
            t0 = time.time()
            kctl("-n", "outcometrik", "scale", "deployment/valkey-cache", "--replicas=0")
            meta["outage_duration_s"] = 20
            time.sleep(20)
            kctl("-n", "outcometrik", "scale", "deployment/valkey-cache", "--replicas=1")
            kctl("-n", "outcometrik", "rollout", "status", "deployment/valkey-cache", "--timeout=60s")
            meta["ttr_seconds"] = round(time.time() - t0 - 20, 2)

        run_chaos_drill("09_chaos_r2_valkey_cache_outage", out_dir, r2_valkey_cache_outage)
        time.sleep(15)

        # R3: Celery worker kill & outbox recovery
        def r3_celery_worker_kill(meta: dict[str, Any]) -> None:
            pod = kctl("-n", "outcometrik", "get", "pods", "-l", "app.kubernetes.io/name=outcometrik-worker", "-o", "jsonpath={.items[0].metadata.name}").stdout.strip()
            meta["killed_pod"] = pod
            t0 = time.time()
            kctl("-n", "outcometrik", "delete", "pod", pod, "--grace-period=0", "--force", check=False)
            kctl("-n", "outcometrik", "rollout", "status", "deployment/outcometrik-worker", "--timeout=90s")
            meta["ttr_seconds"] = round(time.time() - t0, 2)

        run_chaos_drill("10_chaos_r3_celery_worker_kill", out_dir, r3_celery_worker_kill)
        time.sleep(15)

        # R4: Live Argo Rollouts blue/green promotion under load (triggers pre-promotion AnalysisRun!)
        def r4_argo_bluegreen_promotion(meta: dict[str, Any]) -> None:
            t0 = time.time()
            patch = json.dumps(
                {
                    "spec": {
                        "template": {
                            "metadata": {
                                "annotations": {"example.invalid/chaos-rollout-ts": str(int(t0))},
                                "labels": {"release": f"outcometrik-api-r4-{int(t0)}"},
                            }
                        }
                    }
                }
            )
            kctl("-n", "outcometrik", "patch", "rollout", "outcometrik-api", "--type=merge", "-p", patch)
            # Wait for AnalysisRun + promotion to complete
            time.sleep(5)
            meta["ttr_seconds"] = wait_rollout_replicas(2, timeout_s=180)
            ar_res = kctl("-n", "outcometrik", "get", "analysisrun", "-o", "json", check=False)
            if ar_res.returncode == 0:
                items = json.loads(ar_res.stdout).get("items", [])
                if items:
                    latest = items[-1]
                    meta["analysis_run_name"] = latest["metadata"]["name"]
                    meta["analysis_run_phase"] = latest.get("status", {}).get("phase")

        run_chaos_drill("11_chaos_r4_argo_bluegreen", out_dir, r4_argo_bluegreen_promotion)

        pg_after = capture_pg17_snapshot()
        (out_dir / "pg17_after.json").write_text(json.dumps(pg_after, indent=2), encoding="utf-8")

        manifest = {
            "run_id": args.run_id,
            "base_url": BASE_URL,
            "soak_duration": args.soak_duration,
            "completed_utc": dt.datetime.now(dt.UTC).isoformat(),
        }
        (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        print(f"\n=== Benchmark suite complete! Raw data archived at: {out_dir} ===")
    finally:
        if not args.skip_worker_lifecycle:
            print("==> Tearing down the ephemeral benchmark worker (just bench-down)...")
            run(["just", "bench-down"], check=False, capture=False)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
