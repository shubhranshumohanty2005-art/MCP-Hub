# MCP Hub — Product & Technical Specification (Stage 0)

**Version:** 1.0.0-draft  
**Status:** Awaiting Stage 0 Approval  
**Repository:** `https://github.com/shubhranshumohanty2005-art/MCP-Hub.git`  
**Target Host Detected:** Windows 11 (PowerShell 5.1), Node `v26.15.1`, pnpm `12.23.0` (`D:\npm-global\pnpm.cmd`), Python `3.14.3` (Docker containers pin Python `3.12`), Docker `29.10.2` / Compose `v5.8.1` (`runc` + seccomp; no gVisor `runsc`).

---

## 1. Purpose & Core Flow
MCP Hub is a self-hosted, free, laptop-runnable security registry, automated scanner, policy enforcement proxy, and monitoring plane for Model Context Protocol (MCP) servers.

```text
Agent (hashed API key)
  → Node MCP Proxy (:4100, Streamable HTTP, auth + drift hash + deterministic policy + approval + audit)
  → Approved MCP Server (stdio ONLY inside Docker SandboxRunner; or approved HTTP upstream)

Ingestion & Review Flow:
Developer imports Git URL / Manifest
  → API (SSRF-safe validation) persists server/version & enqueues BullMQ scan jobs
  → Worker runs static scanners (Semgrep, Trivy, Gitleaks, OSV), capability/poisoning/typosquat/shadowing rules,
    diff engine, and dynamic fuzzing inside SandboxRunner (egress only to logging sinkhole)
  → AI Service embeds, classifies descriptions, tags capabilities, clusters, scores anomalies, explains findings
  → Risk Engine computes explainable 0–100 score (every point traces to a finding)
  → Reviewer / Admin inspects evidence (with hidden Unicode revealed) in React Dashboard and approves or rejects
  → Live tool calls, drift alerts, blocks, and approvals appear in Dashboard (WebSocket) and Grafana
```

## 2. Canonical Enums (Shared Across All Services)

### `Role`
`admin` | `reviewer` | `developer`

| Capability | `developer` | `reviewer` | `admin` |
|---|:---:|:---:|:---:|
| View registry, servers, versions, scans, findings, traces | Yes | Yes | Yes |
| Register / import new server version & trigger scan | Yes | Yes | Yes |
| Use semantic search & RAG assistant | Yes | Yes | Yes |
| Approve / reject / revoke server versions | No | Yes | Yes |
| Resolve human-in-the-loop tool call approvals | No | Yes | Yes |
| Acknowledge / resolve alerts | No | Yes | Yes |
| Verify audit chain & export audit log | Read-only (no export) | Yes | Yes |
| Manage policies | No (read + simulate) | Yes | Yes |
| Manage agents & API keys | Own read | Read | Full CRUD + revoke |
| Manage user roles | No | No | Yes |

### `ServerStatus`
`pending_scan` | `scanning` | `quarantined` | `pending_review` | `approved` | `rejected` | `revoked` | `drift_detected` | `archived`

### `Severity`
`info` | `low` | `medium` | `high` | `critical`

### `Capability`
`read` | `write` | `network` | `destructive`

### `RiskTier`
Score mapping (`0..100`, strictly deterministic from findings):
- `0..9`: `safe`
- `10..29`: `low`
- `30..54`: `medium`
- `55..79`: `high`
- `80..100`: `critical`

### `Decision`
`allow` | `block` | `needs_approval`

### `ApprovalStatus`
`pending` | `approved` | `denied` | `expired`

### `ScanStatus`
`queued` | `running` | `completed` | `failed` | `cancelled`

### `TransportType`
`stdio` | `streamable_http`

### `OwaspLlmCategory` (2025 Edition)
`LLM01:2025` (Prompt Injection) | `LLM02:2025` (Sensitive Info Disclosure) | `LLM03:2025` (Supply Chain) | `LLM04:2025` (Data & Model Poisoning) | `LLM05:2025` (Improper Output Handling) | `LLM06:2025` (Excessive Agency) | `LLM07:2025` (System Prompt Leakage) | `LLM08:2025` (Vector & Embedding Weaknesses) | `LLM09:2025` (Misinformation) | `LLM10:2025` (Unbounded Consumption)

### `FindingCategory`
`sast` | `dependency_vuln` | `container_vuln` | `secret` | `capability` | `poisoning` | `typosquat` | `shadowing` | `sandbox_behavior` | `drift` | `injection`

## 3. Contract Index
All cross-service interfaces are frozen for Stage 1 in:
1. [db.md](file:///D:/PROJECT/MCP%20Hub/mcp-hub/docs/contracts/db.md) — All 12 MongoDB collections, fields, indexes, writer ownership, and hash-chain spec.
2. [openapi.yaml](file:///D:/PROJECT/MCP%20Hub/mcp-hub/docs/contracts/openapi.yaml) — REST API (OpenAPI 3.1) with schemas, errors, pagination, and roles.
3. [ai-openapi.yaml](file:///D:/PROJECT/MCP%20Hub/mcp-hub/docs/contracts/ai-openapi.yaml) — Python AI/ML FastAPI service (OpenAPI 3.1).
4. [queues.md](file:///D:/PROJECT/MCP%20Hub/mcp-hub/docs/contracts/queues.md) — BullMQ queues (`scan.static`, `scan.sandbox`, `scan.diff`), payloads, retries, idempotency.
5. [events.md](file:///D:/PROJECT/MCP%20Hub/mcp-hub/docs/contracts/events.md) — Redis Pub/Sub events relayed over WebSocket.
6. [sandbox-runner.md](file:///D:/PROJECT/MCP%20Hub/mcp-hub/docs/contracts/sandbox-runner.md) — `SandboxRunner` TypeScript interface and container hardening guarantees.

## 4. Built-in Default Policies (Seeded)
1. **Default Deny (`pol-default-deny`):** Priority `1000`, matches everything → `block`.
2. **Finance Agent Network Isolation (`pol-finance-no-network`):** Priority `10`, explicit deny rule — **"no server with network egress may touch the finance agent"** (`agent.tags` includes `finance` OR `agent.name` matches `finance`, AND server capabilities include `network`) → `block`.
3. **Critical Risk Hard Block (`pol-critical-block`):** Priority `20`, `riskTier == critical` → `block`.
4. **Destructive Calls Require Approval (`pol-destructive-approval`):** Priority `30`, capability includes `destructive` → `needs_approval`.
5. **High Risk Requires Approval (`pol-high-approval`):** Priority `40`, `riskTier == high` → `needs_approval`.
6. **Allow Approved Low-Risk Reads (`pol-allow-safe-read`):** Priority `500`, `riskTier in [safe, low]` AND capability subset of `[read]` → `allow`.

Rule evaluation semantics:
- Only `enabled: true` policies are evaluated.
- **Explicit `block` always wins** over `needs_approval` and `allow` regardless of priority number.
- Among non-blocking matches, `needs_approval` wins over `allow`.
- If zero rules match, **default decision is `block`** with `ruleId: "implicit-default-deny"`.
- The seeded `pol-default-deny` rule (empty conditions, priority `1000`) acts as a fallback catch-all so explicit `allow`/`needs_approval` rules still apply, while every other `block` rule enforces absolute deny-wins precedence.
- Every decision records `{ decision, ruleId, ruleName, reason, matchedAt }`.

## 5. Authentication & Authorization Design
- **Human users (Dashboard / API / WS):** Firebase Authentication with two sign-in methods:
  1. **Google Sign-In** (Firebase client SDK popup/redirect → ID token sent to API).
  2. **Email OTP** (custom backend endpoints `POST /api/v1/auth/otp/request` and `POST /api/v1/auth/otp/verify`):
     - CSPRNG 6-digit code (`crypto.randomInt(100000, 1000000)`).
     - Only `HMAC-SHA256(OTP_HMAC_SECRET, email + ":" + code)` stored in Redis with `300s` (5 min) TTL.
     - Max `5` verification attempts (atomic counter; deleted on exhaustion or success).
     - `60s` resend cooldown per email.
     - Rate limits per IP and per email (via Redis sliding/fixed window).
     - Single-use; sent via Nodemailer SMTP.
     - Generic identical `200` response on `/otp/request` whether or not the account exists (prevents email enumeration).
     - On valid OTP, Firebase Admin finds or creates the user, marks `emailVerified: true`, mints a Firebase custom token (`createCustomToken`), and returns it for the client to exchange via `signInWithCustomToken`.
- **Every REST and WebSocket connection** verifies the Firebase ID token via `admin.auth().verifyIdToken(token, true)` (checks revocation).
- **First admin bootstrap:** When a user authenticates and their email matches `ADMIN_EMAIL` (case-insensitive) **AND** `decodedToken.email_verified === true`, their role is promoted to `admin`. Unverified emails are never promoted.
- **AI Agents (Proxy `/mcp`):** Authenticate using `Authorization: Bearer mcphub_ak_<prefix>_<secret>` (or `X-MCP-API-Key`). Keys are generated with 32 bytes CSPRNG, displayed once on creation, stored as `HMAC-SHA256(AGENT_KEY_PEPPER, rawKey)` alongside a short searchable `keyPrefix`, and are immediately revocable.

## 6. Risk Scoring Model (Explainable, Deterministic)
Base score = `0`, capped at `100`. Every single point traces to a `Finding`:
- Severity base points (tunable constants in `packages/risk-engine`):
  - `info`: `0`, `low`: `4`, `medium`: `12`, `high`: `25`, `critical`: `45`
- Category multipliers / caps to prevent noisy single-category inflation while keeping critical findings decisive:
  - One `critical` poisoning / secret-exfiltration / drift / sandbox-escape finding always pushes score >= `45` (two or a `critical` + `high` hits `80+`).
  - Output includes `breakdown: Array<{ findingId, title, category, severity, points, owaspLlm? }>`, `rawSum`, `score` (`Math.min(100, rawSum)`), `riskTier`.

## 7. Execution Stages & Approval Gate
- **Stage 0 (Current):** Complete `docs/SPEC.md`, `ARCHITECTURE.md`, `THREAT_MODEL.md`, `DESIGN_SYSTEM.md`, `AGENTS.md`, `.gitignore`, `.env.example`, and all contracts in `docs/contracts/`. **STOP here for user approval.**
- **Stage 0 (Post-Approval):** Scaffold monorepo foundation (`package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `packages/shared`, `packages/db`, package skeletons, `docker-compose.yml` with healthchecks, health endpoints, ESLint, TypeScript strict check, Vitest/pytest setups, basic CI workflow), verify it runs, commit and push `main`.
- **Stage 1 (Parallel):** Create 5 git worktrees & branches (`feat/api`, `feat/proxy`, `feat/scanner`, `feat/ai`, `feat/web`) and launch 5 parallel subagents.
- **Stage 2 (Orchestrator):** Merge in order (`feat/scanner`, `feat/ai`, `feat/api`, `feat/proxy`, `feat/web`), apply contract requests, wire live services, build `.github/actions/mcp-guard`, finish Prometheus/Grafana/k6/CI, import real MCP servers, write end-to-end demo script, perform clean-clone + security review, update README with measured metrics, commit and push `main`.

## 8. Key Decisions for Approval
1. **API prefix:** `/api/v1` for all REST routes; `/health`, `/ready`, `/metrics` unprefixed.
2. **Firebase custom token exchange:** Client signs in with Google or exchanges the OTP-issued custom token via Firebase Client SDK so **all** authenticated sessions use identical Firebase ID tokens.
3. **Node 26 / Python 3.12:** Host runs Node `v26.15.1` (`D:\npm-global\pnpm.cmd`) and Python `3.14.3`; Docker images will pin `node:22-alpine` (LTS) and `python:3.12-slim` for reproducible dependency wheels.
4. **Sandbox runtime:** Default `runc` with hardened seccomp profile on Windows Docker Desktop; auto-switches to `runsc` only if `gVisor` is detected in Docker runtimes.
5. **LLM model IDs:** Left empty in `.env.example` so no unverified hardcoded model ID fails silently; verified against live provider `/models` endpoints in Stage 1.
6. **Workspace root:** Cloned into `D:\PROJECT\MCP Hub\mcp-hub` so sibling Stage 1 worktrees (`mcp-hub-api`, `mcp-hub-proxy`, `mcp-hub-scanner`, `mcp-hub-ai`, `mcp-hub-web`) sit cleanly alongside it.
