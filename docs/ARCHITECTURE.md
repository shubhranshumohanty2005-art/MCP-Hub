# MCP Hub Architecture

## 1. High-Level Data & Control Flow

```mermaid
flowchart LR
    Agent["AI Agent (API Key)"] -->|"Streamable HTTP /mcp"| Proxy["apps/proxy (:4100)"]
    Proxy -->|"Policy + Hash Check"| PE["packages/policy-engine"]
    Proxy -->|"Anomaly Score"| AI["services/ai (:8000)"]
    Proxy -->|"stdio via SandboxRunner"| SB["Docker Sandbox (non-root, seccomp)"]
    Proxy -->|"HTTP Upstream"| ExtHTTP["Approved HTTP MCP Server"]
    SB -.->|"Egress ONLY"| Sinkhole["infra/sinkhole"]

    User["Browser / Security Team"] -->|"HTTPS / WS"| Web["apps/web (:5173)"]
    Web -->|"REST + Firebase ID Token"| API["apps/api (:4000)"]
    Web <-->|"WebSocket /ws"| API

    API -->|"Enqueue Scan"| Redis[("Redis (:6379) / BullMQ")]
    Redis --> Worker["apps/worker"]
    Worker -->|"Static + Poison + Diff"| RE["packages/risk-engine"]
    Worker -->|"Dynamic Fuzz"| SB
    Worker -->|"Classify / Embed / Cluster"| AI

    AI --> Qdrant[("Qdrant (:6333)")]
    AI --> MLflow[("MLflow (:5000)")]
    AI -.->|"No Tools, Delimited"| LLM["NVIDIA NIM / Groq API"]

    API --> Mongo[("MongoDB (:27017)")]
    Proxy --> Mongo
    Worker --> Mongo
    Proxy -->|"Publish Events"| Redis
    Worker -->|"Publish Events"| Redis
    API -->|"Subscribe & Relay"| Redis

    Prom["Prometheus (:9090)"] --> API
    Prom --> Proxy
    Prom --> AI
    Grafana["Grafana (:3000)"] --> Prom
```

## 2. Monorepo Structure & Package Responsibilities

- `packages/shared`: Zero-I/O TypeScript package. Canonical Zod schemas, enums, TypeScript types, error envelopes, OWASP LLM Top 10 metadata, and canonical SHA-256 **tool-definition hashing** (`hashToolDefinition`, `canonicalizeJson`).
- `packages/db`: Mongoose connection helper, schema definitions, indexes, repository/model exports for all 12 collections, and hash-chain helper for `audit_log`.
- `packages/policy-engine`: Deterministic, pure policy evaluator (`evaluatePolicy`). Evaluates agent, server, tool, capabilities, argument patterns, and risk tier. Deny wins; default deny; returns `{ decision, ruleId, ruleName, reason }`.
- `packages/risk-engine`: Pure risk scorer (`computeRiskScore`). Produces `0..100` score and `RiskTier` where **every point traces directly to a finding ID and weight**.
- `packages/sandbox-runner`: Concrete Docker implementation of the `SandboxRunner` contract (`docs/contracts/sandbox-runner.md`) with seccomp, cap-drop, RO rootfs, limits, canary injection, sinkhole network, optional gVisor auto-detect, and guaranteed cleanup.
- `apps/api`: Express REST API + Firebase Auth (Google + custom Email OTP via Redis HMAC + Nodemailer) + SSRF-safe server import + RBAC + WebSocket relay (`redis pub/sub -> ws`) + `/metrics`.
- `apps/proxy`: MCP Streamable HTTP gateway using `@modelcontextprotocol/sdk`. Authenticates agents via hashed API keys, verifies live tool hashes against approved hashes, runs policy engine, checks human approvals, rate/size limits, secret redaction, result injection screening, anomaly scoring, and writes hash-chained `audit_log` + `tool_calls`.
- `apps/worker`: BullMQ workers for `scan.static`, `scan.sandbox`, and `scan.diff`. Runs Semgrep, Trivy, Gitleaks, OSV-Scanner, capability extraction, poisoning/typosquat/shadowing rules, AI classifier/embedder, sandbox fuzzing, and version diffing.
- `apps/web`: React 18/19 + Vite + Tailwind + React Flow + TanStack Query + Recharts console. Uses API client generated from `docs/contracts/openapi.yaml`.
- `services/ai`: Python 3.12 FastAPI service. Hosts `sentence-transformers` (`all-MiniLM-L6-v2`, 384-dim), Qdrant vector search, DistilBERT description poisoning classifier (with TF-IDF/regex baselines & MLflow tracking), sequence/argument anomaly detector, server clustering, and RAG assistant + explainer using NVIDIA/Groq OpenAI-compatible APIs.
- `demo-servers`: 5 harmless test servers (`benign`, `poisoned-description`, `rug-pull`, `shadowing`, `exfiltration`) with expected finding manifests.
- `infra`: Seccomp profile, logging sinkhole service, Prometheus scrape config, Grafana provisioned dashboards, k6 proxy load tests, Dockerfiles.

## 3. Canonical Tool-Definition Hashing (Rug-Pull Defense)
Both `apps/worker` (at scan/approval time) and `apps/proxy` (at every `tools/list` and `tools/call`) compute hashes using the single shared helper in `packages/shared`:

```ts
// Canonical payload excludes volatile/non-behavioral keys
const canonicalObj = {
  name: tool.name,
  description: tool.description ?? "",
  inputSchema: sortObjectKeysDeep(tool.inputSchema ?? {}),
  ...(tool.outputSchema ? { outputSchema: sortObjectKeysDeep(tool.outputSchema) } : {}),
};
// SHA-256 hex digest with "sha256:" prefix over UTF-8 compact JSON
const toolHash = `sha256:${sha256Hex(JSON.stringify(canonicalObj))}`;
```

- **Server-level bundle hash:** `sha256:` over the JSON array of `{ name, toolHash }` sorted lexicographically by `name`.
- Any single-character change (including an invisible Unicode character or schema property change) changes `toolHash`, causing the proxy to **immediately block, revoke approval, raise an alert, and emit `drift.detected`**.

## 4. Service Port Matrix (All Host Bindings `127.0.0.1`)
| Service | Port | Protocol | Health Endpoint |
|---|---|---|---|
| `web` | `5173` | HTTP | `GET /` |
| `api` | `4000` | HTTP / WS | `GET /health`, `GET /ready` |
| `proxy` | `4100` | HTTP (MCP) | `GET /health`, `GET /ready` |
| `ai` | `8000` | HTTP | `GET /health`, `GET /ready` |
| `mongo` | `27017` | Wire | `mongosh ping` |
| `redis` | `6379` | RESP | `redis-cli ping` |
| `qdrant` | `6333` | HTTP | `GET /readyz` |
| `mlflow` | `5000` | HTTP | `GET /health` |
| `prometheus` | `9090` | HTTP | `GET /-/healthy` |
| `grafana` | `3000` | HTTP | `GET /api/health` |

## 5. Failure & Degradation Strategy
| Dependency Down | `apps/proxy` Behavior | `apps/api` Behavior | `apps/worker` Behavior |
|---|---|---|---|
| MongoDB | **Fail closed** (block all calls, HTTP 503) | Return 503 on DB routes, `/ready` fails | Retry job with backoff |
| Redis | **Fail closed** for rate-limit/approval/revocation check; block | OTP & WS degrade cleanly, `/ready` fails | Queue paused |
| Policy Engine error | **Fail closed** (`block`) | N/A | N/A |
| Hash check error | **Fail closed** (`block`) | N/A | Mark scan failed |
| AI Anomaly service | **Degrade safely:** require `needs_approval` for `write`, `network`, `destructive`; allow policy-permitted `read` | Semantic search falls back to keyword; explain/assistant return 503 with clear notice | Static scan completes with `classifier_unavailable` warning finding (severity `info`) |
| LLM Provider (NVIDIA/Groq) | Never on proxy hot path | Assistant returns degraded error | Explainer skipped/queued |
