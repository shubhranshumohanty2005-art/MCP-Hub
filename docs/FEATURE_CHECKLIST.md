# MCP Hub Feature Checklist

Tracks every required feature from `docs/SPEC.md` and the prompt, its verification test, exact command run, real observed result, and current status (`PASS`, `FAIL`, or `NOT TESTED`).

| # | Feature | Test / Verification | Command Run | Real Result | Status |
|---|---|---|---|---|---|
| 1 | OpenAPI contracts (`openapi.yaml`, `ai-openapi.yaml`) complete schemas | Python YAML + `$ref` + response schema audit | `python validate_openapi` | `openapi.yaml: 35 paths, 36 schemas, 0 missing`; `ai-openapi.yaml: 12 paths, 37 schemas, 0 missing` | PASS |
| 2 | Docker Gitleaks pre-commit hook (pinned `v8.24.3`) | Fake high-entropy `ghp_` token staged | `.githooks/pre-commit` | Exit `1`, `RuleID: github-pat, leaks found: 1`; clean tree exit `0` | PASS |
| 3 | Docker Gitleaks pre-push hook & worktree compatibility | Tested in main repo + Stage 1 worktree | `.githooks/pre-push` | Pending first push & worktree test | NOT TESTED |
| 4 | Foundation monorepo build, lint, typecheck, unit tests | Vitest (Docker) + ESLint + tsc + ruff + pytest | `pnpm -r build` (excl. web on host due to App Control) + `pnpm lint` + `pnpm -r typecheck` + Docker `vitest` + `ai` `ruff`/`pytest` | 8/8 backend build OK; ESLint 0 errors; 9/9 `tsc --noEmit` OK; `web` Vite build OK in Docker (`1.80s`); Vitest 11/11 passed; `ruff` OK; `pytest` 1/1 passed | PASS |
| 5 | `run.bat` startup, healthchecks, `stop`/`logs`/`test` | Windows 11 execution & clean clone run | `run.bat` | Pending run | NOT TESTED |
| 6 | Google sign-in (Firebase Auth) | Manual console steps + E2E browser sign-in | Manual | Pending Firebase console setup & user sign-in | NOT TESTED |
| 7 | Email OTP (`POST /auth/otp/request`, `/verify`) + abuse tests | API integration tests (TTL, HMAC, cooldown, lockout, enum defense) | Pending Stage 1 (`feat/api`) | Not yet implemented | NOT TESTED |
| 8 | RBAC enforcement (`admin`, `reviewer`, `developer`) | Role matrix REST + WS tests | Pending Stage 1 (`feat/api`) | Not yet implemented | NOT TESTED |
| 9 | Registry import (Git URL / manifest) + SSRF defense | API SSRF tests (loopback/metadata/RFC1918 blocked) | Pending Stage 1 (`feat/api`) | Not yet implemented | NOT TESTED |
| 10 | Static scan (Semgrep, Trivy, Gitleaks, OSV-Scanner) | Worker tests on demo servers | Pending Stage 1 (`feat/scanner`) | Not yet implemented | NOT TESTED |
| 11 | Poisoning detection (hidden Unicode, bidi, homoglyphs, classifier) | Worker + AI service tests on poisoned demo server | Pending Stage 1 (`feat/scanner`, `feat/ai`) | Not yet implemented | NOT TESTED |
| 12 | SandboxRunner isolation + sinkhole + no internet access | Container inspection + canary exfiltration + internet block test | Pending Stage 1 (`feat/scanner`) | Not yet implemented | NOT TESTED |
| 13 | Version diffing & approval revocation | Diff worker tests + rug-pull demo | Pending Stage 1 (`feat/scanner`) | Not yet implemented | NOT TESTED |
| 14 | Proxy tool call + live hash drift block & revoke | Proxy integration tests on benign + rug-pull servers | Pending Stage 1 (`feat/proxy`) | Not yet implemented | NOT TESTED |
| 15 | Deterministic policy engine (incl. finance agent no-network) | Policy engine + proxy block-path tests | Pending Stage 1 (`feat/proxy`) | Not yet implemented | NOT TESTED |
| 16 | Human-in-the-loop approval + timeout deny | Proxy approval E2E test | Pending Stage 1 (`feat/proxy`) | Not yet implemented | NOT TESTED |
| 17 | Append-only hash-chained audit log + verifier | Unit test (foundation) + API verify/tamper test | Docker `vitest run` in `packages/db` | 3/3 passed (valid chain, tampered metadata, deleted sequence gap); full API tamper E2E pending Stage 1 | NOT TESTED |
| 18 | AI embeddings, Qdrant search, DistilBERT classifier & baselines | FastAPI pytest + MLflow evaluation report | Pending Stage 1 (`feat/ai`) | Not yet implemented | NOT TESTED |
| 19 | RAG assistant with clickable citations & missing-evidence notice | AI + API + Playwright E2E | Pending Stage 1/2 | Not yet implemented | NOT TESTED |
| 20 | React dashboard & all 10 views + Playwright screenshots | Vitest + Playwright E2E | Pending Stage 1 (`feat/web`) | Not yet implemented | NOT TESTED |
| 21 | `.github/actions/mcp-guard` PR check | Action test on unapproved vs approved MCP manifest | Pending Stage 2 | Not yet implemented | NOT TESTED |
| 22 | Prometheus, Grafana dashboards & k6 load test | Live scrape + k6 run | Pending Stage 2 | Not yet implemented | NOT TESTED |
| 23 | End-to-end demo script & fresh-clone `run.bat` verification | Fresh clone + `run.bat` + demo script | Pending Stage 2 | Not yet implemented | NOT TESTED |
