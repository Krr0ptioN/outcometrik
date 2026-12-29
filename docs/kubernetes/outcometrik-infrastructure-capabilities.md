# Outcometrik University Deployment Infrastructure

**Status:** Design and capacity reference  
**Audience:** Outcometrik platform, application, and operations engineers  
**Scope:** One university deployment on the private lab Proxmox/Talos cluster  
**Source repositories:** [`lab-infra`](https://github.com/acibadam-bachelors-computer-engineering/lab-infra) · [`outcometrik`](https://github.com/example-org/outcometrik)  
**Last reviewed:** 2026-12-28

## 1. Executive summary

This cluster can host a production-shaped, single-university Outcometrik deployment with:

- dedicated CPU capacity for web/API, asynchronous workers, and database workloads;
- a 10 Gb/s east-west network for Kubernetes traffic, storage, load generation, and backup transfer;
- NVMe-backed low-latency storage for the application benchmark database and platform telemetry;
- separate PostgreSQL/`pgvector`, Qdrant, Valkey, RustFS S3, NFS, observability, backup, and DR planes;
- GitOps-oriented Kubernetes delivery through Argo CD and declarative Proxmox/Talos provisioning through OpenTofu/Terraform;
- centralized secret synchronization through Infisical;
- GPU capacity for optional AI-assisted workloads, model serving, notebooks, and training;
- cross-host encrypted backup, point-in-time recovery (PITR), and isolated restore testing;
- repeatable smoke, load, stress, spike, soak, backup-under-load, and DR tests.

The cluster is designed for a single university, not for multi-university tenancy or public-cloud scale. It provides strong isolation and recoverability for one deployment, but it is not currently a fully redundant Kubernetes control plane or an automatically failover-capable PostgreSQL cluster. Those are design requirements for the next Outcometrik application phase.

### 1.1 Verified capacity evidence

The Stage 6 report records a cross-host load test from `benchmark-worker` on `hypervisor-2` to a Kubernetes service on `compute-node-1` on `hypervisor-1`:

| Test | Result |
|---|---:|
| Baseline, 30 VUs / 15 seconds | 18,338 requests, **1,221.9 RPS**, 0.00% errors, p95 79.29 ms |
| Concurrent encrypted backup | 21,618 requests, **1,440.2 RPS**, 0.00% errors, p95 60.69 ms |
| Encrypted restore drill | 50,000 / 50,000 rows restored, recorded RPO 0 s, recorded RTO 2 s |
| Backup efficiency | 6.332 MiB input to 1.043 MiB stored, 6.07× compression; incremental run stored 0 B |

These are lab measurements for the tested endpoint and dataset. They are not an Outcometrik production SLO, a guaranteed maximum, or a substitute for testing the complete university dataset and all nine core workflows.

## 1.2 Outcometrik application profile

The current `example-org/outcometrik` repository is an Nx monorepo with a Django REST API, a Next.js web application, shared TypeScript/UI packages, Python domain modules, Docker Compose infrastructure, and a dedicated performance workspace.

| Application area | Repository location | Infrastructure consequence |
|---|---|---|
| Django REST API and migrations | `apps/api/` | one API image, one migration boundary, health endpoint at `/api/health/status` |
| Next.js web application | `apps/web/` | separate web image/deployment or a separately hosted frontend; same-origin API proxy and HTTPS/CSRF configuration |
| Domain modules | `libs/modules/` | keep domain logic inside the API deployment; do not turn each bounded context into a network service prematurely |
| Shared UI/API contracts | `libs/ui/` | frontend build artifact and API SDK contracts are released together |
| PostgreSQL and Valkey | `infra/compose*.yaml` | production Kubernetes needs explicit PostgreSQL/Valkey endpoints and separate broker/cache policy |
| Performance workspace | `performance/`, `apps/observe-perf/` | benchmark runner, isolated `db-perf`, k6, query plans, profiles, CI gates, and experiment records |
| Deployment automation | `.github/workflows/`, `apps/api/Dockerfile` | image build/scanning/promotion should feed Argo CD; migration execution must be serialized |

The application is intentionally a **modular monolith**: PostgreSQL is the shared transaction boundary and internal modules share one Django deployment. The Kubernetes design should preserve that boundary. API, worker, scheduler, and migration jobs should be independently scalable workloads, but the academic domains should not be split into separate services unless a measured bottleneck or ownership boundary justifies it.

The application exposes one intentionally minimal health endpoint, `/api/health/status`, returning `ok` or `unavailable`. Kubernetes should use it for liveness, but Outcometrik should add a separate readiness path that checks the dependencies required to serve traffic without exposing credentials or detailed dependency state.

### 1.3 Latest upstream performance and reliability developments

Repository review was performed on 2026-12-28. The latest `main` commits show a concentrated performance/reliability iteration:

| Latest development | Kubernetes implication |
|---|---|
| Durable asynchronous scoring workflows | run scoring workers as a separate Deployment; scale from queue age and protect scoring from default traffic |
| Durable async grade and roster imports | use an `imports` worker pool with retry-safe/idempotent jobs and bounded concurrency |
| Large report exports moved to durable workers | use a `reports` worker pool; write artifacts to RustFS/S3 and return a polling/download URL |
| Durable async job state and polling API | preserve PostgreSQL job state as the source of truth; do not rely only on Celery result memory |
| Explicit Celery queue topology and Valkey transport policy | deploy queue-specific worker processes for `default`, `scoring`, `imports`, `reports`, and `maintenance` |
| Serialized production migration gate and migration-safety lint | migrations must be a release Job or gated pre-cutover step, never run concurrently in every API replica |
| Performance promotion action and CI regression checks | promote only images whose Python, PostgreSQL, k6, and web bundle gates pass |
| Security exception-information fix | production error responses/logging must remain non-sensitive; retain structured correlation IDs for diagnosis |

The main branch includes recent performance issues around Valkey migration/worker utilization/caching and empirical published-data caching. At review time, the open performance issue titles were:

- `PERF-10` — Valkey migration, Celery worker utilization, safe production DB migrations, and cost-modeled caching;
- `PERF-10.11` — empirical published-data caching with invalidation cost model;
- `PERF-10.12` — Celery/Valkey performance benchmarks and operational gates.

The related `PERF-10.x` work for broker/cache isolation, queue topology, migration safety, async scoring/publication, grade/roster imports, report exports, and migration linting is marked closed in the repository’s issue index. Status can change; the linked GitHub issues remain the source of truth: [PERF-10](https://github.com/example-org/outcometrik/issues/160), [PERF-10.11](https://github.com/example-org/outcometrik/issues/192), and [PERF-10.12](https://github.com/example-org/outcometrik/issues/189).

The application’s own performance workspace provides five SDK-backed k6 scenarios (`smoke`, `load`, `stress`, `spike`, `soak`), deterministic database/query-plan benchmarks, `pg_stat_statements`, OpenTelemetry traces, Grafana dashboards, Pyroscope profiles, Toxiproxy fault profiles, experiment schemas, and CI regression/promotion gates. The infrastructure cluster should run those tests against the Kubernetes-shaped deployment, while retaining the repository’s Compose stack as a developer/reference environment.

## 2. Physical and logical cluster

### 2.1 Hardware and virtualization

The platform consists of two Proxmox VE 9.2.2 hosts and a Raspberry Pi quorum/DNS edge node:

| System | Role | Capacity / placement |
|---|---|---|
| `hypervisor-1` | Proxmox host, CPU compute, GPU, backup | 2× Xeon Gold 6252, 187 GiB RAM, 2× RTX 6000 in Phase A, `fast-ssd`, encrypted `bulk-hdd-1` |
| `hypervisor-2` | Proxmox host, CPU compute, GPU, data, observability | 2× Xeon Gold 6252, 187 GiB RAM, 2× RTX 6000 in Phase A, `fast-ssd`, encrypted `bulk-hdd-2` |
| `network-qdevice` | QDevice, NAT, Split-DNS, Tailscale subnet router | Raspberry Pi 3B, 1 GiB RAM, university Wi-Fi uplink |

The current topology deliberately keeps Outcometrik CPU/SaaS workloads separate from GPU nodes. GPU driver and passthrough changes therefore do not need to restart the general application tier.

### 2.2 Kubernetes nodes

| Kubernetes VM | Host | Primary role | Network |
|---|---|---|---|
| `control-plane-node` | `hypervisor-1` | Kubernetes control plane, etcd, Cilium, Argo CD, Infisical integration, Tailscale integration | `192.0.2.10` on 10G `vmbr1`; `198.51.100.11` egress |
| `compute-node-1` | `hypervisor-1` | Outcometrik/SaaS, CPU notebooks, benchmark SUT | `192.0.2.11`; `198.51.100.12` egress |
| `compute-node-2` | `hypervisor-2` | CPU SaaS capacity, HA placement target, heavy CPU notebooks | `192.0.2.12`; `198.51.100.13` egress |
| `gpu-node-1` | `hypervisor-1` | Phase A: 2× RTX 6000 NVLink pair | `192.0.2.13`; `198.51.100.14` egress |
| `gpu-node-2` | `hypervisor-2` | Phase A: 2× RTX 6000 NVLink pair; Phase B GPU consolidation target | `192.0.2.14`; `198.51.100.15` egress |

All Talos VMs use 10G `vmbr1` as their primary cluster fabric and 1G `vmbr0` for internet egress and management. The 10G network is `192.0.2.0/24`, MTU 9000, over the direct Mellanox link.

**Important availability qualification:** there is one current control-plane VM. The worker tier spans both Proxmox hosts, but Kubernetes API/etcd availability still depends on `control-plane-node`. A future control-plane expansion requires a safe quorum design; the repository explicitly excludes an unsupported three-member etcd layout spread over only two physical hosts.

## 3. What the cluster can provide to Outcometrik

### 3.1 Application and platform capabilities

- Kubernetes namespaces for platform services, application workloads, AI workloads, and benchmark isolation.
- `ClusterIP` services for internal API-to-component traffic and a Cilium-based external exposure path to be finalized.
- Rolling application updates with immutable image tags, startup/readiness/liveness probes, resource requests/limits, PodDisruptionBudgets, and HPA where workload metrics justify it.
- Dedicated ServiceAccounts and namespace-scoped RBAC for application components.
- Default-deny NetworkPolicies with explicit API, worker, database, cache, telemetry, and DNS flows.
- ConfigMaps for non-sensitive configuration and Infisical-backed Secrets for credentials, signing keys, database passwords, and S3 credentials.
- Priority classes separating platform, university application, interactive GPU, and batch workloads.
- Argo CD app-of-apps delivery model and declarative OpenTofu/Terraform provisioning.

### 3.2 Data services

The planned external data plane is `database-node` on `hypervisor-2`:

| Service | Intended Outcometrik use | Backing |
|---|---|---|
| PostgreSQL 17 + `pgvector` | System-of-record relational data, analytics extensions, vector search where appropriate | `fast-ssd/postgres` on NVMe |
| PostgreSQL 16 `db-perf` | Isolated benchmark database for the current load plan | `hypervisor-1` `fast-ssd/k8s-local` through `local-nvme` |
| Qdrant | Embeddings and semantic retrieval | `fast-ssd/qdrant` |
| Valkey | Cache, queue support, rate limiting, Celery-compatible transient state | `fast-ssd/valkey` |
| RustFS S3 | Datasets, exports, MLflow artifacts, checkpoints, backup repositories | mirrored `bulk-hdd-2` |
| NFSv4.2 | Read-only models, datasets, and persistent Jupyter homes | `bulk-hdd-2`, exported only to `192.0.2.0/24` |

The Kubernetes storage classes already describe two different behaviors: `local-nvme` for low-latency node-local benchmark data and `nfs-10g` for shared data. Outcometrik’s authoritative database should not be placed on shared NFS.

### 3.3 Observability and operations

`observability-node` provides the observability plane: Prometheus, Grafana, Loki, Tempo/OpenTelemetry, Pyroscope, Alertmanager, and related exporters. The Outcometrik benchmark design expects the following signals during every test:

- request and infrastructure metrics, including p50/p95/p99, RPS, errors, CPU, memory, I/O, and queue depth;
- structured application, worker, and PostgreSQL logs in Loki;
- distributed traces for Django/DRF and PostgreSQL calls in Tempo;
- Python CPU profiles in Pyroscope;
- PostgreSQL `pg_stat_statements`, `EXPLAIN (ANALYZE, BUFFERS)`, lock, cache, and I/O evidence;
- host, Kubernetes, network, GPU, backup, and quorum alerts in Grafana/Alertmanager.

### 3.4 Backup, recovery, and security boundary

The backup plane is `backup-node` on `hypervisor-1`, backed by mirrored `bulk-hdd-1`. The documented design uses client-side AES-256-GCM encryption, deduplicated/compressed repositories, append-only backup storage, PostgreSQL WAL/PITR, and a separate ephemeral restore worker on `hypervisor-2`.

This provides:

- protection against a single disk failure in each HDD mirror;
- cross-host backup transfer over 10G rather than the captive-portal uplink;
- recovery testing without modifying the live database;
- measurable RPO/RTO, backup throughput, deduplication, and backup-under-load impact;
- a negative crypto test for wrong-key restore and deletion attempts.

It does not by itself provide zero-loss automatic failover. Backup/PITR is a recovery mechanism; synchronous replication and failover are a separate database architecture.

## 4. Recommended Outcometrik Kubernetes model

Outcometrik is a single-university deployment, so the target is logical isolation and operational clarity rather than a large multi-tenant platform.

### 4.1 Namespace layout

| Namespace | Contents | Boundary |
|---|---|---|
| `outcometrik-system` | migrations, shared configuration, application ServiceAccounts, NetworkPolicies, quotas | application control resources only |
| `outcometrik` | production-like API, web, Celery workers, scheduled jobs, internal Services | university application traffic |
| `outcometrik-data` | only if database components are deployed inside Kubernetes; otherwise reserve for data adapters/exporters | database/cache adapters, no public ingress |
| `outcometrik-bench` | isolated benchmark SUT, `db-perf`, Redis/Valkey benchmark instance, exporters | pinned to `compute-node-1`; never mix with production traffic |
| `private-lab-platform` | Argo CD integrations, Cilium/platform services, telemetry agents | cluster platform operators |
| `jupyterhub` | notebook hub and user servers | user compute and research workloads |
| `private-lab-ai` | model serving and GPU workloads | tainted GPU nodes only |

The repository currently declares `private-lab-platform`, `jupyterhub`, `private-lab-ai`, `outcometrik`, and `outcometrik-bench`. The names above are the intended application organization; introducing `outcometrik-system` and splitting production from benchmark resources should be part of the implementation plan, not an assumption about the current cluster.

### 4.2 Workload and Service model

| Component | Kubernetes object | Service | Scaling / resilience intent |
|---|---|---|---|
| API/web | `Deployment` | `ClusterIP`, exposed through the selected Cilium Gateway/Route | minimum two replicas across the two CPU nodes; rolling update, readiness gate, HPA on CPU plus request metrics when available |
| Celery worker | `Deployment` | no public Service | scale independently from API using queue depth and CPU; separate worker pools for exports and critical jobs |
| Scheduler | one `Deployment` replica or `CronJob`-owned jobs | none | enforce singleton behavior with leader election or a database advisory lock |
| Database migrations | `Job` | none | run once per release, idempotent, backoff-limited, never as an always-running sidecar |
| Cache/queue | managed external Valkey first; `StatefulSet` only if explicitly operated in Kubernetes | internal `ClusterIP` | do not treat cache as the source of truth; configure persistence only for queue semantics that require it |
| Database | external PostgreSQL service first; `StatefulSet`/operator only after HA design | internal DNS name | primary/replica topology, WAL archive, health checks, connection pooling, tested failover |
| Export worker | separate `Deployment` or Kueue-managed batch class | none | bounded concurrency, object storage output, retry/idempotency keys |
| Ingress | Cilium Gateway API | TLS listener | private Tailscale/DNS access; no direct public exposure |

All application containers should use immutable image digests or release tags, non-root security contexts, dropped capabilities, read-only root filesystems where compatible, explicit requests/limits, startup/readiness/liveness probes, and dedicated ServiceAccounts with token mounting disabled unless Kubernetes API access is required.

### 4.3 Network flow policy

The intended default is deny-by-default inside each application namespace. The minimum explicit flows are:

```text
Gateway -> outcometrik-api: HTTP/TLS application port
outcometrik-api -> PostgreSQL: database port
outcometrik-api -> Valkey: cache/queue port
outcometrik-api -> Qdrant: only if vector retrieval is used
outcometrik-worker -> PostgreSQL/Valkey/RustFS: job dependencies
outcometrik-* -> DNS: cluster DNS only
outcometrik-* -> observability: metrics/logs/traces as required
outcometrik-bench worker on hypervisor-2 -> benchmark SUT on hypervisor-1: 10G test path
```

Administrative access should remain private through Tailscale and the lab management network. The current network-readiness rules require an inventory of gateway, switch, SSID, DHCP/DNS, management access, and rollback paths before introducing VLAN or firewall changes. This document therefore does not prescribe vendor-specific VLAN, DHCP, NAT, or VPN commands.

## 5. Database replication and fault tolerance design

### 5.1 Current position

The current repository provides a strong backup/PITR design, but the documented Outcometrik path is not yet a replicated database service with automatic failover. The principal data service is described as PostgreSQL on `database-node`; the benchmark database is deliberately isolated and local to `compute-node-1`.

Current recovery strengths:

- cross-host encrypted backups;
- WAL/PITR and cold restore testing;
- separate restore sandbox;
- mirrored HDD backup/data pools;
- observed backup-under-load test with no measured p95 regression in the tested run.

Current availability gaps:

- `database-node` is one data-plane LXC, so a host, LXC, or service failure affects the primary data endpoint;
- no documented synchronous PostgreSQL replica or automatic primary election is active for Outcometrik;
- Qdrant and Valkey also require an explicit replica/failover policy if their loss is not acceptable;
- the current Kubernetes control plane is single-VM;
- the current benchmark manifests contain the benchmark namespace declaration, but the complete Outcometrik application manifests are still a design/build deliverable.

### 5.2 Recommended production-grade progression

For a single university, use staged resilience rather than adding a heavyweight operator without a clear recovery owner:

1. **Stage A — application resilience:** two API replicas on different CPU nodes, at least two worker replicas, PDBs, topology spread, probes, resource quotas, and idempotent jobs.
2. **Stage B — database recoverability:** PostgreSQL WAL archiving, daily base backup, frequent restore verification, connection pooling, and a documented manual promotion runbook.
3. **Stage C — database HA:** a supported PostgreSQL HA solution with one primary and at least one replica on the opposite Proxmox host, synchronous or carefully bounded asynchronous replication according to the university RPO, fencing, promotion policy, and split-brain prevention.
4. **Stage D — dependency resilience:** replicated Valkey where queue durability requires it, Qdrant replication or rebuild-from-source policy, and RustFS/object-storage replication appropriate to export and artifact criticality.
5. **Stage E — failure exercises:** node drain, API replica loss, worker loss, cache loss, database restart, replica promotion, network partition, storage-full, and restore-under-load tests.

For this two-host topology, automatic database failover must not be enabled until fencing and quorum behavior are proven. A two-member database cluster without a third witness or an equivalent fencing mechanism can create a split-brain or unavailable-on-partition trade-off.

## 6. Scalability model

Outcometrik should scale along independent bottleneck axes:

| Axis | First scaling control | Evidence to watch |
|---|---|---|
| HTTP/API | API replicas, Gunicorn worker/thread count, HPA | p95/p99, CPU saturation, listen queue, 5xx |
| Background jobs | Celery worker pools and queue-specific concurrency | queue age, task retries, worker CPU/memory |
| Database | query/index optimization, PgBouncer, vertical NVMe capacity, then read replicas | `pg_stat_statements`, locks, connections, WAL and I/O latency |
| Cache | Valkey memory/eviction policy and replica plan | hit ratio, evictions, blocked clients, queue depth |
| Search/vector | Qdrant collection/index sizing and replication | query latency, RAM, segment build time |
| Files/exports | RustFS capacity, export workers, object lifecycle | object-store latency, worker backlog, disk usage |
| AI-assisted features | GPU scheduling, model cache, request queue | GPU utilization/VRAM, thermal/power, inference p95 |

The existing benchmark plan provides five scenarios: smoke, load, stress, spike, and soak. Stress is the capacity-finding test; soak detects leaks, connection exhaustion, autovacuum lag, and WAL/disk degradation. Each production change should be validated against the university’s seeded dataset and the nine core workflow latency budgets in Outcometrik’s `performance/thresholds/targets.json`.

## 7. Failure domains and expected behavior

| Failure | What the current platform can do | Required Outcometrik behavior |
|---|---|---|
| One API pod | Deployment replaces it; Service removes it when unready | no user-visible outage with two replicas |
| One CPU worker VM | second CPU VM is available as a placement target | replicas must be spread; jobs must be retry-safe |
| One GPU VM | other GPU VM can serve a reduced AI capacity | AI features must degrade gracefully; core university workflows remain CPU-capable |
| One Proxmox host | cluster can preserve services placed on the peer only if capacity and recovery automation permit | define which services are essential and test failover; current design is not blanket zero-downtime host HA |
| One HDD in a bulk mirror | ZFS mirror continues; replace and scrub | monitor degraded pool and restore from backup if needed |
| Data LXC/service failure | PITR/cold restore path exists | manual or engineered promotion is required; no automatic DB failover is currently claimed |
| 10G link failure | 1G management/egress paths remain for recovery; bulk performance degrades | do not assume 1G can sustain benchmark or model-transfer targets |
| `network-qdevice` failure | direct host management paths must remain available; quorum/DNS/NAT may be affected | keep Tailscale/console recovery and avoid public admin exposure |

## 8. Delivery and operational contract

- Proxmox VMs, LXCs, disks, NICs, GPU passthrough, and backup jobs are managed declaratively under `cluster/provision/`.
- Kubernetes resources are delivered through GitOps/Argo CD; avoid ad-hoc live edits.
- Download a container image or large artifact once, then replicate over 10G or shared storage.
- Keep credentials in Infisical or a compatible secret manager; never commit plaintext secrets.
- Roll out GPU changes on one host at a time, `hypervisor-2` before `hypervisor-1`, and verify NVLink topology before touching the peer.
- Preserve Tailscale SSH to `network-qdevice`, `hypervisor-1`, and `hypervisor-2`; never reboot both Xeon hosts together.
- Update `docs/rollout-state.md` after each infrastructure milestone.
- Before a customer-facing deployment, record the rollout target, validation checks, rollback command, and monitoring owner.

## 9. Recommended implementation backlog

1. Build the complete Outcometrik `outcometrik` namespace manifests: API, worker, scheduler, migration Job, Services, configuration, secrets, probes, resources, PDB, and NetworkPolicies.
2. Keep `outcometrik-bench` separate and complete its benchmark-only manifests; never use benchmark PostgreSQL as production data.
3. Choose and document the external database HA owner: managed PostgreSQL service, a supported PostgreSQL operator, or a deliberately operated host-level cluster.
4. Add PgBouncer or equivalent connection pooling before high-concurrency production tests.
5. Define the Cilium Gateway/HTTPRoute and private DNS/Tailscale exposure model.
6. Add resource quotas and LimitRanges for application and benchmark namespaces.
7. Add topology spread and node affinity so API/worker replicas cross `hypervisor-1`/`hypervisor-2` where practical.
8. Validate Kubernetes manifests with `kubectl kustomize`, then run rollout, readiness, RBAC, NetworkPolicy, and storage checks in a non-production gate.
9. Execute the full Outcometrik load ladder and publish a capacity report containing maximum sustainable VUs, RPS, p95/p99, bottleneck evidence, and verified RTO/RPO.
10. Update this document after each measured change; distinguish measured results from design targets.

## 10. Source documents

- [Outcometrik repository](https://github.com/example-org/outcometrik)
- [Outcometrik performance workspace](https://github.com/example-org/outcometrik/tree/main/performance)
- [Outcometrik issue tracker](https://github.com/example-org/outcometrik/issues)
- [Outcometrik latest commits](https://github.com/example-org/outcometrik/commits/main/)
- [Unified infrastructure architecture and plan](architecture-and-plan.md)
- [Outcometrik performance, load testing, and encrypted DR plan](outcometrik-benchmark-plan.md)
- [Stage 6 cross-host load and encrypted DR report](reports/stage6-dr-and-load-report-2026-12-27.md)
- [Storage architecture](storage-architecture.md)
- [Kubernetes hardening and GitOps plan](plans/kubernetes-hardening-gitops-plan.md)
- [Current rollout state](rollout-state.md)

