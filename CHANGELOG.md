# Changelog

All notable changes to MCP Hub are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added (targeted v1.0.1 - tag pending approval)
- **Proxy HTTP rate limits (`apps/proxy`):** Redis fixed-window limits per IP on every `/mcp` request, per agent API key, and per presented key prefix plus per IP on failed authentication. Returns `429` with `Retry-After` and fails closed with `503 RATE_LIMIT_BACKEND_ERROR` on Redis errors. New env vars: `PROXY_IP_RATE_LIMIT_PER_MIN` (default `120`) and `PROXY_AUTH_FAILURE_LIMIT_PER_MIN` (default `10`).
- **Web runtime configuration (`apps/web/runtime-server.mjs`):** injects `window.__MCPHUB_CONFIG__` from environment variables at container start, so the published web image can be configured (Firebase, API/WS/proxy URLs) without rebuilding.
- **Release images:** `docker-compose.release.yml` and `run.bat release` run the published GHCR images without building.
- **Release gate:** the release workflow fails on fixable CRITICAL image vulnerabilities (Trivy, `ignore-unfixed`).

### Changed
- Pinned `node:22-slim` and `python:3.12-slim` base images by digest.
- Gitleaks `8.30.1` across CI, release workflow, hooks and worker image (worker builds it from source with Go `1.25.7`).
- `esbuild` overridden to `0.28.2`; npm removed from runtime images; packaging toolchain removed from the ai runtime image.
- ML extras: `sentence-transformers` 5.x and `mlflow` 3.x; `certifi>=2026.10.18`.

### Fixed
- **CodeQL #47-#52:** polynomial ReDoS in slug/rule-id/AI-URL normalization, remote property injection in WebSocket scan-progress state (now `Map`-based), and a file-system race in the manifest loader - each with regression tests.
- `scripts/demo-e2e.mjs` runs on Windows via `pathToFileURL()`.
- `services/ai/tests/test_classifier.py` now requires `distilbert` when weights are present and `baseline` when they are not.

### Security
- All five images (`web`, `api`, `proxy`, `worker`, `ai`) now scan with **zero fixable CRITICAL** vulnerabilities (Trivy `0.77.0`, `--ignore-unfixed`).

## [1.0.0] - 2026-12-22

First public release of **MCP Hub** — a self-hosted security registry, scanner, policy-enforcing MCP proxy, and monitoring plane for Model Context Protocol (MCP) servers.

### Added
- **Policy-Enforcing MCP Proxy (`apps/proxy`, `packages/policy-engine`):**
  - Streamable HTTP `/mcp` gateway enforcing fail-closed auth, deterministic deny-wins/default-deny policy evaluation (including finance agent network isolation and ReDoS guards), live SHA-256 tool-definition hash verification (rug-pull defense), and append-only hash-chained audit logging.
- **REST API & Authentication (`apps/api`, `packages/db`):**
  - Firebase Authentication (Google Sign-In + custom SMTP Email OTP via Nodemailer/Redis with HMAC hashing, cooldown, attempt lockout, and replay protection), RBAC (`admin`, `reviewer`, `developer`), owner-only verified `ADMIN_EMAIL` promotion, SSRF-guarded registry imports, human-in-the-loop approvals with fail-closed timeout, WebSocket relay, and SHA-256 audit chain verifier/CSV export.
- **Security Scanner Worker (`apps/worker`, `packages/risk-engine`, `packages/sandbox-runner`):**
  - BullMQ worker processing `scan.static`, `scan.sandbox`, and `scan.diff` queues.
  - Four pinned external CLI scanners baked into the worker image: `gitleaks 8.24.3`, `trivy 0.77.0`, `osv-scanner 2.8.1`, and `semgrep 1.106.0` (custom rules in `apps/worker/rules/mcp-security.yml`), plus 4 built-in scanners (`48/48` `ok` across 6 demo targets, `0 skipped`, `0 error`).
  - Hardened `DockerSandboxRunner` with `infra/seccomp/mcp-sandbox.json`, `CapDrop: ALL`, `no-new-privileges`, read-only rootfs, resource limits, canary secrets, and `internal: true` sinkhole network (`infra/sinkhole`).
- **AI & ML Service (`services/ai`):**
  - FastAPI service with baked ML stack (CPU-only PyTorch, `sentence-transformers/all-MiniLM-L6-v2` cached at image build time, Qdrant vector search, MLflow experiment tracking) and LLM-backed `/explain` and `/assistant` endpoints with evidence citations.
  - Expanded tool-description poisoning dataset (`711` deduplicated samples across `83` servers; untouched test split `n=163`: `58` poisoned, `105` benign across `19` disjoint unseen servers).
  - Fine-tuned DistilBERT classifier (RTX 3050 6GB GPU, fp16, 4 epochs, 60.9s) shipped as pinned release asset `model-v1.0.0` (`SHA-256: 2c808ef47d313cc8ebe7d7279ae8f0e03b3f470af1f0ab74e91357aeb43c9780`), verified on download in `run.bat` and `services/ai/Dockerfile`. At runtime, `services/ai` blends DistilBERT probabilities with deterministic Unicode/bidi/injection detectors.
- **Web Landing Page & Security Console (`apps/web`):**
  - Public landing page at `/` and lazy-loaded console at `/app/*` (Dashboard, Registry, Server Detail, Permission Graph, Policies, Approvals, Traces, Assistant, Settings).
  - Demo-labeled console screenshots under `apps/web/public/screenshots/` captured from Playwright E2E fixtures rendered in the compiled React console.
- **Demo Fixtures & Tooling:**
  - Five harmless demo MCP servers under `demo-servers/`: `benign`, `poisoned-description`, `rug-pull` (`v1/` + `v2/`), `shadowing`, and `exfiltration`.
  - One-command Windows launcher (`run.bat` supporting `start`, `stop`, `logs`, `test`) with busy-port checking (`scripts/check-ports.ps1`) and Docker Compose stack binding strictly to `127.0.0.1`.
  - Live integration script (`scripts/demo-e2e.mjs`), k6 load test (`infra/k6/proxy-load.js`), Prometheus/Grafana provisioning, and `.github/actions/mcp-guard` PR gate action.
- **Repository Governance & Community Docs:**
  - `LICENSE` (MIT), `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), `CODEOWNERS`, GitHub issue templates, PR template, and updated `README.md`.

### Security
- Resolved all 48 previously reported `pnpm-lock.yaml` advisories via direct dependency upgrades and overrides (`nodemailer 10.6.10`, `mongoose 9.13.6`, `zod 4.6.7`, `vitest 4.1.12`, `jsdom 31.3.0`, `bullmq 6.9.0`, `firebase-admin 14.7.0`, `@grpc/grpc-js 1.14.7`, `semver 7.8.6`). OSV-Scanner (`v2.8.1`) reports `0` vulnerabilities across `720` packages with `0` active ignores.
- Pinned `setuptools==80.9.0` for `semgrep==1.106.0` compatibility on Python 3.12 in CI.
- Added Dockerized Gitleaks `v8.24.3` pre-commit and pre-push hooks supporting git worktrees.
- Verified `ADMIN_EMAIL` promotion runs only when `email_verified === true`.

### Measured Benchmarks (Real Runs)
- **Poisoning Classifier (`eval_report.json`, untouched `n=163`, `19` disjoint unseen servers, threshold `0.50`):**
  - `deployed_baseline_hybrid`: P `1.0000`, R `0.9655`, F1 `0.9825`, FPR `0.0000` (`TP=56, FP=0, TN=105, FN=2`)
  - `distilbert`: P `0.9649`, R `0.9483`, F1 `0.9565`, FPR `0.0190` (`TP=55, FP=2, TN=103, FN=3`)
  - `tfidf_logreg`: P `0.9636`, R `0.9138`, F1 `0.9381`, FPR `0.0190` (`TP=53, FP=2, TN=103, FN=5`)
  - `regex_heuristic`: P `1.0000`, R `0.5690`, F1 `0.7253`, FPR `0.0000` (`TP=33, FP=0, TN=105, FN=25`)
  - *Note:* The hybrid baseline currently outperforms raw DistilBERT alone on this 163-sample curated/synthetic test set; runtime scoring blends DistilBERT probabilities with deterministic detectors.
- **Proxy Load Test (`grafana/k6:0.55.2`, 25 VUs, 25s):** `5,824` reqs (`232.08 req/s`), `100.00%` checks, `0.00%` failed, `avg=9.07ms`, `med=3.04ms`, `p(95)=51.04ms`.
- **Worker Scanners:** `48/48` `ok` across 6 demo targets (`0 skipped`, `0 error`).
- **OSV-Scanner (`v2.8.1`):** `0` vulnerabilities across `720` packages (`0` active ignores).
- **Landing Page Lighthouse (production `/` build, pre-`#results` baseline):** Performance `97`, Accessibility `100`, Best Practices `100`, SEO `100`.

### Known Limitations
- **gVisor (`runsc`):** Unavailable on default Windows Docker Desktop; runs hardened `runc` + seccomp (`infra/seccomp/mcp-sandbox.json`).
- **Dataset size:** `n=163` test split is modest and combines curated and synthetic samples; broader real-world MCP corpus evaluation is future work.
- **CPU inference:** DistilBERT runs on CPU in the shipped Docker image (`services/ai/Dockerfile`).
- **Interactive auth flows:** Live Google Sign-In and Email OTP browser flows are manually tested (`NOT TESTED` by automation).
- **Docker socket:** `proxy` and `worker` mount `/var/run/docker.sock` to spawn sandbox containers; sandboxes never receive the socket or real secrets.
- **Credential rotation:** Tracked in release notes for any operator-configured external credentials.

[Unreleased]: https://github.com/shubhranshumohanty2005-art/MCP-Hub/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/shubhranshumohanty2005-art/MCP-Hub/releases/tag/v1.0.0
