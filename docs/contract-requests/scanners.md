# Contract Requests — `scanners` (`fix/scanners`)

Shared/root files outside `apps/worker/**` are not edited on this branch. Requested follow-up changes:

## [2026-12-22] Pre-warm Trivy vulnerability DB in worker image & configure persistent cache
- **Target files:** `infra/docker/Dockerfile.node`, `docker-compose.yml`
- **Proposed change:**
  1. In `infra/docker/Dockerfile.node` (`worker` stage), optionally pre-download the Trivy vulnerability DB during build (`trivy image --download-db-only --cache-dir /opt/trivy-cache`) and set `ENV TRIVY_CACHE_DIR=/opt/trivy-cache`, or mount a named Docker volume at `/root/.cache/trivy` in `docker-compose.yml` with `TRIVY_CACHE_DIR=/root/.cache/trivy` and `SCANNER_CLI_TIMEOUT_MS=150000`.
  2. Optionally set `TRIVY_SKIP_DB_UPDATE=true` in offline/air-gapped deployments once `/opt/trivy-cache/db/trivy.db` exists.
- **Reason & impact:** Cold Trivy `fs --scanners vuln,misconfig,secret` runs take ~66s downloading the DB into `/root/.cache/trivy` (which is empty in the current `mcp-hub-worker:latest` image). `apps/worker/src/scanners/trivy.ts` already honors `TRIVY_CACHE_DIR` and `TRIVY_SKIP_DB_UPDATE` (only passing `--skip-db-update` when `db/trivy.db` exists so first runs never crash).
- **Test-only workaround:** Live Docker tests mount a named volume (`trivy-cache:/root/.cache/trivy`) or pass a generous timeout (`150_000`) for the initial DB fetch.
