# Contract Requests — `api` (`feat/api`)

During Stage 1, do **not** edit `docs/contracts/*`, `packages/shared/*`, or `packages/db/*`.
Append any requested contract changes below using this template:

```markdown
## [YYYY-MM-DD] Short title
- **Target contract:** e.g. `docs/contracts/openapi.yaml`
- **Proposed change:** Exact endpoint/field/type
- **Reason & impact:** Why needed and which other agents are affected
- **Test-only workaround:** What lives under `tests/` meanwhile
```

## [2026-12-22] Regenerate `pnpm-lock.yaml` for new `apps/api` dependencies
- **Target contract:** root `pnpm-lock.yaml` (orchestrator-owned)
- **Proposed change:** Run `pnpm install` during Stage 2 merge to lock the following packages added to `apps/api/package.json`:
  - `dependencies`: `bullmq@^5.34.8`, `firebase-admin@^13.0.2`, `nodemailer@^6.9.16`, `ws@^8.18.0`
  - `devDependencies`: `@types/nodemailer@^6.4.17`, `@types/ws@^8.5.13`
- **Reason & impact:** Required for Firebase ID token verification & custom tokens, Email OTP delivery via Nodemailer, WebSocket relay (`ws`), and BullMQ scan job enqueueing. `pnpm-lock.yaml` was intentionally left untouched on `feat/api` to avoid merge conflicts across Stage 1 branches.
- **Test-only workaround:** `infra/docker/Dockerfile.node` already runs `pnpm install --no-frozen-lockfile`.

## [2026-12-22] `POST /api/v1/findings/:findingId/explain` persistence ownership
- **Target contract:** `docs/contracts/db.md` §6 (`findings`)
- **Proposed change:** Optionally allow `apps/api` to update only `findings.aiExplanation` when caching a generated explanation (currently `findings` writers are `worker` / `proxy` only).
- **Reason & impact:** Avoids repeated LLM calls for the same finding while respecting collection writer boundaries.
- **Test-only workaround:** Currently `POST /api/v1/findings/:findingId/explain` returns the live AI service response directly without mutating `findings`.
