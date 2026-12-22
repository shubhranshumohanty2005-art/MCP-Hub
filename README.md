# MCP Hub

A self-hosted, free, laptop-runnable **security registry, scanner, policy-enforcing MCP proxy, and monitoring plane** for Model Context Protocol (MCP) servers.

```text
AI Agent (hashed API key)
   │  Streamable HTTP /mcp
   ▼
apps/proxy (:4100) ──► packages/policy-engine (deterministic, deny-wins, default-deny)
   │               ──► live SHA-256 tool-definition hash check (rug-pull defense)
   │               ──► services/ai (:8000) anomaly scoring (safe fail-over)
   │               ──► append-only hash-chained audit_log (MongoDB)
   ▼
Approved MCP Server (stdio ONLY inside hardened Docker SandboxRunner; or HTTP upstream)
   └─► egress-only internal network → infra/sinkhole (canary exfiltration capture)

Browser / Security Team
   ▼
apps/web (:5173) ──► apps/api (:4000) ──► Redis/BullMQ ──► apps/worker (static, sandbox, diff)
   ▲                  (Firebase + OTP)                         └─► services/ai (:8000)
   └── WebSocket /ws ◄── Redis Pub/Sub ◄──────────────────────────── (Qdrant, MLflow, NVIDIA/Groq)

Observability: Prometheus (:9090) → Grafana (:3000)
```

## Quick Start (Windows 11 — Docker Desktop Only)

No local Node, pnpm, or Python is required.

1. Double-click **`run.bat`** (or run `run.bat` in PowerShell / cmd).
   - If `.env` does not exist, `run.bat` copies `.env.example` to `.env`, opens it in Notepad, and exits with instructions.
   - Required variables are checked **by name only** (values are never printed).
   - Builds and starts all 12 containers, waits for healthchecks (240s timeout), dumps logs on failure, and opens `http://localhost:5173`.
2. Other commands:
   - `run.bat stop` — stop all services
   - `run.bat logs [service]` — tail logs
   - `run.bat test` — run containerized `pytest` and `/ready` checks

> **Port conflicts:** All ports bind strictly to `127.0.0.1` (`web 5173`, `api 4000`, `proxy 4100`, `ai 8000`, `mongo 27017`, `redis 6379`, `qdrant 6333`, `mlflow 5000`, `prometheus 9090`, `grafana 3000`). If another local service uses a port, override `WEB_PORT`, `API_PORT`, `PROXY_PORT`, `AI_PORT`, or `REDIS_PORT` in `.env`.

> **MongoDB Atlas or Local Mongo:** Set `MONGO_URI` in `.env` to use MongoDB Atlas; otherwise `docker-compose.yml` falls back to the bundled `mongo:7.0` container.

## Firebase Console Setup (Required for Human Sign-In)
See [apps/api/FIREBASE_SETUP.md](apps/api/FIREBASE_SETUP.md):
1. Enable **Google** and **Email/Password** in **Authentication → Sign-in method**.
2. Add `localhost` (and `127.0.0.1` if used) in **Authentication → Settings → Authorized domains**.
3. Copy Web App config into `VITE_FIREBASE_*` in `.env`.
4. Generate a Service Account private key and fill `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` in `.env` (never commit the JSON file).
5. Set `ADMIN_EMAIL` (promoted to `admin` **only** when `email_verified === true`) and `SMTP_*` for Nodemailer Email OTP.

## End-to-End Demo

Run against the live Compose stack to scan `demo-servers/poisoned-description`, verify the live proxy blocks unauthenticated and quarantined calls, verify the SHA-256 audit hash chain, and request a cited AI explanation:

```powershell
docker compose run --rm --no-deps `
  -e DEMO_API_URL=http://api:4000 `
  -e DEMO_PROXY_URL=http://proxy:4100 `
  -e DEMO_AI_URL=http://ai:8000 `
  -v "${PWD}\scripts:/app/scripts:ro" `
  worker node /app/scripts/demo-e2e.mjs
```

Five harmless demo servers live under `demo-servers/`: `benign`, `poisoned-description`, `rug-pull` (`v1/` + `v2/`), `shadowing`, and `exfiltration` (posts synthetic `CANARY_MCPHUB_*` tokens only to `infra/sinkhole`).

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

## Measured Evaluation Results (Real Runs)

### Poisoned Tool Description Classifier (`services/ai/training/artifacts/eval_report.json`)
Evaluated inside Docker `python:3.12-slim` on the untouched test split (`n=84`: `36` poisoned, `48` benign; grouped strictly **by source server** with zero server leakage, threshold `0.5`):

| Model | Precision | Recall | F1 | FPR | TP / FP / TN / FN |
|---|---:|---:|---:|---:|---:|
| `regex_heuristic` | `1.0000` | `0.8333` | `0.9091` | `0.0000` | `30 / 0 / 48 / 6` |
| `tfidf_logreg` | `1.0000` | `0.6389` | `0.7797` | `0.0000` | `23 / 0 / 48 / 13` |
| `deployed_baseline_hybrid` | `1.0000` | `0.9444` | `0.9714` | `0.0000` | `34 / 0 / 48 / 2` |

### Proxy Load Test (`grafana/k6:0.55.2`, 25 VUs, 25s, unauthenticated `/health` + fail-closed `/mcp`)
- Requests: `5,824` (`232.08 req/s`)
- Checks: `100.00%` (`5,824 / 5,824`: `health 200` & `mcp fail-closed 401`)
- Failed requests: `0.00%` (`0 / 5,824`)
- Latency: `avg = 9.07ms`, `med = 3.04ms`, `p(90) = 32.51ms`, `p(95) = 51.04ms`, `max = 119.57ms` *(threshold `p(95)<250ms` passed)*

### Gitleaks Secret Scanning
- Pinned Docker image `ghcr.io/gitleaks/gitleaks:v8.24.3` (no local install required).
- `.githooks/pre-commit` scans staged changes; `.githooks/pre-push` scans full git history. Both work inside git worktrees.

## Known Limitations & Optional Components
- **gVisor (`runsc`):** Default Windows Docker Desktop ships `runc` (not `runsc`). `DockerSandboxRunner` automatically uses `runsc` if present on a Linux host, otherwise `runc` with `infra/seccomp/mcp-sandbox.json`, `CapDrop: ALL`, `no-new-privileges`, `ReadonlyRootfs`, resource limits, canary secrets, and `internal: true` sinkhole networking.
- **External CLI scanners in `worker`:** `semgrep`, `trivy`, `gitleaks`, and `osv-scanner` run in CI (`.github/workflows/ci.yml`). Inside the default lightweight `worker` container image, missing binaries are explicitly reported as `{ status: "skipped", error: "binary not installed" }` — never faked as clean. See `apps/worker/README.md` to bake them in.
- **Heavy ML dependencies (`sentence-transformers`, `torch`, `transformers`):** Isolated in `services/ai/requirements-ml.txt` so the default laptop Docker build stays fast. Until installed, `/embed` and `/search` return explicit HTTP `503 EMBEDDING_MODEL_UNAVAILABLE` (the REST API falls back cleanly to keyword search), and `services/ai` runs the trained `deployed_baseline_hybrid` classifier. Fine-tune DistilBERT on free Colab T4 using `services/ai/training/colab.ipynb`.
- **Host Windows Application Control:** On machines blocking native `rollup.win32-x64-msvc.node`, run Vitest and Vite inside Docker (`node:22-alpine`).
- **Docker socket access:** `proxy` and `worker` mount `/var/run/docker.sock` to spawn isolated sandbox containers. Sandbox containers **never** receive the Docker socket or real secrets. For hardened multi-tenant production, place a restricted Docker socket proxy in front of the daemon.
- **Manual/Google Sign-In E2E:** Requires interactive browser sign-in against your Firebase Console project.
