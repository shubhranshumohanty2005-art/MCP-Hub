# Contract Requests — `e2e` (`fix/e2e`)

No application/contract changes are required by `fix/e2e` — all E2E auth and API mocking lives strictly under `apps/web/tests/e2e/auth-fixture.ts` via Playwright route interception, IndexedDB seeding, and WebSocket mocking.

## Notes for Agent D (`feat/landing`) integration

- **Route prefix:** `apps/web/tests/e2e/config.ts` defaults `E2E_CONSOLE_PREFIX` to `/app` so `console.spec.ts` targets `/app`, `/app/registry`, `/app/servers/srv-poisoned-demo`, `/app/graph`, `/app/policies`, `/app/approvals`, `/app/traces`, `/app/assistant`, `/app/settings`. Against the pre-landing `feat/web` branch, set `E2E_CONSOLE_PREFIX=/`.
- **Login route:** `login.spec.ts` navigates directly to `/login`. Verify `/login` remains publicly reachable without requiring a Firebase session once `feat/landing` merges.
- **Landing route (`/`):** `landing.spec.ts` asserts Hero (`h1` + "Get started" / "View demo"), animated flow copy, problem cards, features, how it works, architecture, keyboard-operable FAQ accordion (`button[aria-expanded]` or `<details><summary>`), footer `https://github.com/...` link, and zero horizontal overflow at `1440×900` and `360×780`.
- **Firebase Auth in E2E:** `apps/web/src/context/AuthContext.tsx` and `apps/web/src/lib/firebase.ts` need **no code changes**. `auth-fixture.ts` seeds Firebase v11 IndexedDB persistence (`firebaseLocalStorageDb`) and intercepts `identitytoolkit.googleapis.com` + `securetoken.googleapis.com` strictly inside the Playwright browser context. The only prerequisite is passing non-secret placeholder `VITE_FIREBASE_*` env vars to the test Vite server (handled automatically when `E2E_START_SERVER=1`).
- **Dark theme default:** `auth-fixture.ts` sets `localStorage.setItem("mcphub.theme", "dark")` so all console screenshots capture the dark theme consistently.
