# MCP Hub

[![CI](https://github.com/shubhranshumohanty2005-art/MCP-Hub/actions/workflows/ci.yml/badge.svg)](https://github.com/shubhranshumohanty2005-art/MCP-Hub/actions/workflows/ci.yml)
[![CodeQL](https://github.com/shubhranshumohanty2005-art/MCP-Hub/actions/workflows/codeql.yml/badge.svg)](https://github.com/shubhranshumohanty2005-art/MCP-Hub/actions/workflows/codeql.yml)
[![Release](https://github.com/shubhranshumohanty2005-art/MCP-Hub/actions/workflows/release.yml/badge.svg)](https://github.com/shubhranshumohanty2005-art/MCP-Hub/actions/workflows/release.yml)
[![Latest Release](https://img.shields.io/github/v/release/shubhranshumohanty2005-art/MCP-Hub)](https://github.com/shubhranshumohanty2005-art/MCP-Hub/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A self-hosted, free, laptop-runnable **security registry, scanner, policy-enforcing MCP proxy, and monitoring plane** for Model Context Protocol (MCP) servers.

## Architecture

```mermaid
flowchart LR
    Agent["AI Agent (hashed API key)"] -->|"Streamable HTTP /mcp"| Proxy["apps/proxy (:4100)"]
    Proxy --> Policy["packages/policy-engine (deny-wins, default-deny)"]
    Proxy -->|"Live SHA-256 hash check"| Mongo["MongoDB (:27017) + Hash-Chained Audit Log"]
    Proxy -->|"SandboxRunner (stdio)"| Sandbox["Hardened Docker Sandbox"]
    Sandbox -->|"internal: true network"| Sinkhole["infra/sinkhole (canary capture)"]

    Browser["Security Team (Browser)"] --> Web["apps/web (:5173)"]
    Web -->|"REST + WebSocket /ws"| API["apps/api (:4000)"]
    API --> Mongo
    API --> Redis["Redis (:6379) / BullMQ"]
    Redis --> Worker["apps/worker (:4200)"]
    Worker --> Scanners["Gitleaks, Trivy, OSV, Semgrep + 4 built-in"]
    Worker --> Sandbox
    Worker --> AI["services/ai (:8000)"]
    Proxy -->|"anomaly / classification"| AI
    AI --> Qdrant["Qdrant (:6333)"]
    AI --> MLflow["MLflow (:5000)"]

    Prom["Prometheus (:9090)"] -->|"scrape"| API
    Prom -->|"scrape"| Proxy
    Prom -->|"scrape"| Worker
    Prom -->|"scrape"| AI
    Grafana["Grafana (:3000)"] --> Prom
```

## Console Screenshots (Demo Data)

> **Important:** All screenshots below show **synthetic demo data** captured from Playwright E2E test fixtures rendered in the compiled React console (`apps/web/public/screenshots/`). They contain **zero live credentials or customer data**.

| Security Dashboard (Demo Data) | MCP Server Registry (Demo Data) | Server Detail & Findings (Demo Data) |
| :---: | :---: | :---: |
| ![Security Dashboard — demo data](apps/web/public/screenshots/dashboard.png) | ![MCP Server Registry — demo data](apps/web/public/screenshots/registry.png) | ![Server Detail and Findings — demo data](apps/web/public/screenshots/server-detail.png) |

| Permission Graph (Demo Data) | Policy Engine (Demo Data) | Human Approval Queue (Demo Data) |
| :---: | :---: | :---: |
| ![Permission Graph — demo data](apps/web/public/screenshots/graph.png) | ![Policy Engine — demo data](apps/web/public/screenshots/policies.png) | ![Human Approval Queue — demo data](apps/web/public/screenshots/approvals.png) |

| Traces & Audit Log (Demo Data) | Security Assistant (Demo Data) | Settings (Demo Data) |
| :---: | :---: | :---: |
| ![Traces and Audit Log — demo data](apps/web/public/screenshots/traces.png) | ![Security Assistant — demo data](apps/web/public/screenshots/assistant.png) | ![Settings — demo data](apps/web/public/screenshots/settings.png) |

## Quick Start (Docker Desktop Only)

No local Node.js, pnpm, or Python installation is required.

### Windows 11 (`run.bat`)

1. Clone the repository and copy `.env.example` to `.env` (or double-click `run.bat` to create `.env` automatically and open it in Notepad).
2. Fill in the required environment variables in `.env` (never commit `.env`).
3. Run:
   - `run.bat` or `run.bat start` — verify required `.env` variable names (values never printed), check host ports via `scripts/check-ports.ps1`, download/verify the pinned `model-v1.0.0` DistilBERT release asset, build and start all 12 containers, wait for healthchecks (240s timeout), and open `http://localhost:5173`.
   - `run.bat stop` — stop all services (`docker compose down`).
   - `run.bat logs [service]` — tail service logs.
   - `run.bat test` — run containerized `pytest` and `/ready` checks across `api`, `proxy`, `worker`, and `ai`.

### macOS / Linux (Docker Compose)

```sh
cp .env.example .env
# Edit .env with your local values (never commit .env)
docker compose up -d --build
```

### Pinned Model Asset Verification (`model-v1.0.0`)

`run.bat` and `services/ai/Dockerfile` download the pinned `model-v1.0.0` DistilBERT release asset and verify its integrity against:

```text
SHA-256: 2c808ef47d313cc8ebe7d7279ae8f0e03b3f470af1f0ab74e91357aeb43c9780
```

If the archive is missing or the SHA-256 digest does not match, setup/build fails explicitly rather than silently falling back or loading an unverified model.

### Default Local Ports (`127.0.0.1` Only)

All host port bindings use `127.0.0.1` by default:

| Service | Default Port | Override Env Var |
| --- | ---: | --- |
| Web (`apps/web`) | `5173` | `WEB_PORT` |
| API (`apps/api`) | `4000` | `API_PORT` |
| Proxy (`apps/proxy`) | `4100` | `PROXY_PORT` |
| AI Service (`services/ai`) | `8000` | `AI_PORT` |
| MongoDB | `27017` | `MONGO_PORT` |
| Redis | `6379` | `REDIS_PORT` |
| Qdrant | `6333` | `QDRANT_PORT` |
| MLflow | `5000` | `MLFLOW_PORT` |
| Prometheus | `9090` | `PROMETHEUS_PORT` |
| Grafana | `3000` | `GRAFANA_PORT` |

> **MongoDB Atlas or Local Mongo:** Set `MONGO_URI` in `.env` to use MongoDB Atlas; otherwise `docker-compose.yml` uses the bundled `mongo:7.0` container.

## Firebase Console Setup (Required for Human Sign-In)

See [apps/api/FIREBASE_SETUP.md](apps/api/FIREBASE_SETUP.md):

1. Enable **Google** and **Email/Password** in **Authentication → Sign-in method**.
2. Add `localhost` (and `127.0.0.1` if used) in **Authentication → Settings → Authorized domains**.
3. Copy the Web App public config into `VITE_FIREBASE_*` in `.env`. The published web image (`run.bat release`) reads these values at container start through `apps/web/runtime-server.mjs`, so it can be reconfigured without rebuilding.
4. Generate a Service Account private key and fill `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` in `.env` (never commit the JSON file).
5. Set `ADMIN_EMAIL` (promoted to `admin` **only** when `email_verified === true`) and `SMTP_*` for Nodemailer Email OTP.

## End-to-End Demo & Demo Servers

Run against the live Compose stack to scan `demo-servers/poisoned-description`, verify the live proxy blocks unauthenticated and quarantined calls, verify the SHA-256 audit hash chain, and request a cited AI explanation:

```powershell
docker compose run --rm --no-deps `
  -e DEMO_API_URL=http://api:4000 `
  -e DEMO_PROXY_URL=http://proxy:4100 `
  -e DEMO_AI_URL=http://ai:8000 `
  -v "${PWD}\scripts:/app/scripts:ro" `
  worker node /app/scripts/demo-e2e.mjs
```

Five harmless synthetic demo servers live under `demo-servers/`: `benign`, `poisoned-description`, `rug-pull` (`v1/` + `v2/`), `shadowing`, and `exfiltration` (posts synthetic `CANARY_MCPHUB_*` tokens only to `infra/sinkhole`).

## `.github/actions/mcp-guard` (PR Gate)

Fails pull requests that add unapproved or hash-drifted MCP server definitions:

```yaml
- uses: ./.github/actions/mcp-guard
  with:
    manifest-paths: "mcp.json"
    allowlist-path: "infra/mcp-guard/approved-servers.json"
    # Or query live API:
    # api-url: https://mcphub.example.com/api/v1
    # api-token: ${{ secrets.MCP_HUB_READ_TOKEN }}
```

## Real Measured Results

All numbers below come from actual runs in this repository (never estimated or fabricated).

### Tool-Description Poisoning Classifier (`services/ai/training/artifacts/eval_report.json`)

Evaluated on the untouched test split (`n=163`: `58` poisoned, `105` benign) across **`19` disjoint unseen source servers**, split from `711` deduplicated samples across `83` servers (threshold `0.50`):

| Model | Precision | Recall | F1 | FPR | TP / FP / TN / FN |
| --- | ---: | ---: | ---: | ---: | ---: |
| `deployed_baseline_hybrid` | `1.0000` | `0.9655` | `0.9825` | `0.0000` | `56 / 0 / 105 / 2` |
| `distilbert` *(fine-tuned RTX 3050 6GB GPU, fp16, 4 epochs, 60.9s)* | `0.9649` | `0.9483` | `0.9565` | `0.0190` | `55 / 2 / 103 / 3` |
| `tfidf_logreg` | `0.9636` | `0.9138` | `0.9381` | `0.0190` | `53 / 2 / 103 / 5` |
| `regex_heuristic` | `1.0000` | `0.5690` | `0.7253` | `0.0000` | `33 / 0 / 105 / 25` |

> **Honest note:** The hybrid baseline (`F1 0.9825`, `FPR 0.0000`) currently outperforms raw DistilBERT alone (`F1 0.9565`, `FPR 0.0190`) on this 163-sample curated/synthetic test set. At runtime, `services/ai` loads the trained DistilBERT weights and blends DistilBERT probabilities with the deterministic Unicode, bidi, and injection detectors (`max(ml_prob, signal_score)` when `signal_score >= 0.70`, else `0.75 * ml_prob + 0.25 * signal_score`).

### Proxy Load Test (`infra/k6/proxy-load.js`)

Run with `grafana/k6:0.55.2` (25 VUs, 25s, `/health` + fail-closed unauthenticated `/mcp`):

- **Requests:** `5,824` (`232.08 req/s`)
- **Checks:** `100.00%` passed
- **Failed requests:** `0.00%`
- **Latency:** `avg=9.07ms`, `med=3.04ms`, `p(95)=51.04ms`

### Pinned Worker Scanners (`apps/worker`)

Four pinned external CLIs baked into `infra/docker/Dockerfile.node` (`worker` stage) — `gitleaks 8.24.3`, `trivy 0.77.0`, `osv-scanner 2.8.1`, and `semgrep 1.106.0` (custom rules in `apps/worker/rules/mcp-security.yml`) — plus 4 built-in scanners:

- **Result:** `48/48` `ok` across 6 demo targets (`0 skipped`, `0 error`).

### Dependency Vulnerability Scan (OSV-Scanner)

- **Lockfile scan (`osv-scanner v2.8.1`, `pnpm-lock.yaml`):** `0` vulnerabilities across `720` packages (`0` active ignores in `osv-scanner.toml`).

### Landing Page Lighthouse (Production `/` Build)

- **Performance:** `97` | **Accessibility:** `100` | **Best Practices:** `100` | **SEO:** `100` *(pre-`#results` baseline; updated at release)*

### Secret Scanning Hooks

- Pinned Docker image `ghcr.io/gitleaks/gitleaks:v8.24.3` (no local install required).
- Enable hooks with `git config core.hooksPath .githooks`.
- `.githooks/pre-commit` scans staged changes; `.githooks/pre-push` scans full git history (both work inside git worktrees).

## Automatic LLM Model Failover & Upgrade

MCP Hub manages free-tier **NVIDIA NIM** and **Groq** chat models without hardcoded model IDs in source code:

- **Per-task registry (`services/ai`):** Ordered allowlists and requirements (minimum context length, JSON output, chat support, latency limit) are seeded from environment variables (`LLM_EXPLAIN_MODELS`, `LLM_ASSISTANT_MODELS`, or `LLM_PROVIDER_ORDER` + `GROQ_MODEL`/`NVIDIA_MODEL`).
- **Locked non-LLM models:** `EMBEDDING_MODEL` (changing requires Qdrant re-indexing and admin approval) and the local DistilBERT poisoning classifier are never auto-switched.
- **Retirement vs. transient errors:** Provider `/models` catalogs are checked on startup and daily (`LLM_CHECK_INTERVAL_SECONDS=86400`). Only confirmed removals (missing from a healthy HTTP 200 `/models` list, HTTP `410`, or `model_decommissioned` / `model_not_found` / `Function not found for account`) trigger permanent switching. Rate limits (`429`), timeouts, `5xx` outages, and bad API keys (`401`/`403`) use temporary circuit-breaker fallback and return to the preferred model when it recovers.
- **Verification test set:** Newly discovered free-tier chat models (skipping embedding, speech/TTS, moderation/guard, and explicitly paid/enterprise entries) are promoted only after passing a zero-tool probe suite: valid JSON, grounded citations, prompt-injection resistance, and latency limit. When nothing passes, the service fails explicitly (`503 LLM_NO_SUITABLE_MODEL`) — never faking answers or deciding allow/block.
- **Persistence, audit, alerts & email:** Active models and bounded history persist atomically in the `ai_state` Docker volume (`/var/lib/mcphub-ai/llm_state.json`). Every switch is ingested idempotently into MongoDB (`llm_model_events`), recorded in the hash-chained `audit_log`, raised as a dashboard alert, broadcast over WebSocket (`llm.model_changed`), and emailed to `ADMIN_EMAIL` when SMTP is configured.
- **Admin UI & RBAC:** Manage active models, health, circuit breakers, switch history, `"Test now"`, pin/unpin, rollback, and auto-switching ON/OFF in **Settings → LLM Models** (`admin` role only). Service-to-service event ingestion (`POST /api/v1/internal/llm/events`) requires `INTERNAL_SERVICE_TOKEN` and rejects browser `Origin` headers.

## Known Limitations

- **gVisor (`runsc`):** Not available on default Windows Docker Desktop. `DockerSandboxRunner` automatically uses `runsc` when available on a Linux host, otherwise runs hardened `runc` with `infra/seccomp/mcp-sandbox.json`, `CapDrop: ALL`, `no-new-privileges`, read-only rootfs, resource limits, canary secrets, and `internal: true` sinkhole networking.
- **Classifier dataset size:** The `n=163` test split is modest and combines curated and synthetic samples; broader real-world MCP tool corpus evaluation remains future work.
- **CPU inference in Docker:** DistilBERT runs on CPU in the shipped Docker image (`services/ai/Dockerfile`) so laptops without an NVIDIA runtime can run it out of the box.
- **Interactive browser auth flows:** Live Google Sign-In and Email OTP browser flows are manually tested (`NOT TESTED` by automation).
- **Docker socket access:** `proxy` and `worker` mount `/var/run/docker.sock` to spawn isolated sandbox containers. Sandboxed MCP servers **never** receive the Docker socket or real secrets. For hardened multi-tenant production, place a restricted Docker socket proxy in front of the daemon.
- **Host Windows Application Control:** On machines blocking native `rollup.win32-x64-msvc.node`, run Vitest and Vite inside Docker (`node:22-alpine`).
- **Credential rotation:** Credential rotation status for operator-configured external services is tracked in release notes.

## Documentation & Governance

- [CHANGELOG.md](CHANGELOG.md) — release history and notes
- [CONTRIBUTING.md](CONTRIBUTING.md) — development workflow, tests, and conventions
- [SECURITY.md](SECURITY.md) — private vulnerability disclosure policy
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — Contributor Covenant 2.1
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), [docs/SPEC.md](docs/SPEC.md)
- [apps/api/FIREBASE_SETUP.md](apps/api/FIREBASE_SETUP.md) — Firebase & Email OTP setup guide

## License

Licensed under the [MIT License](LICENSE) — Copyright © 2026 Shubhranshu Mohanty and MCP Hub contributors.
