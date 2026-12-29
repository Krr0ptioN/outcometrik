# Outcometrik Capacity, Functionality, Scalability & Resilience Report

**Run ID:** `20261229-verified`  
**Target Stack:** `https://app.example.invalid` (Caddy HTTPS → Next.js Web → Argo Rollouts `outcometrik-api` → PG17 + Split Valkey)  
**Load Driver:** Ephemeral `benchmark-worker` (`hypervisor-2`, `192.0.2.22`) — zero SUT contention, destroyed post-run  
**Live Grafana Dashboards:**
- General Operations & Active Load: `https://observability.example.invalid/d/outcometrik-general-ops`
- Benchmark & Load Testing: `https://observability.example.invalid/d/outcometrik-observability`

---

## 1. Executive Capability Verdict

![Executive Capability Scorecard](./figures/outcometrik/fig6_capability_scorecard.svg)

- **Measured Peak Capacity:** **331.2 RPS** at **65 concurrent VUs** across authenticated multi-workflow academic traffic (full TLS + Next.js SSR/proxy + Django/DRF + PostgreSQL 17 + Valkey).
- **Horizontal Scaling (`1` → `2` Replicas across `hypervisor-1` + `hypervisor-2`):** Throughput changed by **+84.2%** (`152.95 ± 0.53` → `281.74 ± 20.22 RPS`), with p95 latency **+43.9%** faster (`273.57 ms` → `153.51 ms`, Welch *p* = `0.00e+00`, Mann-Whitney *p* = `0.00e+00`, Cliff's δ = `0.5878`).
- **Data-Plane Efficiency (`database-node` PG17):** **100.00%** buffer cache hit ratio across **1,686,820** committed transactions, **0** deadlocks, **0** temp disk spills, and **0** dead outbox messages.

---

## 2. Capacity Envelope & Progressive Load Ladder

| Scenario | Total Requests | Mean RPS | p50 (ms) | p95 (ms) | p99 (ms) | Error Rate | Loki Error Lines |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Smoke (2 VUs / 20s)** | 789 | 36.7 | 23.7 | 43.0 | 49.4 | 0.0% | 0 |
| **Load (20 VUs Steady)** | 15,349 | 200.7 | 25.2 | 71.8 | 103.8 | 0.03% | 8 |
| **Stress (5 → 100 VUs)** | 33,036 | 251.4 | 83.2 | 411.6 | 696.9 | 0.09% | 60 |
| **Spike (5 → 80 → 5 VUs)** | 16,621 | 192.5 | 107.5 | 427.6 | 527.8 | 0.1% | 32 |
| **Soak (20 VUs / 3m)** | 59,648 | 282.4 | 28.6 | 92.7 | 130.7 | 0.05% | 60 |

![Capacity Envelope & Knee-of-Curve](./figures/outcometrik/fig1_capacity_knee.svg)

---

## 3. Functional Capability & Workflow SLO Headroom (`targets.json`)

| Academic Workflow | Measured p50 (ms) | Measured p95 (ms) | Measured p99 (ms) | `targets.json` p95 Budget (ms) | Headroom | Gate |
| :--- | ---: | ---: | ---: | ---: | ---: | :---: |
| **Offerings (Staff)** | 16.5 | 52.3 | 80.3 | 300 | +82.6% | **PASS** |
| **Gradebook Full** | 23.5 | 65.1 | 99.5 | 263 | +75.3% | **PASS** |
| **Publications (Staff)** | 30.2 | 72.4 | 104.4 | 19 | -281.0% | **OVER** |
| **Publications (Student)** | 30.2 | 78.9 | 104.3 | 300 | +73.7% | **PASS** |
| **Student Evidence** | 33.9 | 78.4 | 104.7 | 34 | -130.6% | **OVER** |
| **Cohort Analytics** | 35.2 | 80.0 | 114.8 | 23 | -248.0% | **OVER** |
| **Analytics Trends** | 47.2 | 99.9 | 140.1 | 72 | -38.7% | **OVER** |

![Workflow SLO Headroom](./figures/outcometrik/fig2_workflow_slo_headroom.svg)

---

## 4. Statistical Horizontal Scalability Proof (`1` vs. `2` Replicas)

Repeated constant-concurrency study (`25 VUs`, `30s` per trial, `N = 3` trials per arm; `14,741` vs `26,793` individual HTTP latency observations):

| Configuration | Samples (n) | Mean RPS (±1 SD) | Median Latency (95% Bootstrap CI) | p95 Latency (ms) |
| :--- | ---: | ---: | ---: | ---: |
| **1 API Replica (Single Host)** | 14,741 | 152.95 ± 0.53 | 115.76 ms (`[114.54, 117.03]`) | 273.57 |
| **2 API Replicas (`hypervisor-1` + `hypervisor-2`)** | 26,793 | 281.74 ± 20.22 | 40.87 ms (`[40.31, 41.46]`) | 153.51 |

- **Welch's *t*-test:** `t = 97.296`, `p = 0.000e+00`
- **Mann-Whitney *U* test:** `p = 0.000e+00`
- **Cliff's δ effect size:** `δ = 0.5878`

![Scalability A/B Stats](./figures/outcometrik/fig3_scalability_ab_stats.svg)

---

## 5. Resilience & Fault-Tolerance Chaos Drills (`R1–R4`)

| Chaos Drill | Active Load Reqs | Mean RPS | p50 (ms) | p95 (ms) | Error Rate | Automated TTR | Observed Behavior |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| **R1: API Pod Kill (1 of 2 Killed)** | 9,172 | 178.0 | 24.0 | 56.8 | 0.022% | 6.6 s | Force-killed `outcometrik-api-6c4985dbfb-2hskc`; controller self-healed |
| **R2: Valkey Cache Outage (FailOpen)** | 9,522 | 185.0 | 23.1 | 50.7 | 0.021% | 7.4 s | `valkey-cache` scaled to 0 for 20s; `FailOpenValkeyCache` preserved service |
| **R3: Celery Worker Kill & Outbox** | 9,658 | 187.5 | 22.8 | 46.5 | 0.0% | 1.8 s | Force-killed `outcometrik-worker-74f665c959-8z4gr`; controller self-healed |
| **R4: Argo Rollouts Blue/Green Cutover** | 9,962 | 193.9 | 21.9 | 41.6 | 0.0% | 17.2 s | Argo Rollouts `AnalysisRun` `outcometrik-api-868558446c-3-pre` → `Successful` |

![Resilience Chaos Timeline](./figures/outcometrik/fig4_resilience_fault_timeline.svg)

---

## 6. Infrastructure Saturation & PostgreSQL 17 Telemetry

- **Buffer Cache Hit Ratio:** `100.00%`
- **Transactions Committed / Rolled Back (Suite Delta):** `1,686,820` / `65`
- **Deadlocks / Temp Disk Spills:** `0` / `0`
- **Database Footprint:** `17.4 MiB`
- **Durable Outbox (`jobs_outboxmessage`):** total=`0`, pending=`0`, dead=`0`

![Infrastructure & PG17 Telemetry](./figures/outcometrik/fig5_system_telemetry_pg17.svg)

---

## 7. Artifacts, Live Observability & Teardown

- **Raw Telemetry Archive:** `docs/reports/data/outcometrik/20261229-verified/`
- **Live General Operations Dashboard:** `https://observability.example.invalid/d/outcometrik-general-ops`
- **Live Benchmark Dashboard:** `https://observability.example.invalid/d/outcometrik-observability`
- **Complete Temporary Deployment Teardown:** `just outcometrik-destroy --yes`

---

## 8. Phase 2 — Multi-Point Horizontal Scalability Curve (`1` → `2` → `4` Replicas @ 40 VUs)

Constant-concurrency horizontal scaling study across `compute-node-1` (`hypervisor-1`) and `compute-node-2` (`hypervisor-2`) at `40 VUs` (`N = 3` trials per point):

| API Replicas | Mean RPS (±1 SD) | Speedup vs. 1× | Scaling Efficiency | Mean p50 (ms) | Mean p95 (ms) | Mean Error Rate |
| :---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **1** | 146.8 ± 1.9 | 1.00× | 100.0% | 214.2 | 466.4 | 0.198% |
| **2** | 293.4 ± 9.7 | 2.00× | 100.0% | 87.4 | 227.5 | 0.096% |
| **4** | 517.3 ± 14.2 | 3.52× | 88.0% | 34.6 | 109.6 | 0.031% |

![Multi-Point USL Scalability Curve](./figures/outcometrik/fig7_usl_1_2_4_scaling.svg)

---

## 9. Phase 2 — Complete 6-Drill Resilience & Node-Failure Matrix (`R1–R6`)

Includes **`R5` Live Compute Node Drain (`kubectl drain compute-node-1`)** and **`R6` `valkey-broker` Force-Kill** under active 10-VU authenticated traffic:

| Drill | Active Load Reqs | Mean RPS | p50 (ms) | p95 (ms) | Error Rate | Automated TTR |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **R1: API Pod Kill** | 9,172 | 178.0 | 24.0 | 56.8 | 0.022% | 6.6 s |
| **R2: Valkey Cache Outage** | 9,522 | 185.0 | 23.1 | 50.7 | 0.021% | 7.4 s |
| **R3: Celery Worker Kill** | 9,658 | 187.5 | 22.8 | 46.5 | 0.0% | 1.8 s |
| **R4: Argo Blue/Green** | 9,962 | 193.9 | 21.9 | 41.6 | 0.0% | 17.2 s |
| **R5: Live Node Drain (hypervisor-1)** | 10,526 | 186.3 | 22.6 | 50.3 | 0.029% | 12.5 s |
| **R6: Valkey Broker Kill** | 8,789 | 189.0 | 22.2 | 46.0 | 0.011% | 7.7 s |

![Complete 6-Drill Resilience Matrix](./figures/outcometrik/fig8_extended_chaos_node_drain.svg)

---

## 10. Phase 2 — Live Async Outbox Durability (`A1`) & Outcometrik Encrypted DR (`D1–D4`)

| Verification Gate | Measured Result | Verdict |
| :--- | :--- | :---: |
| **A1 — Async Scoring + Mid-Flight Worker Kill** | `1/1` unique idempotent job succeeded (`3` concurrent submissions deduplicated) after force-killing `outcometrik-worker-74f665c959-9txsf` (worker TTR `1.18s`); PG17 `jobs_outboxmessage` dead=`0` | **PASS** |
| **D1 — Live Outcometrik AES-256 Backup & Dedup** | `6.01 MiB` SQL → `0.00 MiB` stored (**4994.68× compression**) in `698ms`; incremental added `366 B` | **PASS** |
| **D2 — Encrypted Backup-Under-Load (20 VUs)** | **272.0 RPS**, p50 `34.5ms`, p95 `98.7ms`, error rate `0.035%` (backup wall `0.9s`) | **PASS** |
| **D3 — Cold Encrypted PG17 Restore (RTO / RPO)** | Restored into isolated PG17 on `benchmark-worker` in **RTO = `2.17 s`** (**RPO = `0 s`**), 100% row parity (`{'auth_user': 48, 'academic_grade': 504, 'academic_enrollment': 231, 'jobs_job': 1, 'jobs_outboxmessage': 1}`) | **PASS** |
| **D4 — Crypto & Ransomware Protection** | Wrong decryption key rejected: `True`; append-only `restic forget` `HTTP 403 Forbidden`: `True` | **PASS** |

![Outcometrik Live DR & Async Durability](./figures/outcometrik/fig9_outcometrik_dr_async.svg)
