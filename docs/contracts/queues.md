# BullMQ Queues Contract (`docs/contracts/queues.md`)

**Broker:** Redis (`REDIS_URL`).  
**Library:** BullMQ.  
**Producers:** `apps/api` (and `apps/worker` chaining `scan.static` → `scan.sandbox` / `scan.diff` for `full` scans).  
**Consumers:** `apps/worker`.  
**Security:** Queue payloads never contain raw secrets, API keys, or executable shell strings from user input. Worker validates every payload with Zod schemas from `@mcphub/shared`.

---

## Common Job Options
- `removeOnComplete`: `{ age: 86400, count: 500 }`
- `removeOnFail`: `{ age: 604800, count: 1000 }`
- `backoff`: `{ type: "exponential", delay: 5000 }`
- **Idempotency:** Every job sets `jobId` equal to its `idempotencyKey` (colon-free safe format using hyphens, e.g., `static-<versionId>-<contentDigest>`). Duplicate enqueues while active or completed are deduplicated cleanly.

---

## Queue 1: `scan.static`
Runs Semgrep (with custom MCP rules), Trivy, Gitleaks, OSV-Scanner, capability extraction, poisoning heuristics, hidden Unicode/bidi/homoglyph checks, typosquatting & shadowing detection, and calls `services/ai` for `/classify-description`, `/tag-capabilities`, and `/embed`.

- **Name:** `scan.static`
- **Attempts:** `3` (exponential backoff starting at `5s`)
- **Timeout:** `300_000ms` (5 min)
- **Concurrency:** `2`
- **Idempotency Key:** `static-${versionId}-${scanId}`
- **Payload:**
```ts
export interface StaticScanJob {
  scanId: string;
  serverId: string;
  versionId: string;
  idempotencyKey: string;
  sourceType: "git" | "manifest" | "demo" | "local_registry";
  sourceRef: string;          // local staged read-only path or validated https URL
  gitCommit?: string;
  chainSandbox: boolean;      // true for scanType === "full"
  chainDiff: boolean;         // true when server has a prior version
  baseVersionId?: string;
  triggeredBy: string;        // userId
}
```
- **Outputs:**
  - Normalized `findings` upserted via deterministic `fingerprint`
  - `tools` upserted with canonical `toolHash`
  - `versions.permissionManifest`, `versions.bundleHash`, `versions.riskScore`, `versions.riskTier`, `versions.riskBreakdown`
  - Emits `scan.progress` and `finding.created`

---

## Queue 2: `scan.sandbox`
Runs the server inside `SandboxRunner` (non-root, RO rootfs, cap-drop ALL, no-new-privileges, seccomp, CPU/mem/PID/time limits, canary secrets, egress only to logging sinkhole), performs schema-based fuzzing over MCP `tools/list` + `tools/call`, captures syscalls / file write attempts / network & sinkhole hits, guarantees container cleanup.

- **Name:** `scan.sandbox`
- **Attempts:** `2` (exponential backoff starting at `10s`)
- **Timeout:** `120_000ms` (2 min per server run; inner container limit `SANDBOX_TIMEOUT_SECONDS`)
- **Concurrency:** `1` (laptop CPU/memory safety)
- **Idempotency Key:** `sandbox-${versionId}-${scanId}`
- **Payload:**
```ts
export interface SandboxScanJob {
  scanId: string;
  serverId: string;
  versionId: string;
  idempotencyKey: string;
  imageRef: string;           // pre-built or isolated image identifier
  command: string[];          // e.g., ["node", "index.js"]
  envKeys: string[];          // names only — populated with CANARY values, NEVER real secrets
  tools: Array<{
    name: string;
    inputSchema: Record<string, unknown>;
  }>;
  maxFuzzCalls?: number;      // default 10
  triggeredBy: string;
}
```
- **Outputs:**
  - Updates `scans.sandboxTimeline` and `scans.sinkholeHits`
  - Creates `sandbox_behavior` findings (canary hit, blocked egress, disallowed write, syscall violation)
  - Recomputes `riskScore` & `riskTier`
  - Guarantees `runner.destroy(handle)` in `finally` block

---

## Queue 3: `scan.diff`
Compares `targetVersionId` tool definitions, canonical `toolHash` values, descriptions, schemas, and capability manifests against `baseVersionId`. **Any change revokes prior approval immediately.**

- **Name:** `scan.diff`
- **Attempts:** `3` (exponential backoff starting at `3s`)
- **Timeout:** `60_000ms` (1 min)
- **Concurrency:** `4`
- **Idempotency Key:** `diff-${baseVersionId}-${targetVersionId}-${scanId}`
- **Payload:**
```ts
export interface DiffScanJob {
  scanId: string;
  serverId: string;
  baseVersionId: string;
  targetVersionId: string;
  idempotencyKey: string;
  triggeredBy: string;
}
```
- **Outputs:**
  - Populates `versions.diffSummary`
  - If any tool added/removed/modified or capabilities changed:
    - Creates `drift` finding(s)
    - Revokes server approval (`status: "pending_review"`, clears `approvedVersionId` / `approvedBundleHash`) if previously approved
    - Emits `drift.detected` and creates an `alert`
  - Updates scan status and emits `scan.progress`
