# Playwright E2E Docker Runner

Runs the full MCP Hub Playwright E2E suite (`apps/web/tests/e2e/`) inside Linux Chromium with zero browser installs on the Windows host.

The base image tag (`mcr.microsoft.com/playwright:v1.66.1-noble`) matches the exact `@playwright/test@1.66.1` version resolved in `pnpm-lock.yaml`.

## Build the image

From the repository root:

```powershell
docker build -f infra/docker/playwright/Dockerfile -t mcphub-playwright:test .
```

## Run tests against a Vite server running on the host (port `35173`)

Start an isolated Vite dev/preview server on port `35173` (do **not** reuse port `5173`):

```powershell
# Example (non-secret placeholder Firebase config enables SDK route interception)
$env:VITE_FIREBASE_API_KEY="e2e-test-firebase-api-key"
$env:VITE_FIREBASE_AUTH_DOMAIN="e2e-test.firebaseapp.com"
$env:VITE_FIREBASE_PROJECT_ID="e2e-test-mcphub"
$env:VITE_FIREBASE_APP_ID="1:000000000000:web:e2e0000000000000"
pnpm --filter @mcphub/web exec vite --host 127.0.0.1 --port 35173 --strictPort
```

Then run the Playwright container and collect screenshots into `apps/web/test-results/screenshots/`:

```powershell
docker run --rm `
  --add-host=host.docker.internal:host-gateway `
  -e E2E_BASE_URL=http://host.docker.internal:35173 `
  -e E2E_CONSOLE_PREFIX=/app `
  -v "${PWD}/apps/web/test-results:/app/apps/web/test-results" `
  mcphub-playwright:test
```

## Self-contained run (Vite starts inside the container on `35173`)

Set `E2E_START_SERVER=1` so Playwright spawns its own isolated Vite server on `127.0.0.1:35173` inside the container, executes the specs, captures screenshots, and tears the server down:

```powershell
docker run --rm `
  -e E2E_START_SERVER=1 `
  -e E2E_BASE_URL=http://127.0.0.1:35173 `
  -e E2E_CONSOLE_PREFIX=/app `
  -v "${PWD}/apps/web/test-results:/app/apps/web/test-results" `
  mcphub-playwright:test pnpm exec playwright test tests/e2e/login.spec.ts
```

## Useful commands

```powershell
# Enumerate all discovered specs and viewports
docker run --rm mcphub-playwright:test pnpm exec playwright test --list

# Run only landing page specs
docker run --rm --add-host=host.docker.internal:host-gateway `
  -e E2E_BASE_URL=http://host.docker.internal:35173 `
  -v "${PWD}/apps/web/test-results:/app/apps/web/test-results" `
  mcphub-playwright:test pnpm exec playwright test tests/e2e/landing.spec.ts

# Run console specs against a pre-landing build where console routes live at /
docker run --rm -e E2E_START_SERVER=1 -e E2E_CONSOLE_PREFIX=/ `
  -v "${PWD}/apps/web/test-results:/app/apps/web/test-results" `
  mcphub-playwright:test pnpm exec playwright test tests/e2e/console.spec.ts

# Run TypeScript check on E2E specs
docker run --rm mcphub-playwright:test pnpm exec tsc -p tests/e2e/tsconfig.json --noEmit
```

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `E2E_BASE_URL` | `http://127.0.0.1:35173` | Target URL of the web app (falls back to `PLAYWRIGHT_BASE_URL`). |
| `E2E_CONSOLE_PREFIX` | `/app` | Route prefix for authenticated console pages (`/` for pre-landing builds). |
| `E2E_START_SERVER` | unset | Set to `1` to let Playwright start an isolated Vite server on `35173`. |
| `E2E_SERVER_PORT` | `35173` | Port used when `E2E_START_SERVER=1`. |
| `E2E_FIREBASE_API_KEY` | `e2e-test-firebase-api-key` | Public placeholder key matching the test server's `VITE_FIREBASE_API_KEY`. |
| `E2E_FIREBASE_PROJECT_ID` | `e2e-test-mcphub` | Public placeholder project ID matching the test server's `VITE_FIREBASE_PROJECT_ID`. |

## Auth interception note

All behind-login console tests use `apps/web/tests/e2e/auth-fixture.ts`, which intercepts Firebase Identity Toolkit / Secure Token requests, `/ws` WebSocket connections, and `/api/v1/**` REST calls strictly inside the Playwright browser context. Zero bypass flags or mock data exist anywhere under `apps/web/src/`.
