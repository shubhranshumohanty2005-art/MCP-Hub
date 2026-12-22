# Contract Requests — Proxy & Policy (`feat/proxy`)

## 1. Finance Agent Isolation & Default Deny Rule Semantics (`docs/SPEC.md` §4 / `packages/shared/src/schemas.ts`)
1. **Target contract file:** `docs/SPEC.md` §4 and `packages/shared/src/schemas.ts` (`PolicyConditionsSchema`)
2. **Proposed change:**
   - Clarify in `docs/SPEC.md` §4 that `pol-default-deny` (`priority: 1000`, `conditions: {}`, `effect: "block"`) acts as the **fallback** rule when no other enabled rule matches (rather than overriding explicit `allow`/`needs_approval` rules under the "explicit `block` always wins" invariant).
   - Optionally add `serverCapabilitiesAny?: Capability[]` and `agentMatchMode?: "all" | "any"` to `PolicyConditionsSchema` so "(`agent.tags` includes `finance` OR `agent.name` matches `finance`) AND server capabilities include `network`" can be represented cleanly in a single policy document.
3. **Reason and impact on other streams:**
   - Without fallback semantics, seeding `pol-default-deny` with `conditions: {}` would block every tool call including safe reads.
   - Without `agentMatchMode: "any"`, `apps/api`'s seed script should seed both `pol-finance-no-network` (`agentTags: ["finance"]`, `capabilitiesAny: ["network"]`) and `pol-finance-name-no-network` (`agentNamePattern: "(?i)finance"`, `capabilitiesAny: ["network"]`) — which `@mcphub/policy-engine`'s `DEFAULT_POLICIES` already exports.
4. **Temporary workaround used meanwhile:**
   - `evaluatePolicy` treats `rule.ruleId === "pol-default-deny"` with empty `conditions` as a true fallback rule while keeping "explicit block always wins" for all other block rules.
   - `DEFAULT_POLICIES` exports both `pol-finance-no-network` and `pol-finance-name-no-network`.
   - `PolicyEvaluationInput` accepts optional `serverCapabilities?: Capability[]` used by explicit `block` rules with `capabilitiesAny` to enforce server-level isolation.

## 2. `apps/proxy` Tool Result & Upstream Image Ref (`docs/contracts/db.md`)
1. **Target contract file:** `docs/contracts/db.md` (`servers` / `versions` collections)
2. **Proposed change:**
   - Add optional `sandboxImage?: string` field on `versions` (or `servers`) so `apps/proxy` knows which pinned OCI image to pass to `SandboxRunner.spawnStdio` for approved `stdio` MCP servers without deriving an image tag dynamically.
3. **Reason and impact on other streams:**
   - `SandboxRunner.spawnStdio` requires an OCI `image` reference (never executing host files). `apps/worker` already builds/references images during scanning, so storing the pinned image digest/tag on `versions` lets the proxy run the exact scanned artifact.
4. **Temporary workaround used meanwhile:**
   - `apps/proxy` reads `manifest.sandboxImage` (if present) or falls back to `process.env.SANDBOX_DEFAULT_IMAGE` when calling `SandboxRunner.spawnStdio`, and fails closed (blocks) if neither is configured for a `stdio` server.
