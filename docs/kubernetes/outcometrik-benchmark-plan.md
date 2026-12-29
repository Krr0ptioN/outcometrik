# Outcometrik Performance, Load Testing & Encrypted DR Benchmarking Plan

**Target Repository:** `example-org/outcometrik` (Django 5.2+ / DRF + Gunicorn + Celery 5 + PostgreSQL 16 + Redis 8)  
**Lab Environment:** private lab 3-Node Proxmox VE 9 Cluster (`hypervisor-1` + `hypervisor-2` + `network-qdevice` QDevice, 10G direct `vmbr1` MTU 9000 interconnect)  
**Related Docs:** [private lab Unified Infrastructure Architecture & Plan](./architecture-and-plan.md)

---

## 1. Objective

Deploy `example-org/outcometrik` inside private lab's **production-identical Talos Kubernetes compute tier** (`cluster/kubernetes/compute/apps/outcometrik/bench/` on `compute-node-1`, `hypervisor-1`), drive repeatable **smoke, load, stress, spike, soak, and encrypted backup/DR recovery** benchmarks from an **ephemeral cross-host NixOS LXC (`benchmark-worker`, `hypervisor-2`)**, capture full-stack backend telemetry on **`observability-node` (`hypervisor-2`)**, and produce an evidence-backed **Capacity, Bottleneck & DR Readiness Report** answering:

1. **Maximum sustainable concurrency (VUs) and throughput (RPS)** within `performance/thresholds/targets.json` latency budgets.
2. **Exact saturation ceiling (knee-of-curve)** and failure behavior under overload and spikes.
3. **Root cause of why the system maxes out** (Gunicorn workers, Python/DRF CPU hot paths, PostgreSQL queries/locks/connections, disk I/O, or Redis/Celery queuing), backed by logs, `pg_stat_statements`, `EXPLAIN (ANALYZE, BUFFERS)`, OTel traces, and Pyroscope flamegraphs.
4. **Encrypted backup & Disaster Recovery (DR) proof:** AES-256-GCM backup throughput & dedup ratio, p95 latency impact of backups running under active load, verified cold PostgreSQL PITR & snapshot recovery **RTO (min)** and **RPO (sec)**, and negative cryptographic verification.
5. **Prioritized tuning & code-optimization roadmap** validated via controlled single-variable before/after experiments.

---

## 2. What `example-org/outcometrik` Already Provides

| Existing Asset in `outcometrik` | How private lab Uses It |
| :--- | :--- |
| `infra/compose.yaml` + `infra/compose.load.yaml` | Reference spec translated into K8s manifests under `cluster/kubernetes/compute/apps/outcometrik/bench/` (`DJANGO_DEBUG=false`, `CONN_MAX_AGE`, Celery worker, Redis 8, isolated `db-perf` PG16 with `pg_stat_statements` + `track_io_timing=on`) |
| `performance/k6/` + `performance/scripts/run-k6-load.sh` | SDK-backed Grafana `k6` scenarios (`smoke`, `load`, `stress`, `spike`, `soak`) executed remotely from `benchmark-worker` with `--skip-stack --base-url http://192.0.2.11:<port>` |
| `performance/thresholds/targets.json` | Latency (`p95_ms`) budgets for all 9 core workflows (gradebook, student evidence drilldown, publications, cohort analytics, CSV/PDF exports) |
| `performance/scripts/run-db-benchmark.sh` & `run-python-benchmarks.sh` | Deterministic CSE321-scale DB seeding (`observe_perf.seed --publish`), `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`, table/TOAST/index sizing, and pure Python calc micro-benchmarks |
| `infra/observability/compose.observability.yaml` | Pre-built Grafana dashboards (`outcometrik-k6-overview`, `outcometrik-postgres-health`) imported directly into unified `observability-node` (Prometheus remote-write, Loki, Tempo, OTel Collector, Pyroscope) |
| `performance/experiments/` (`experiment.yml` + `compare_runs.ipynb`) | Reproducible experiment tracking and JupyterHub before/after comparison notebook |

---

## 3. In-Cluster Cross-Host Benchmark & DR Topology (Zero Extra SUT VM)

**Critical rule:** Never run the load generator (`k6`) or DR restore sandbox on the same physical Proxmox host as the System Under Test (SUT).

Rather than maintaining a separate dedicated SUT VM, Outcometrik is benchmarked **directly inside Talos Kubernetes** (`ns: outcometrik-bench` pinned to **`compute-node-1`** on `hypervisor-1` with **Guaranteed QoS** + kubelet **`cpuManagerPolicy: static`** + local NVMe PVC), while **`benchmark-worker`** (ephemeral `4 GiB` NixOS LXC) and **`observability-node`** (`8 GiB` NixOS LXC) run on **`hypervisor-2`** across the **10G Mellanox `vmbr1` (`192.0.2.0/24`, MTU 9000)** link.

```mermaid
flowchart LR
    subgraph PVE2["hypervisor-2 (Load Generation, DR Sandbox & Telemetry — Zero SUT Contention)"]
        WRK["[LXC] benchmark-worker (Ephemeral)<br/>4-8c / 4 GiB | 192.0.2.22 (10G Bulk)<br/>k6 + DB/Python Bench + DR/PITR Restore Sandbox"]
        OBS["[LXC] observability-node<br/>4-6c / 8 GiB | 198.51.100.21 (1G Only)<br/>Prometheus, Grafana, Loki, Tempo, OTel, Pyroscope"]
        DATA["[LXC] database-node<br/>8c / 12 GiB | 192.0.2.20 (10G Bulk)<br/>MinIO S3 (pgBackRest WAL/Archives)"]
    end

    subgraph PVE1["hypervisor-1 (SUT in Talos Compute + Cross-Host Encrypted Backup)"]
        SUT["[VM] compute-node-1 (192.0.2.11, 10G Pri)<br/>ns: outcometrik-bench (Guaranteed QoS + static CPU pin)<br/>Profile A: 4 CPU / 8 GiB | Profile B: 8 CPU / 16 GiB<br/>local-path NVMe PVC · Gunicorn + Celery + Redis 8 + PG16"]
        DOC["[LXC] backup-node (cluster/doctor/)<br/>4c / 4 GiB | 192.0.2.25 (10G Bulk)<br/>AES-256-GCM PBS / restic-rest on bulk-hdd-1"]
    end

    WRK ==>|"10G vmbr1: HTTP/1.1 k6 load (~0.15ms RTT)"| SUT
    WRK -.->|"1G vmbr0: k6 Prometheus Remote Write"| OBS
    SUT -.->|"1G vmbr0: OTLP (4318) + Pyroscope (4040) + Loki"| OBS
    OBS -.->|"1G vmbr0: Scrape 5s (K8s, node_exporter, postgres_exporter)"| SUT
    SUT ==>|"10G vmbr1: Encrypted pgBackRest / Snapshot"| DOC
    DOC -.->|"10G vmbr1: Cold Encrypted Restore Drill"| WRK
    DATA -.->|"10G vmbr1: Encrypted PITR WAL Restore"| WRK
```

### Resource Envelopes

| Component | Host | Resource Envelope | Backing | Role |
| :--- | :---: | :--- | :--- | :--- |
| **`ns: outcometrik-bench`** on `compute-node-1` | `hypervisor-1` | **Profile A (Cloud-like):** `4 CPU / 8 GiB` (Guaranteed QoS, pinned)<br/>**Profile B (Scaled-up):** `8 CPU / 16 GiB` (Guaranteed QoS, pinned) | `fast-ssd` local NVMe PVC | Runs Outcometrik stack (`api`, `worker`, `db-perf`, `redis`) + exporters on the exact production Talos/Cilium runtime |
| **`benchmark-worker`** | `hypervisor-2` | `4–8c / 4 GiB` (ephemeral NixOS LXC, spun up via `just bench-up`) | `fast-ssd` (30 GB) | Runs `k6`, `run-db-benchmark.sh`, `run-python-benchmarks.sh`, and encrypted DR/PITR restore drills; destroyed after run |
| **`observability-node`** | `hypervisor-2` | `4–6c / 8 GiB` (persistent NixOS LXC) | `fast-ssd` (80 GB) | Unified Prometheus (5s scrape + remote-write), Grafana, Loki, Tempo, OTel Collector, Pyroscope |
| **`backup-node`** | `hypervisor-1` | `4c / 4 GiB` (persistent NixOS LXC) | ZFS bind `bulk-hdd-1` | Client-side AES-256-GCM encrypted backup target (`cluster/doctor/`) |

---

## 4. Deployment & Instrumentation Steps

### Step 1 — Deploy `ns: outcometrik-bench` on `compute-node-1` (`hypervisor-1`)
1. Ensure kubelet on `compute-node-1` has `cpuManagerPolicy: static` and `nodeSelector: kubernetes.io/hostname: compute-node-1`.
2. Sync `cluster/kubernetes/compute/apps/outcometrik/bench/` via Argo CD (secrets pulled automatically from **Infisical** via External Secrets Operator — zero plaintext secrets).
3. Pin the exact `example-org/outcometrik` Git SHA in the manifest image tag and configure:
   - `DJANGO_DEBUG=false`, `GUNICORN_WORKERS=4`, `GUNICORN_THREADS=2`, `DJANGO_DB_CONN_MAX_AGE=60`
   - `OTEL_ENABLED=true`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://198.51.100.21:4318`
   - `PYROSCOPE_ENABLED=true`, `PYROSCOPE_SERVER_ADDRESS=http://198.51.100.21:4040`
4. Expose `api` on `192.0.2.11:30800` (or Cilium LB on `192.0.2.x:8000`) and `db-perf` read-only/bench port on `192.0.2.11:30433` over `10G vmbr1`.
5. During `stress`/`spike`/`soak` windows, pause `tier-3-batch-training` jobs on `hypervisor-1` (if Phase A) so `hypervisor-1` memory bandwidth and NVMe queues have zero contention.

### Step 2 — Verify Unified Telemetry on `observability-node` (`198.51.100.21`)
Confirm all 4 telemetry streams before starting any benchmark:
- **Metrics:** Prometheus targets UP (`hypervisor-1:9100`, `hypervisor-2:9100`, `network-qdevice:9100`, K8s/cAdvisor, `postgres_exporter`, `redis_exporter`), 5s scrape interval on `outcometrik-bench`.
- **Logs:** Loki receiving Gunicorn access/error logs, Celery logs, and PostgreSQL slow-query logs (`log_min_duration_statement = 100ms`).
- **Traces:** Tempo receiving Django/DRF + psycopg spans from `outcometrik-api`.
- **Profiles:** Pyroscope receiving live Python CPU flamegraphs from `outcometrik-api` and `outcometrik-worker`.

### Step 3 — Spin Up `benchmark-worker` (`hypervisor-2`, `192.0.2.22`)
1. Run `just bench-up` (sets `enable_ephemeral_worker = true` in `cluster/provision/` and deploys `cluster/worker/host.nix` via Colmena — comes pre-baked with `k6`, `psql`, `pgBackRest`, `restic`, `iperf3`, `uv`, Node/pnpm).
2. Verify 10G connectivity (`iperf3 -c 192.0.2.11` > 9 Gbps) and API health (`curl -sf http://192.0.2.11:30800/api/health/status`).

---

## 5. Benchmark Execution Protocol

All runs are strictly scripted via `tools/bench/` and tagged with a unique `RUN_ID` (`YYYYMMDD-HHMM-<scenario>-<gitsha>`). Between every scenario, allow a **2-minute cooldown**, archive the telemetry bundle, and reset `pg_stat_statements`.

### Phase A — Pre-Load Micro & Database Baselines
1. **Seed deterministic dataset** once into `outcometrik_perf` (`observe_perf.seed --publish`) and record exact row counts + table/index/TOAST sizes.
2. **Python micro-benchmarks:** `./performance/scripts/run-python-benchmarks.sh --save private-lab-baseline`.
3. **PostgreSQL query-plan baseline:** `POSTGRES_HOST=192.0.2.11 POSTGRES_PORT=30433 POSTGRES_DB=outcometrik_perf ./performance/scripts/run-db-benchmark.sh --machine-note "private-lab compute-node-1 fast-ssd / PG16"`.

### Phase B — Progressive Load Test Ladder (from `benchmark-worker` → `192.0.2.11`)

Before each run: `SELECT pg_stat_statements_reset();`, record `T_START`, set `K6_PROMETHEUS_RW_SERVER_URL=http://198.51.100.21:9090/api/v1/write`, execute scenario, record `T_END`, and run the evidence collector.

| Order | Scenario | Command (on `benchmark-worker`) | Purpose & What We Measure |
| :---: | :--- | :--- | :--- |
| **1** | **Smoke** | `./performance/scripts/run-k6-load.sh --scenario smoke --skip-stack --base-url http://192.0.2.11:30800` | Validate auth/CSRF, seeded data, 0% errors, and confirm traces/profiles/metrics appear in Grafana |
| **2** | **Load** | `./performance/scripts/run-k6-load.sh --scenario load --skip-stack --base-url http://192.0.2.11:30800` | Measure steady-state RPS and p50/p95/p99 per endpoint against `performance/thresholds/targets.json` |
| **3** | **Stress** | `./performance/scripts/run-k6-load.sh --scenario stress --skip-stack --base-url http://192.0.2.11:30800` | **Primary capacity finder:** stepped VU ramp until p95 breaches SLO, errors >1%, or dropped iterations occur — locates exact **knee-of-curve** and **max concurrent users** |
| **4** | **Spike** | `./performance/scripts/run-k6-load.sh --scenario spike --skip-stack --base-url http://192.0.2.11:30800` | Simulate sudden grade-release/publication rush; verify queue behavior, 502/504/timeout rate, and recovery time |
| **5** | **Soak** | `SOAK_DURATION=30m ./performance/scripts/run-k6-load.sh --scenario soak --skip-stack --base-url http://192.0.2.11:30800` | Sustained load at ~75% of knee-of-curve for 30m to expose memory leaks, connection leaks, autovacuum lag, or WAL/disk degradation |

### Phase C — Backend Data & Log Collection Bundle (Automated Per Run)

After every run (`T_START` → `T_END`), archive under `performance/results/runs/<RUN_ID>/`:
1. **k6 Client Results:** `k6-<scenario>-<ts>.json` (overall & per-endpoint p50/p90/p95/p99, RPS, max VUs, dropped iterations, check pass rates, HTTP status breakdown).
2. **PostgreSQL Diagnostics:** Top 25 `pg_stat_statements` queries, `EXPLAIN (ANALYZE, BUFFERS)` for top 5 bottlenecks, `pg_stat_database` (cache hit ratio, temp bytes, deadlocks), `pg_stat_user_tables` (seq vs. idx scans, dead tuples), `pg_stat_activity` peak wait-event samples.
3. **Application & Worker Logs (`kubectl logs` + Loki export):** Gunicorn worker timeouts, OOMKills, slow requests (>500 ms), Django 5xx tracebacks, Celery queue wait times, Redis `INFO stats`.
4. **System Saturation Snapshot (Prometheus `T_START..T_END`):** Per-pod CPU %, memory RSS, NVMe IOPS & latency, host CPU `user`/`sys`/`iowait`, TCP listen-queue drops (`TcpExtListenOverflows`).
5. **Traces & Profiles:** Top 5 slowest Tempo trace waterfalls + Pyroscope CPU flamegraph SVG for `outcometrik-api` at peak VU plateau.

### Phase D — Encrypted Backup & Disaster Recovery (DR) Benchmark Suite

Run these 4 repeatable drills via `tools/bench/` from `benchmark-worker` against `backup-node` (`cluster/doctor/`) and `database-node` (`cluster/persistence/`):

| Test | What It Executes | Metrics Captured & Pass Criteria |
| :--- | :--- | :--- |
| **D1. Encrypted Backup Throughput & Efficiency** | Full + incremental AES-256-GCM `pgBackRest` base backup + `restic`/PBS snapshot over `10G vmbr1` | Throughput (MB/s), Xeon AES-NI CPU overhead (%), compression ratio, chunk deduplication ratio |
| **D2. Backup-Under-Load Impact** | Run Outcometrik `k6 load` scenario **concurrently** with an encrypted `pgBackRest` base backup + snapshot | Delta in p95/p99 latency and `iostat` `await` vs. clean Phase B `load` baseline — **must not breach `targets.json` SLOs** |
| **D3. Cold Encrypted Restore & PITR Drill** | Inside isolated `benchmark-worker`, pull encrypted backup + decryption key from Infisical, execute PostgreSQL PITR to a pre-fault timestamp + snapshot restore, verify checksums/row counts + run `k6 smoke` against restored DB | Exact **RTO (minutes)**, **RPO (seconds)**, 100% row/checksum parity, `0%` error rate on `k6 smoke` |
| **D4. Negative Cryptographic Verification** | Inspect raw chunks on `backup-node` / MinIO for plaintext leakage; attempt restore with missing key and wrong key | Zero plaintext leaked; both unauthorized restore attempts fail cleanly with crypto authentication error |

When all phases complete, tear down the ephemeral worker with `just bench-down` (reclaiming 100% of `benchmark-worker` RAM/CPU).

---

## 6. Root-Cause Bottleneck Diagnosis Matrix

| Primary Observed Signal at Knee-of-Curve | Supporting Telemetry Proof | Root Cause | First-Line Fix / Experiment |
| :--- | :--- | :--- | :--- |
| **Gunicorn pods pinned at ~100% CPU**, Postgres CPU < 40% | Pyroscope flamegraph hot in DRF serializers, RBAC permission queries, PBKDF2 hashing, or Decimal calc loops | **Application CPU ceiling** (Python GIL / sync WSGI) | Increase `GUNICORN_WORKERS`, optimize hot serializer/calc path, cache RBAC in Redis, offload exports to Celery |
| **CPU < 60% on both API & DB**, yet latency spikes & requests queue | Tempo traces show long queue wait before Django starts; all `workers × threads` blocked on I/O | **Gunicorn concurrency starvation** | Tune `GUNICORN_WORKERS` / `GUNICORN_THREADS` (or `uvicorn`/`gevent`), confirm `TcpExtListenOverflows` = 0 |
| **Postgres pod pinned at ~100% CPU**, API CPU low | `pg_stat_statements` shows massive `calls` per request (N+1) or `Seq Scan` in `EXPLAIN (ANALYZE, BUFFERS)` | **Database CPU / query inefficiency** | Add `select_related`/`prefetch_related`, composite/covering indexes, tune `work_mem` / `shared_buffers` |
| **`OperationalError: too many clients`** or rising DB connect time | `pg_stat_activity` near `max_connections`; `idle` connections hogging slots | **DB connection exhaustion** | Add **PgBouncer** (transaction pooling), right-size `CONN_MAX_AGE` and `max_connections` |
| **High `Lock` wait events** on write-heavy workflows | `pg_stat_activity` shows `Lock:transactionid` / `Lock:relation` | **Row/table lock contention** | Shorten transactions, move calc/external work outside `atomic()` |
| **High `iowait` & slow `blk_read_time` / WAL latency** | `track_io_timing` high, `temp_blks_written > 0`, `iostat` high `await` | **Storage I/O or spill-to-disk bottleneck** | Raise `work_mem` / `shared_buffers`, verify local NVMe PVC, tune `checkpoint_completion_target` |
| **Memory climbs steadily during `soak`**, OOMKill | cAdvisor RSS trendline never plateaus | **Memory leak / unbounded queryset** | Use `.iterator()` / pagination, set `--max-requests 1000 --max-requests-jitter 100` |

---

## 7. Controlled Tuning Loop & Final Deliverable

1. **Single-Variable Experiments:** Change **one** variable per run (`exp-01-gunicorn-workers`, `exp-02-pgbouncer`, `exp-03-index-or-n-plus-1`, `exp-04-profile-b-8cpu`), re-run `load` + `stress`, and compare in JupyterHub using `compare_runs.ipynb`.
2. **Final Report Deliverable (`docs/reports/outcometrik-capacity-report-YYYY-MM-DD.md`):**
   - Executive Summary (max sustainable VUs, peak RPS, SLO pass/fail, 1-paragraph root cause, verified RTO/RPO)
   - Environment & Configuration (Git SHA, Talos/K8s QoS profile, Gunicorn/PG settings, dataset dimensions)
   - Scenario Results Table (`smoke`, `load`, `stress`, `spike`, `soak`) + Saturation Curve & USE Breakdown
   - Backend Evidence (top 10 `pg_stat_statements`, Tempo traces, Pyroscope flamegraphs, log excerpts)
   - Encrypted Backup & DR Results (D1–D4: throughput, dedup ratio, backup-under-load p95 delta, RTO/RPO, negative crypto pass)
   - Ranked Primary/Secondary/Tertiary Root Causes & Prioritized Tuning Roadmap

---

## 8. Verification Checklist

- [ ] `ns: outcometrik-bench` deployed on `compute-node-1` (`hypervisor-1`, Guaranteed QoS + static CPU pin + local NVMe PVC) and `benchmark-worker` spun up on `hypervisor-2` with verified >9 Gbps `vmbr1` throughput.
- [ ] All 4 observability signals live on `observability-node` during `smoke` (Prometheus, Loki, Tempo, Pyroscope).
- [ ] `run-python-benchmarks.sh` and `run-db-benchmark.sh` baselines captured against freshly seeded `outcometrik_perf`.
- [ ] All 5 `k6` scenarios (`smoke`, `load`, `stress`, `spike`, `soak`) executed cleanly with `pg_stat_statements` reset and evidence archived.
- [ ] All 4 Encrypted Backup & DR drills (`D1–D4`) executed and verified on `benchmark-worker` with recorded RTO/RPO.
- [ ] `just bench-down` executed cleanly and Final Capacity & DR Readiness Report published.
