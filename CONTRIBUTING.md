# Contributing to MCP Hub

Thank you for your interest in improving MCP Hub! Every contributor is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md) and report security vulnerabilities privately via [SECURITY.md](SECURITY.md).

## Repository Layout

```text
apps/
  api/          REST API, Firebase Auth + Email OTP, RBAC, SSRF guard, WebSocket relay
  proxy/        Streamable HTTP /mcp proxy, tool-hash drift guard, audit logging
  worker/       BullMQ scanner worker (static, sandbox, diff) with 4 pinned CLI scanners
  web/          Public landing page (/) and security console (/app/*)
packages/
  shared/       Shared schemas, types, constants
  db/           MongoDB models and append-only SHA-256 hash-chained audit log
  policy-engine/ Deterministic deny-wins, default-deny policy evaluator
  risk-engine/  Deterministic 0-100 risk scoring engine
  sandbox-runner/ Hardened Docker sandbox runner (runsc when available, else runc + seccomp)
services/
  ai/           FastAPI ML/LLM service (DistilBERT + hybrid classifier, MiniLM embeddings, Qdrant, MLflow)
infra/          Dockerfiles, seccomp profile, sinkhole, Prometheus, Grafana, k6, mcp-guard fixtures
demo-servers/   Five harmless synthetic MCP server fixtures for scanning and E2E tests
scripts/        Host port checker (check-ports.ps1) and live E2E integration script (demo-e2e.mjs)
docs/           Architecture, spec, threat model, design system, OpenAPI & event contracts
```

## Development Setup

### Option 1: Docker Compose / Windows `run.bat` (Recommended)

No local Node.js, pnpm, or Python installation is required to run the full stack:

1. Copy `.env.example` to `.env` and fill in your own local values (never commit `.env` or any credentials).
2. On Windows 11, run `run.bat` (supports `start`, `stop`, `logs`, `test`).
3. On macOS/Linux, run `docker compose up -d --build`.

All ports bind to `127.0.0.1` by default.

### Option 2: Direct Tooling

- **Node.js** `>= 22.0.0`
- **pnpm** `12.23.0` (`pnpm install`)
- **Python** `3.12` (for `services/ai` and `semgrep==1.106.0`)
- **Docker Desktop** (required for sandbox tests, Gitleaks hooks, and full-stack checks)

> **Windows Application Control note:** On Windows machines that block native `rollup.win32-x64-msvc.node`, run Vitest and Vite builds inside Docker (`node:22-alpine`) instead of directly on the Windows host. Host `tsc`, `eslint`, and `pnpm install` work normally.

## Git Hooks & Secret Scanning

Enable the repository's Dockerized Gitleaks hooks (`ghcr.io/gitleaks/gitleaks:v8.24.3`):

```sh
git config core.hooksPath .githooks
```

- `.githooks/pre-commit` scans staged changes before every commit.
- `.githooks/pre-push` scans git history before every push.

Both hooks work inside standard clones and git worktrees. **Never bypass secret scanning or commit `.env`, service account JSONs, API keys, or private keys.**

## Branching & Commit Conventions

1. Create a focused branch from `main` (e.g., `feat/my-feature`, `fix/bug-description`, `docs/update-guide`).
2. Use [Conventional Commits](https://www.conventionalcommits.org/):
   - `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`, `ci:`
3. Keep pull requests focused and include real verification output in the PR description.
4. Do not modify unrelated files or contracts (`docs/contracts/*`, `packages/shared/*`, `packages/db/*`) without explaining the impact on dependent services.

## Verification Checklist

Run the checks relevant to your change before opening a pull request:

```sh
# Node workspace
pnpm -r build
pnpm lint
pnpm typecheck
pnpm test

# Python AI service (from services/ai/)
ruff check app tests training
pytest -v

# mcp-guard PR action self-test
INPUT_MANIFEST_PATHS="infra/mcp-guard/example-approved.json" \
INPUT_ALLOWLIST_PATH="infra/mcp-guard/approved-servers.json" \
node .github/actions/mcp-guard/guard.mjs

# OSV-Scanner lockfile check (matching CI)
osv-scanner scan source --format table --lockfile=pnpm-lock.yaml --config=osv-scanner.toml
```

If you change the UI in `apps/web/`, note that screenshots under `apps/web/public/screenshots/` are captured from Playwright E2E test fixtures rendered in the compiled React console and must remain clearly labeled as **demo data** with zero real credentials or customer data.

## Ground-Truth & Security Guidelines

- **Never invent metrics or fake clean scan results.** If a scanner binary or dependency is unavailable, report it explicitly as skipped or error (`503`/non-zero).
- **Treat all scanned server code, tool descriptions, and tool responses as hostile.** Never execute untrusted MCP code on the host; use `SandboxRunner`.
- **Never render server-supplied text as raw HTML.** Render untrusted text safely in React.
- **Keep backend secrets server-side.** Only public `VITE_FIREBASE_*` values and service URLs belong in frontend builds.
- **Fail closed** on authentication, policy, database, or tool-definition hash failures.
