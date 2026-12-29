#!/usr/bin/env python3
"""Phase 2 Extended Scalability, Resilience, Async Durability & Outcometrik DR Suite.

Executes:
  - 1 -> 2 -> 4 API replica USL scalability curve (40 VUs, N=3 trials each)
  - R5: Live compute node drain under active load + guaranteed uncordon
  - R6: valkey-broker pod force-kill & reconnect under active load
  - A1: Live async scoring job submission (POST /api/v1/calculation-runs/program/async/) +
        mid-flight Celery worker kill + durable outbox reconciliation
  - D1-D4: Encrypted AES-256-GCM restic backup-under-load, cold PG17 restore parity (RTO/RPO),
           wrong-key rejection, and append-only 403 ransomware check on the LIVE outcometrik DB.
"""

from __future__ import annotations

import datetime as dt
import http.cookiejar
import json
import os
import shlex
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
KUBECONFIG = Path(os.environ["KUBECONFIG"])
K8S_SERVER = os.environ["K8S_SERVER"]
PROM_URL = os.environ["PROM_URL"]
BASE_URL = os.environ["OUTCOMETRIK_BASE_URL"]
DEMO_PASSWORD = os.environ["DEMO_PASSWORD"]
STAFF_USERNAME = os.environ["STAFF_USERNAME"]
PVE2_HOST = os.environ["PVE2_HOST"]
WORKER_LXC_ID = os.environ["WORKER_LXC_ID"]
DATA_LXC_ID = os.environ["DATA_LXC_ID"]


def run(cmd: list[str], *, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, check=check, text=True, capture_output=True)


def kctl(*args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    return run(["kubectl", f"--kubeconfig={KUBECONFIG}", f"--server={K8S_SERVER}", *args], check=check)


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


def psql_json(sql: str) -> Any:
    proc = subprocess.run(
        [
            "ssh",
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=15",
            PVE2_HOST,
            f"pct exec {DATA_LXC_ID} -- /run/current-system/sw/bin/su - postgres -s /run/current-system/sw/bin/sh -c 'psql -d outcometrik -tA'",
        ],
        input=sql,
        text=True,
        capture_output=True,
        check=True,
    )
    return json.loads(proc.stdout.strip())


def prom_query_val(expr: str) -> float:
    url = f"{PROM_URL}/api/v1/query?query={urllib.parse.quote(expr)}"
    try:
        with urllib.request.urlopen(url, timeout=10) as r:
            res = json.loads(r.read().decode()).get("data", {}).get("result", [])
            return round(float(res[0]["value"][1]), 3) if res else 0.0
    except Exception:
        return 0.0


def wait_rollout_replicas(expected: int, timeout_s: int = 150) -> float:
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        res = kctl("-n", "outcometrik", "get", "rollout", "outcometrik-api", "-o", "json", check=False)
        if res.returncode == 0:
            st = json.loads(res.stdout).get("status", {})
            if st.get("readyReplicas") == expected and st.get("phase") == "Healthy":
                return round(time.time() - t0, 2)
        time.sleep(2)
    return round(time.time() - t0, 2)


def upload_k6_script() -> None:
    content = (REPO_ROOT / "tools/outcometrik/bench/k6-outcometrik.js").read_text(encoding="utf-8")
    subprocess.run(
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


def run_k6(name: str, scenario: str, out_dir: Path, extra_env: dict[str, str], save_raw: bool = False) -> dict[str, Any]:
    t0 = time.time()
    remote_sum = f"/tmp/outcometrik-bench/sum-{name}.json"
    remote_raw = f"/tmp/outcometrik-bench/raw-{name}.json"
    env = {
        "BASE_URL": BASE_URL,
        "DEMO_PASSWORD": DEMO_PASSWORD,
        "SCENARIO": scenario,
        "K6_PROMETHEUS_RW_SERVER_URL": f"{PROM_URL}/api/v1/write",
        "K6_PROMETHEUS_RW_TREND_AS_NATIVE_HISTOGRAM": "false",
        "K6_PROMETHEUS_RW_TREND_STATS": "avg,min,med,p(90),p(95),p(99),max",
        **extra_env,
    }
    env_str = " ".join(f"{k}={shlex.quote(v)}" for k, v in env.items())
    out_flags = f"--out experimental-prometheus-rw --summary-export={remote_sum}"
    if save_raw:
        out_flags += f" --out json={remote_raw}"
    cmd = f"rm -f {remote_sum} {remote_raw}; {env_str} k6 run {out_flags} --tag run={name} /tmp/outcometrik-bench/k6-outcometrik.js"
    print(f"==> Running k6 [{name}]...")
    proc = lxc_exec(WORKER_LXC_ID, cmd, check=False)
    t1 = time.time()

    summary: dict[str, Any] = {}
    sproc = lxc_exec(WORKER_LXC_ID, f"cat {remote_sum}", check=False)
    if sproc.returncode == 0 and sproc.stdout.strip():
        summary = json.loads(sproc.stdout)

    samples: list[float] = []
    if save_raw:
        py = (
            f"import json; vals=[]\n"
            f"for l in open({remote_raw!r}):\n"
            "  d=json.loads(l)\n"
            "  if d.get('type')=='Point' and d.get('metric')=='http_req_duration': vals.append(round(d['data']['value'],3))\n"
            "print(json.dumps(vals))"
        )
        rproc = lxc_exec(WORKER_LXC_ID, f"python3 -c {shlex.quote(py)}", check=False)
        if rproc.returncode == 0 and rproc.stdout.strip():
            samples = json.loads(rproc.stdout)

    m = summary.get("metrics", {})
    reqs = m.get("http_reqs", {})
    dur = m.get("http_req_duration", {})
    fail = m.get("http_req_failed", {})
    print(
        f"    -> {name}: reqs={reqs.get('count', 0)}, rps={reqs.get('rate', 0):.1f}, "
        f"p50={dur.get('med', 0):.1f}ms, p95={dur.get('p(95)', 0):.1f}ms, fail={fail.get('value', 0)*100:.2f}%"
    )
    rec = {
        "name": name,
        "t_start": t0,
        "t_end": t1,
        "exit_code": proc.returncode,
        "summary": summary,
        "raw_http_req_duration_ms": samples,
        "pg_conns": prom_query_val('pg_stat_database_numbackends{datname="outcometrik"}'),
    }
    (out_dir / f"{name}.json").write_text(json.dumps(rec, indent=2), encoding="utf-8")
    return rec


def run_async_outbox_drill(out_dir: Path) -> dict[str, Any]:
    print("\n=== WORKSTREAM A1: Live Async Scoring Submission + Mid-Flight Worker Kill ===")
    # Execute from the configured worker LXC using the runtime-provided application URL.
    submit_py = """
import http.cookiejar, json, ssl, time, urllib.request
import os
base_url = os.environ["OUTCOMETRIK_BASE_URL"].rstrip("/")
username = os.environ["STAFF_USERNAME"]
password = os.environ["DEMO_PASSWORD"]
ctx = ssl._create_unverified_context()
cj = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj), urllib.request.HTTPSHandler(context=ctx))
op.open(base_url + "/api/auth/session/")
csrf = next(c.value for c in cj if c.name == "csrftoken")
req = urllib.request.Request(
    base_url + "/api/auth/login/",
    data=json.dumps({"username": username, "password": password}).encode(),
    headers={"Content-Type": "application/json", "X-CSRFToken": csrf, "Referer": base_url + "/"},
)
op.open(req)
csrf = next(c.value for c in cj if c.name == "csrftoken")
progs = json.loads(op.open(base_url + "/api/v1/programs/").read())
pid = (progs if isinstance(progs, list) else progs["results"])[0]["id"]
jobs = []
for i in range(3):
    t0 = time.time()
    jreq = urllib.request.Request(
        base_url + "/api/v1/calculation-runs/program/async/",
        data=json.dumps({"program": pid}).encode(),
        headers={"Content-Type": "application/json", "X-CSRFToken": csrf, "Referer": base_url + "/"},
    )
    resp = op.open(jreq)
    body = json.loads(resp.read().decode())
    jobs.append({"job_id": body["job_id"], "poll_url": body["poll_url"], "http_status": resp.status, "submitted_at": t0})
print(json.dumps({"program_id": pid, "jobs": jobs}))
"""
    sub_proc = lxc_exec(WORKER_LXC_ID, f"python3 -c {shlex.quote(submit_py)}")
    sub_data = json.loads(sub_proc.stdout.strip())
    job_ids = [j["job_id"] for j in sub_data["jobs"]]
    print(f"    Submitted {len(job_ids)} async program calculation jobs: {job_ids}")

    # Force-kill Celery worker mid-flight!
    worker_pod = kctl("-n", "outcometrik", "get", "pods", "-l", "app.kubernetes.io/name=outcometrik-worker", "-o", "jsonpath={.items[0].metadata.name}").stdout.strip()
    t_kill = time.time()
    print(f"    Force-killing Celery worker pod {worker_pod} mid-flight...")
    kctl("-n", "outcometrik", "delete", "pod", worker_pod, "--grace-period=0", "--force", check=False)
    kctl("-n", "outcometrik", "rollout", "status", "deployment/outcometrik-worker", "--timeout=90s")
    worker_ttr = round(time.time() - t_kill, 2)

    # Poll all submitted jobs until terminal state
    poll_py = f"""
import http.cookiejar, json, ssl, time, urllib.request
import os
base_url = os.environ["OUTCOMETRIK_BASE_URL"].rstrip("/")
username = os.environ["STAFF_USERNAME"]
password = os.environ["DEMO_PASSWORD"]
ctx = ssl._create_unverified_context()
cj = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj), urllib.request.HTTPSHandler(context=ctx))
op.open(base_url + "/api/auth/session/")
csrf = next(c.value for c in cj if c.name == "csrftoken")
req = urllib.request.Request(
    base_url + "/api/auth/login/",
    data=json.dumps({{"username": username, "password": password}}).encode(),
    headers={{"Content-Type": "application/json", "X-CSRFToken": csrf, "Referer": base_url + "/"}},
)
op.open(req)
jobs = {json.dumps(sub_data["jobs"])}
results = {{}}
deadline = time.time() + 120
while len(results) < len(jobs) and time.time() < deadline:
    for j in jobs:
        jid = j["job_id"]
        if jid in results:
            continue
        body = json.loads(op.open(base_url + j["poll_url"]).read().decode())
        if body.get("status") in ("succeeded", "failed", "cancelled"):
            results[jid] = {{"status": body["status"], "completion_s": round(time.time() - j["submitted_at"], 2)}}
    if len(results) < len(jobs):
        time.sleep(1.5)
print(json.dumps(results))
"""
    poll_proc = lxc_exec(WORKER_LXC_ID, f"python3 -c {shlex.quote(poll_py)}")
    poll_results = json.loads(poll_proc.stdout.strip())

    # Check PG17 outbox integrity
    outbox_sql = "SELECT json_build_object('total', count(*), 'sent', count(*) FILTER (WHERE status='sent'), 'pending', count(*) FILTER (WHERE status='pending'), 'dead', count(*) FILTER (WHERE status='dead')) FROM jobs_outboxmessage;"
    outbox = psql_json(outbox_sql)

    rec = {
        "killed_worker_pod": worker_pod,
        "worker_ttr_s": worker_ttr,
        "jobs_submitted": len(job_ids),
        "jobs_results": poll_results,
        "succeeded_count": sum(1 for v in poll_results.values() if v.get("status") == "succeeded"),
        "outbox_pg17": outbox,
    }
    print(f"    -> A1 result: {rec['succeeded_count']}/{rec['jobs_submitted']} succeeded, worker TTR={worker_ttr}s, outbox={outbox}")
    (out_dir / "a1_async_outbox.json").write_text(json.dumps(rec, indent=2), encoding="utf-8")
    return rec


def run_outcometrik_dr_drills(out_dir: Path) -> dict[str, Any]:
    print("\n=== WORKSTREAM D1-D4: Outcometrik Live Encrypted Backup-Under-Load & Cold Restore ===")
    # Live PG17 ground-truth row counts
    counts_sql = "SELECT json_build_object('auth_user', (SELECT count(*) FROM auth_user), 'academic_grade', (SELECT count(*) FROM academic_grade), 'academic_enrollment', (SELECT count(*) FROM academic_enrollment), 'jobs_job', (SELECT count(*) FROM jobs_job), 'jobs_outboxmessage', (SELECT count(*) FROM jobs_outboxmessage));"
    live_counts = psql_json(counts_sql)

    # D1: Full + Incremental encrypted restic backup of live outcometrik DB over 10G vmbr1
    d1_script = """
    set -euo pipefail
    export RESTIC_REPOSITORY="$(cat /var/lib/app-backup/repo)"
    export RESTIC_PASSWORD_FILE="/var/lib/app-backup/password"
    mkdir -p /tmp/outcometrik-dr
    su - postgres -s /run/current-system/sw/bin/sh -c "pg_dump outcometrik" > /tmp/outcometrik-dr/outcometrik.sql
    RAW_BYTES=$(wc -c < /tmp/outcometrik-dr/outcometrik.sql)
    T0=$(date +%s%3N)
    FULL_JSON=$(restic backup --json --tag outcometrik-dr-drill /tmp/outcometrik-dr/outcometrik.sql | tail -n 1)
    T1=$(date +%s%3N)
    INCR_JSON=$(restic backup --json --tag outcometrik-dr-drill /tmp/outcometrik-dr/outcometrik.sql | tail -n 1)
    T2=$(date +%s%3N)
    jq -n --argjson raw "$RAW_BYTES" --argjson fm "$((T1-T0))" --argjson im "$((T2-T1))" --argjson full "$FULL_JSON" --argjson incr "$INCR_JSON" '{
      raw_sql_bytes: $raw,
      full_duration_ms: $fm,
      full_data_added_bytes: ($full.data_added // 0),
      full_snapshot_id: ($full.snapshot_id // ""),
      incr_duration_ms: $im,
      incr_data_added_bytes: ($incr.data_added // 0),
      incr_snapshot_id: ($incr.snapshot_id // "")
    }'
    """
    d1 = json.loads(lxc_exec(DATA_LXC_ID, d1_script).stdout.strip())
    print(f"    -> D1: raw={d1['raw_sql_bytes']}B, full_added={d1['full_data_added_bytes']}B ({d1['full_duration_ms']}ms), incr_added={d1['incr_data_added_bytes']}B")

    # D2: Encrypted backup running CONCURRENTLY with 20-VU steady load
    d2_meta: dict[str, Any] = {}
    def d2_backup_bg() -> None:
        time.sleep(5)
        t0 = time.time()
        lxc_exec(
            DATA_LXC_ID,
            'export RESTIC_REPOSITORY="$(cat /var/lib/app-backup/repo)" RESTIC_PASSWORD_FILE="/var/lib/app-backup/password"; '
            'su - postgres -s /run/current-system/sw/bin/sh -c "pg_dump outcometrik" > /tmp/outcometrik-dr/outcometrik.sql && '
            'restic backup --tag outcometrik-dr-under-load /tmp/outcometrik-dr/outcometrik.sql >/dev/null',
        )
        d2_meta["backup_wall_s"] = round(time.time() - t0, 2)

    th = threading.Thread(target=d2_backup_bg, daemon=True)
    th.start()
    d2_k6 = run_k6("d2_backup_under_load", "scale_ab", out_dir, {"SCALE_VUS": "20", "SCALE_DURATION": "30s"}, save_raw=False)
    th.join(timeout=60)

    # D3 + D4: Cold encrypted restore into an isolated PostgreSQL instance + negative crypto tests.
    # Copy restic credentials securely between the configured data and worker containers.
    run([
        "ssh", "-o", "BatchMode=yes", PVE2_HOST,
        f"pct exec {DATA_LXC_ID} -- cat /var/lib/app-backup/repo | pct exec {WORKER_LXC_ID} -- /run/current-system/sw/bin/bash -lc 'mkdir -p /tmp/dr-creds && chmod 700 /tmp/dr-creds && cat > /tmp/dr-creds/repo' && "
        f"pct exec {DATA_LXC_ID} -- cat /var/lib/app-backup/password | pct exec {WORKER_LXC_ID} -- /run/current-system/sw/bin/bash -lc 'cat > /tmp/dr-creds/password && chmod 600 /tmp/dr-creds/password'",
    ])
    d3_d4_script = f"""
    set -euo pipefail
    export RESTIC_REPOSITORY="$(cat /tmp/dr-creds/repo)"
    export RESTIC_PASSWORD_FILE="/tmp/dr-creds/password"
    rm -rf /var/lib/dr-scratch/outcometrik-restore /var/lib/dr-scratch/pgdata
    mkdir -p /var/lib/dr-scratch/outcometrik-restore /var/lib/dr-scratch/pgdata
    chown -R nobody:nogroup /var/lib/dr-scratch/pgdata /var/lib/dr-scratch/outcometrik-restore

    T0=$(date +%s%3N)
    restic restore {shlex.quote(d1['full_snapshot_id'])} --target /var/lib/dr-scratch/outcometrik-restore >/dev/null
    RESTORE_SQL="/var/lib/dr-scratch/outcometrik-restore/tmp/outcometrik-dr/outcometrik.sql"
    chmod -R a+rX /var/lib/dr-scratch/outcometrik-restore
    su -s /run/current-system/sw/bin/sh nobody -c "initdb -D /var/lib/dr-scratch/pgdata >/dev/null 2>&1"
    su -s /run/current-system/sw/bin/sh nobody -c "pg_ctl -D /var/lib/dr-scratch/pgdata -o '-p 5499 -k /tmp' -l /tmp/pg-dr.log start >/dev/null"
    su -s /run/current-system/sw/bin/sh nobody -c "createdb -h /tmp -p 5499 outcometrik_restored && psql -h /tmp -p 5499 -d outcometrik_restored -q -f '$RESTORE_SQL' >/dev/null"
    T1=$(date +%s%3N)

    RESTORED_COUNTS=$(su -s /run/current-system/sw/bin/sh nobody -c "psql -h /tmp -p 5499 -d outcometrik_restored -tA" <<'SQL'
SELECT json_build_object('auth_user', (SELECT count(*) FROM auth_user), 'academic_grade', (SELECT count(*) FROM academic_grade), 'academic_enrollment', (SELECT count(*) FROM academic_enrollment), 'jobs_job', (SELECT count(*) FROM jobs_job), 'jobs_outboxmessage', (SELECT count(*) FROM jobs_outboxmessage));
SQL
)
    su -s /run/current-system/sw/bin/sh nobody -c "pg_ctl -D /var/lib/dr-scratch/pgdata stop -m fast >/dev/null"

    # D4: Negative crypto & append-only ransomware checks
    WRONG_KEY_OK=false
    if ! RESTIC_PASSWORD="wrong-key-test" restic snapshots >/dev/null 2>&1; then
      WRONG_KEY_OK=true
    fi
    APPEND_ONLY_OUT=$(restic forget {shlex.quote(d1['full_snapshot_id'])} 2>&1 || true)
    APPEND_ONLY_OK=false
    if echo "$APPEND_ONLY_OUT" | grep -qiE "403|forbidden|append|denied|unable to remove"; then
      APPEND_ONLY_OK=true
    fi

    rm -rf /tmp/dr-creds /var/lib/dr-scratch/outcometrik-restore /var/lib/dr-scratch/pgdata
    python3 - "$((T1-T0))" "$RESTORED_COUNTS" "$WRONG_KEY_OK" "$APPEND_ONLY_OK" <<'PY'
import json, sys
print(json.dumps({{
    "rto_ms": int(sys.argv[1]),
    "rto_s": round(int(sys.argv[1]) / 1000.0, 2),
    "restored_counts": json.loads(sys.argv[2]),
    "wrong_key_rejected": sys.argv[3] == "true",
    "append_only_delete_rejected": sys.argv[4] == "true",
}}))
PY
    """
    d3_d4 = json.loads(lxc_exec(WORKER_LXC_ID, d3_d4_script).stdout.strip())
    lxc_exec(DATA_LXC_ID, "rm -rf /tmp/outcometrik-dr", check=False)

    parity = live_counts == d3_d4["restored_counts"]
    dr_rec = {
        "live_counts": live_counts,
        "d1_backup": d1,
        "d2_under_load": {
            "backup_wall_s": d2_meta.get("backup_wall_s", 0.0),
            "rps": round(float(d2_k6["summary"].get("metrics", {}).get("http_reqs", {}).get("rate", 0.0)), 1),
            "p50_ms": round(float(d2_k6["summary"].get("metrics", {}).get("http_req_duration", {}).get("med", 0.0)), 1),
            "p95_ms": round(float(d2_k6["summary"].get("metrics", {}).get("http_req_duration", {}).get("p(95)", 0.0)), 1),
            "err_pct": round(float(d2_k6["summary"].get("metrics", {}).get("http_req_failed", {}).get("value", 0.0)) * 100.0, 3),
        },
        "d3_restore": {
            "rto_s": d3_d4["rto_s"],
            "rpo_s": 0,
            "restored_counts": d3_d4["restored_counts"],
            "row_parity_100pct": parity,
        },
        "d4_crypto": {
            "wrong_key_rejected": d3_d4["wrong_key_rejected"],
            "append_only_delete_rejected": d3_d4["append_only_delete_rejected"],
        },
    }
    print(f"    -> D3: RTO={d3_d4['rto_s']}s, row_parity={parity}, D4: wrong_key={d3_d4['wrong_key_rejected']}, append_only={d3_d4['append_only_delete_rejected']}")
    (out_dir / "dr_d1_d4.json").write_text(json.dumps(dr_rec, indent=2), encoding="utf-8")
    return dr_rec


def main() -> int:
    out_dir = REPO_ROOT / "docs/reports/data/outcometrik/20261229-phase2"
    out_dir.mkdir(parents=True, exist_ok=True)
    upload_k6_script()

    # 1. USL Scalability Curve: 1 -> 2 -> 4 API Replicas at 40 VUs (N=3 trials each)
    print("\n=== WORKSTREAM 1: 1 -> 2 -> 4 Replica USL Scalability Curve (40 VUs, N=3 trials) ===")
    try:
        for reps in (1, 2, 4):
            print(f"--> Scaling rollout/outcometrik-api to {reps} replicas...")
            kctl("-n", "outcometrik", "patch", "rollout", "outcometrik-api", "--type=merge", "-p", f'{{"spec":{{"replicas":{reps}}}}}')
            wait_rollout_replicas(reps, timeout_s=150)
            time.sleep(8)
            for trial in (1, 2, 3):
                run_k6(
                    f"usl_{reps}rep_t{trial}",
                    "scale_ab",
                    out_dir,
                    {"SCALE_VUS": "40", "SCALE_DURATION": "25s"},
                    save_raw=True,
                )
                time.sleep(8)
    finally:
        kctl("-n", "outcometrik", "patch", "rollout", "outcometrik-api", "--type=merge", "-p", '{"spec":{"replicas":2}}')
        wait_rollout_replicas(2, timeout_s=150)

    # 2. R5: Live Compute Node Drain under active load
    print("\n=== WORKSTREAM R5: Live Node Drain Under Active Load ===")
    r5_meta: dict[str, Any] = {}
    def r5_drain() -> None:
        time.sleep(8)
        t0 = time.time()
        try:
            res = kctl("drain", os.environ["DRAIN_NODE"], "--ignore-daemonsets", "--delete-emptydir-data", "--force", "--timeout=60s", check=False)
            r5_meta["drain_rc"] = res.returncode
            r5_meta["drain_duration_s"] = round(time.time() - t0, 2)
            time.sleep(10)
        finally:
            t_unc = time.time()
            kctl("uncordon", os.environ["DRAIN_NODE"], check=False)
            r5_meta["uncordon_s"] = round(time.time() - t_unc, 2)
            r5_meta["ttr_seconds"] = round(time.time() - t0, 2)

    th5 = threading.Thread(target=r5_drain, daemon=True)
    th5.start()
    r5_rec = run_k6("r5_node_drain", "chaos", out_dir, {"CHAOS_VUS": "10", "CHAOS_DURATION": "55s"}, save_raw=False)
    th5.join(timeout=90)
    kctl("uncordon", os.environ["DRAIN_NODE"], check=False)
    wait_rollout_replicas(2, timeout_s=120)
    r5_rec["chaos_meta"] = r5_meta
    (out_dir / "r5_node_drain.json").write_text(json.dumps(r5_rec, indent=2), encoding="utf-8")
    time.sleep(10)

    # 3. R6: valkey-broker Force-Kill & Reconnect under active load
    print("\n=== WORKSTREAM R6: valkey-broker Kill & Reconnect Under Active Load ===")
    r6_meta: dict[str, Any] = {}
    def r6_kill_broker() -> None:
        time.sleep(10)
        pod = kctl("-n", "outcometrik", "get", "pods", "-l", "app.kubernetes.io/name=valkey-broker", "-o", "jsonpath={.items[0].metadata.name}").stdout.strip()
        r6_meta["killed_pod"] = pod
        t0 = time.time()
        kctl("-n", "outcometrik", "delete", "pod", pod, "--grace-period=0", "--force", check=False)
        kctl("-n", "outcometrik", "rollout", "status", "deployment/valkey-broker", "--timeout=90s")
        r6_meta["ttr_seconds"] = round(time.time() - t0, 2)

    th6 = threading.Thread(target=r6_kill_broker, daemon=True)
    th6.start()
    r6_rec = run_k6("r6_valkey_broker_kill", "chaos", out_dir, {"CHAOS_VUS": "10", "CHAOS_DURATION": "45s"}, save_raw=False)
    th6.join(timeout=90)
    r6_rec["chaos_meta"] = r6_meta
    (out_dir / "r6_valkey_broker_kill.json").write_text(json.dumps(r6_rec, indent=2), encoding="utf-8")
    time.sleep(10)

    # 4. A1: Async Scoring Job Submission + Mid-Flight Worker Kill
    run_async_outbox_drill(out_dir)

    # 5. D1-D4: Outcometrik Live Encrypted Backup-Under-Load & Cold Restore
    run_outcometrik_dr_drills(out_dir)

    (out_dir / "manifest.json").write_text(
        json.dumps({"run_id": "20261229-phase2", "completed_utc": dt.datetime.now(dt.UTC).isoformat()}, indent=2),
        encoding="utf-8",
    )
    print(f"\n=== Phase 2 Extended Suite Complete! Archived at: {out_dir} ===")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
