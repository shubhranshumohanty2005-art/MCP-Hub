# Contract Requests — `landing` (`feat/landing`)

Changes needed outside `apps/web/src/**` and `apps/web/public/**` (not edited in this branch).

## [2026-12-22] Add meta description and landing-friendly title to `apps/web/index.html`
- **Target file:** `apps/web/index.html`
- **Proposed change:** Add `<meta name="description" content="Scan, approve, and enforce every MCP tool before your AI agents touch it. Self-hosted MCP security registry, automated scanner, policy enforcement proxy, and monitoring plane." />` and optionally update `<title>` to `MCP Hub — Security Registry, Scanner & Policy Proxy`.
- **Reason & impact:** Improves SEO and Lighthouse Best Practices / SEO score on the public `/` landing page. No breaking change to other packages.
- **Test-only workaround:** None needed.

## [2026-12-22] Update Playwright E2E console spec paths for `/app/*`
- **Target file:** `apps/web/tests/e2e/console.spec.ts`
- **Proposed change:** Update console E2E routes to reflect the new layout (`/` = public Landing Page, `/login` = Sign-In redirecting to `/app`, authenticated console at `/app`, `/app/registry`, `/app/servers/:serverId`, `/app/graph`, `/app/policies`, `/app/approvals`, `/app/traces`, `/app/assistant`, `/app/settings`).
- **Reason & impact:** Authenticated console moved from `/*` to `/app/*` so `/` serves the public landing page without requiring login.
- **Test-only workaround:** Verified all internal links and unit tests; did not edit `apps/web/tests/**` per strict ownership boundary.
