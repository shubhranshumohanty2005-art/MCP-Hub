# MongoDB Database Contract (`docs/contracts/db.md`)

**Database:** MongoDB 7 (`MONGO_DB`, default `mcphub`).  
**ORM:** Mongoose (`packages/db`).  
**Conventions:**
- Every collection uses UUID v4 string `_id` OR ObjectId? **Use MongoDB `ObjectId` serialized as `id` (hex string) in APIs**, with `timestamps: true` (`createdAt`, `updatedAt`) unless noted otherwise.
- Every collection has a **single primary writer service** during Stage 1/2 to maintain strict data ownership. Other services have read-only access (or mutate via API/events).

---

## 1. `users`
- **Writer:** `apps/api`
- **Readers:** `apps/api`, `apps/proxy` (for approver lookup if needed)
- **Fields:**
  - `firebaseUid`: `string` (required, unique)
  - `email`: `string` (required, lowercase, unique)
  - `emailVerified`: `boolean` (required, default `false`)
  - `displayName`: `string` (optional)
  - `photoUrl`: `string` (optional)
  - `role`: `Role` (`admin` | `reviewer` | `developer`, default `developer`)
  - `authProviders`: `string[]` (`google`, `email_otp`)
  - `disabled`: `boolean` (default `false`)
  - `lastLoginAt`: `Date` (optional)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes:** `{ firebaseUid: 1 }` unique, `{ email: 1 }` unique, `{ role: 1 }`

---

## 2. `servers`
- **Writer:** `apps/api` (create/import/update/approve/reject/archive) & `apps/worker` (status/risk/capabilities updates via controlled fields) & `apps/proxy` (drift revocation sets `status: "drift_detected"`, `revokedReason`)
- **Fields:**
  - `slug`: `string` (required, unique, lowercase kebab-case)
  - `name`: `string` (required)
  - `description`: `string` (required, max 4000 chars)
  - `sourceType`: `"git"` | `"manifest"` | `"demo"` | `"local_registry"`
  - `sourceUrl`: `string` (optional, validated HTTPS or repo ref)
  - `transport`: `"stdio"` | `"streamable_http"`
  - `upstreamUrl`: `string` (optional, for `streamable_http`)
  - `ownerId`: `ObjectId` ref `users` (required)
  - `status`: `ServerStatus` (default `pending_scan`)
  - `currentVersionId`: `ObjectId` ref `versions` (optional)
  - `approvedVersionId`: `ObjectId` ref `versions` (optional)
  - `approvedBundleHash`: `string` (optional, `sha256:<hex>`)
  - `riskScore`: `number` (`0..100`, default `0`)
  - `riskTier`: `RiskTier` (default `safe`)
  - `capabilities`: `Capability[]` (default `[]`)
  - `tags`: `string[]` (default `[]`)
  - `clusterId`: `string` (optional, populated by AI clustering)
  - `embeddingIndexed`: `boolean` (default `false`)
  - `revokedReason`: `string` (optional)
  - `approvedBy`: `ObjectId` ref `users` (optional)
  - `approvedAt`: `Date` (optional)
  - `lastScannedAt`: `Date` (optional)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes:** `{ slug: 1 }` unique, `{ status: 1, riskTier: 1 }`, `{ tags: 1 }`, `{ capabilities: 1 }`, `{ ownerId: 1 }`, text index on `{ name: "text", description: "text", tags: "text" }`

---

## 3. `versions`
- **Writer:** `apps/api` (create pending version) & `apps/worker` (attach scan summary, bundleHash, diff summary, tools count)
- **Fields:**
  - `serverId`: `ObjectId` ref `servers` (required)
  - `version`: `string` (required, semver or commit SHA)
  - `gitCommit`: `string` (optional)
  - `manifest`: `Record<string, unknown>` (raw validated manifest metadata — never executed)
  - `command`: `string` (optional, sanitized entrypoint for sandbox stdio)
  - `args`: `string[]` (default `[]`)
  - `envKeys`: `string[]` (required env key NAMES only — NEVER secret values)
  - `sandboxImage`: `string` (optional, pinned OCI image reference used by `SandboxRunner` for approved `stdio` servers)
  - `bundleHash`: `string` (optional, canonical `sha256:<hex>` of all tool hashes)
  - `permissionManifest`: `{ shellExec: boolean; fileAccess: string[]; networkEgress: string[]; secretAccess: string[]; capabilities: Capability[] }`
  - `riskScore`: `number` (`0..100`, default `0`)
  - `riskTier`: `RiskTier` (default `safe`)
  - `riskBreakdown`: `Array<{ findingId: string; title: string; category: FindingCategory; severity: Severity; points: number; owaspLlm?: OwaspLlmCategory }>`
  - `status`: `ServerStatus` (default `pending_scan`)
  - `diffFromVersionId`: `ObjectId` ref `versions` (optional)
  - `diffSummary`: `{ addedTools: string[]; removedTools: string[]; modifiedTools: Array<{ name: string; oldHash: string; newHash: string; changedFields: string[] }>; capabilitiesChanged: boolean; approvalRevoked: boolean }` (optional)
  - `createdBy`: `ObjectId` ref `users` (required)
  - `approvedBy`: `ObjectId` ref `users` (optional)
  - `approvedAt`: `Date` (optional)
  - `reviewNote`: `string` (optional)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes:** `{ serverId: 1, version: 1 }` unique, `{ serverId: 1, createdAt: -1 }`, `{ bundleHash: 1 }`

---

## 4. `tools`
- **Writer:** `apps/worker` (upserts scanned tool definitions for a version)
- **Readers:** `apps/api`, `apps/proxy`, `services/ai` (via API)
- **Fields:**
  - `serverId`: `ObjectId` ref `servers` (required)
  - `versionId`: `ObjectId` ref `versions` (required)
  - `name`: `string` (required)
  - `description`: `string` (required, raw untrusted text — UI escapes & highlights hidden chars)
  - `inputSchema`: `Record<string, unknown>` (required)
  - `outputSchema`: `Record<string, unknown>` (optional)
  - `toolHash`: `string` (required, canonical `sha256:<hex>`)
  - `capabilities`: `Capability[]` (default `[]`)
  - `capabilityConfidence`: `number` (`0..1`, optional)
  - `poisonScore`: `number` (`0..1`, optional, from AI classifier)
  - `poisonLabel`: `"benign" | "suspicious" | "malicious"` (optional)
  - `hasHiddenChars`: `boolean` (default `false`)
  - `hiddenCharCount`: `number` (default `0`)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes:** `{ versionId: 1, name: 1 }` unique, `{ serverId: 1, name: 1 }`, `{ toolHash: 1 }`, `{ capabilities: 1 }`

---

## 5. `scans`
- **Writer:** `apps/api` (creates queued scan) & `apps/worker` (updates progress, status, scanner versions, timings, sandbox trace)
- **Fields:**
  - `serverId`: `ObjectId` ref `servers` (required)
  - `versionId`: `ObjectId` ref `versions` (required)
  - `scanType`: `"static" | "sandbox" | "diff" | "full"` (required)
  - `status`: `ScanStatus` (default `queued`)
  - `idempotencyKey`: `string` (required, unique)
  - `jobId`: `string` (optional, BullMQ job ID)
  - `progress`: `number` (`0..100`, default `0`)
  - `stage`: `string` (e.g., `semgrep`, `trivy`, `gitleaks`, `osv`, `poisoning`, `classifier`, `sandbox`, `diff`, `scoring`)
  - `scannerResults`: `Array<{ scanner: string; status: "ok" | "skipped" | "error"; durationMs: number; findingCount: number; version?: string; error?: string }>`
  - `sandboxTimeline`: `Array<{ ts: Date; event: "start" | "fuzz_call" | "syscall" | "network_attempt" | "file_write" | "canary_hit" | "stop" | "cleanup"; detail: string; blocked?: boolean }>`
  - `sinkholeHits`: `Array<{ ts: Date; method: string; url: string; matchedCanary?: string; remoteAddr?: string }>`
  - `riskScore`: `number` (optional, `0..100`)
  - `riskTier`: `RiskTier` (optional)
  - `error`: `string` (optional)
  - `triggeredBy`: `ObjectId` ref `users` (required)
  - `startedAt`: `Date` (optional)
  - `completedAt`: `Date` (optional)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes:** `{ idempotencyKey: 1 }` unique, `{ serverId: 1, createdAt: -1 }`, `{ versionId: 1, scanType: 1 }`, `{ status: 1 }`

---

## 6. `findings`
- **Writer:** `apps/worker` (normalized findings from all scanners) & `apps/proxy` (runtime `drift` / `injection` findings)
- **Fields:**
  - `scanId`: `ObjectId` ref `scans` (optional — null for runtime proxy findings)
  - `serverId`: `ObjectId` ref `servers` (required)
  - `versionId`: `ObjectId` ref `versions` (optional)
  - `toolName`: `string` (optional)
  - `fingerprint`: `string` (required — deterministic dedupe key `sha256(scanner+ruleId+file+line+evidenceHash)`)
  - `scanner`: `string` (e.g., `semgrep`, `trivy`, `gitleaks`, `osv`, `capabilities`, `poisoning`, `typosquat`, `shadowing`, `classifier`, `sandbox`, `diff`, `proxy-drift`, `proxy-injection`)
  - `ruleId`: `string` (required)
  - `category`: `FindingCategory` (required)
  - `severity`: `Severity` (required)
  - `title`: `string` (required)
  - `description`: `string` (required)
  - `file`: `string` (optional)
  - `line`: `number` (optional)
  - `column`: `number` (optional)
  - `evidence`: `string` (optional, redacted if secret, max 4000 chars)
  - `hiddenChars`: `Array<{ codePoint: string; name: string; index: number }>` (default `[]`)
  - `owaspLlm`: `OwaspLlmCategory[]` (default `[]`)
  - `cveIds`: `string[]` (default `[]`)
  - `riskPoints`: `number` (default `0`, exact points contributed to risk score)
  - `aiExplanation`: `string` (optional, generated by AI service, never authoritative)
  - `resolved`: `boolean` (default `false`)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes:** `{ serverId: 1, versionId: 1, severity: 1 }`, `{ scanId: 1 }`, `{ fingerprint: 1, versionId: 1 }` unique sparse, `{ owaspLlm: 1 }`, `{ category: 1 }`

---

## 7. `policies`
- **Writer:** `apps/api` (CRUD + initial seed)
- **Readers:** `apps/api`, `apps/proxy` (cached with Redis invalidation pub/sub or short TTL)
- **Fields:**
  - `ruleId`: `string` (required, unique, e.g., `pol-finance-no-network`)
  - `name`: `string` (required)
  - `description`: `string` (required)
  - `enabled`: `boolean` (default `true`)
  - `priority`: `number` (required, lower evaluates first; `block` still always wins)
  - `effect`: `Decision` (`allow` | `block` | `needs_approval`)
  - `conditions`:
    - `agentIds`: `string[]` (optional, empty = any)
    - `agentTags`: `string[]` (optional, any tag match)
    - `agentNamePattern`: `string` (optional regex)
    - `serverIds`: `string[]` (optional, empty = any)
    - `serverSlugs`: `string[]` (optional)
    - `toolNamePattern`: `string` (optional regex)
    - `capabilitiesAny`: `Capability[]` (optional)
    - `capabilitiesAll`: `Capability[]` (optional)
    - `capabilitiesMax`: `Capability[]` (optional — tool caps must be subset of this list)
    - `riskTiers`: `RiskTier[]` (optional)
    - `argumentPatterns`: `Array<{ path?: string; regex: string; negate?: boolean }>` (optional)
  - `isSystem`: `boolean` (default `false` — protects built-in invariants)
  - `createdBy`: `ObjectId` ref `users` (optional for seeded rules)
  - `updatedBy`: `ObjectId` ref `users` (optional)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes:** `{ ruleId: 1 }` unique, `{ enabled: 1, priority: 1 }`

---

## 8. `approvals`
- **Writer:** `apps/proxy` (creates `pending` approval requests for risky tool calls) & `apps/api` (resolves to `approved`/`denied`) & background sweeper/proxy (`expired` on timeout)
- **Fields:**
  - `traceId`: `string` (required, unique per pending call)
  - `agentId`: `ObjectId` ref `agents` (required)
  - `serverId`: `ObjectId` ref `servers` (required)
  - `versionId`: `ObjectId` ref `versions` (required)
  - `toolName`: `string` (required)
  - `toolHash`: `string` (required)
  - `sanitizedArgs`: `Record<string, unknown>` (redacted secrets)
  - `ruleId`: `string` (required)
  - `reason`: `string` (required)
  - `riskTier`: `RiskTier` (required)
  - `capabilities`: `Capability[]` (required)
  - `anomalyScore`: `number` (optional, `0..1`)
  - `status`: `ApprovalStatus` (default `pending`)
  - `requestedAt`: `Date` (required)
  - `expiresAt`: `Date` (required)
  - `resolvedBy`: `ObjectId` ref `users` (optional)
  - `resolvedAt`: `Date` (optional)
  - `resolutionNote`: `string` (optional)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes:** `{ status: 1, expiresAt: 1 }`, `{ traceId: 1 }` unique, `{ agentId: 1, createdAt: -1 }`, `{ serverId: 1, createdAt: -1 }`

---

## 9. `agents`
- **Writer:** `apps/api`
- **Readers:** `apps/api`, `apps/proxy`
- **Fields:**
  - `name`: `string` (required, unique)
  - `description`: `string` (optional)
  - `tags`: `string[]` (default `[]`, e.g., `["finance"]`, `["production"]`)
  - `ownerId`: `ObjectId` ref `users` (required)
  - `apiKeys`: `Array<{ keyId: string; label: string; keyPrefix: string; keyHash: string; revoked: boolean; revokedAt?: Date; lastUsedAt?: Date; createdAt: Date; expiresAt?: Date }>`
    - **Security:** `keyHash = HMAC-SHA256(AGENT_KEY_PEPPER, rawApiKey)`. Raw key is **never stored** and returned **once** upon creation/rotation.
  - `allowedServerIds`: `ObjectId[]` (optional explicit allowlist)
  - `rateLimitPerMin`: `number` (default `60`)
  - `enabled`: `boolean` (default `true`)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes:** `{ name: 1 }` unique, `{ "apiKeys.keyHash": 1 }` unique sparse, `{ "apiKeys.keyPrefix": 1 }`, `{ tags: 1 }`

---

## 10. `tool_calls`
- **Writer:** `apps/proxy`
- **Readers:** `apps/api`, `services/ai` (via API for anomaly baseline)
- **Fields:**
  - `traceId`: `string` (required, indexed)
  - `agentId`: `ObjectId` ref `agents` (required)
  - `agentName`: `string` (denormalized for fast UI queries)
  - `serverId`: `ObjectId` ref `servers` (optional — null if unknown server)
  - `serverSlug`: `string` (optional)
  - `versionId`: `ObjectId` ref `versions` (optional)
  - `toolName`: `string` (required)
  - `expectedHash`: `string` (optional)
  - `observedHash`: `string` (optional)
  - `hashMatched`: `boolean` (required)
  - `decision`: `Decision` (required)
  - `ruleId`: `string` (required)
  - `ruleName`: `string` (required)
  - `reason`: `string` (required)
  - `capabilities`: `Capability[]` (default `[]`)
  - `riskTier`: `RiskTier` (default `safe`)
  - `anomalyScore`: `number` (optional, `0..1`)
  - `anomalyDegraded`: `boolean` (default `false`)
  - `injectionDetected`: `boolean` (default `false`)
  - `secretsRedacted`: `boolean` (default `false`)
  - `approvalId`: `ObjectId` ref `approvals` (optional)
  - `sanitizedArgs`: `Record<string, unknown>` (redacted)
  - `resultSummary`: `string` (truncated, redacted, max 1000 chars)
  - `latencyMs`: `number` (required)
  - `status`: `"ok" | "blocked" | "error" | "timeout"` (required)
  - `createdAt`: `Date` (required)
- **Indexes:** `{ traceId: 1 }`, `{ createdAt: -1 }`, `{ agentId: 1, createdAt: -1 }`, `{ serverId: 1, createdAt: -1 }`, `{ decision: 1, createdAt: -1 }`, `{ toolName: 1, createdAt: -1 }`

---

## 11. `audit_log` (Append-Only, Hash-Chained)
- **Writer:** `apps/proxy` (tool call/drift/block events) & `apps/api` (auth/role/policy/approval/server/agent admin events) — **never updated or deleted!**
- **Readers:** `apps/api` (UI, export, hash-chain verification)
- **Hash-Chain Spec:**
  - `sequence`: strictly monotonically increasing integer (`1, 2, 3, ...`) maintained atomically using a counter doc or Redis sequence lock with unique index.
  - `prevHash`: `"GENESIS"` for `sequence === 1`, otherwise the `entryHash` of `sequence - 1`.
  - `entryHash`: `sha256:${SHA256(canonicalJson({ sequence, timestamp, actorType, actorId, action, resourceType, resourceId, traceId, metadata, prevHash }))}`.
- **Fields:**
  - `sequence`: `number` (required, unique)
  - `timestamp`: `Date` (required)
  - `actorType`: `"user" | "agent" | "system" | "proxy" | "worker"`
  - `actorId`: `string` (required)
  - `actorLabel`: `string` (optional)
  - `action`: `string` (e.g., `server.approved`, `tool_call.blocked`, `drift.detected`, `policy.updated`, `user.role_changed`, `agent.key_created`, `approval.resolved`, `auth.otp_verified`)
  - `resourceType`: `string` (required)
  - `resourceId`: `string` (required)
  - `traceId`: `string` (optional)
  - `metadata`: `Record<string, unknown>` (redacted — never contains secrets/OTPs/API keys)
  - `prevHash`: `string` (required)
  - `entryHash`: `string` (required, unique)
- **Indexes:** `{ sequence: 1 }` unique, `{ entryHash: 1 }` unique, `{ timestamp: -1 }`, `{ action: 1, timestamp: -1 }`, `{ resourceType: 1, resourceId: 1 }`, `{ traceId: 1 }`

---

## 12. `alerts`
- **Writer:** `apps/proxy` (drift, injection, anomaly, repeated blocks) & `apps/worker` (critical findings, canary exfiltration) & `apps/api` (acknowledge/resolve)
- **Fields:**
  - `type`: `"drift" | "poisoning" | "exfiltration" | "injection" | "anomaly" | "critical_finding" | "policy_violation" | "system"`
  - `severity`: `Severity` (required)
  - `title`: `string` (required)
  - `message`: `string` (required)
  - `serverId`: `ObjectId` ref `servers` (optional)
  - `versionId`: `ObjectId` ref `versions` (optional)
  - `agentId`: `ObjectId` ref `agents` (optional)
  - `traceId`: `string` (optional)
  - `findingId`: `ObjectId` ref `findings` (optional)
  - `status`: `"open" | "acknowledged" | "resolved"` (default `open`)
  - `acknowledgedBy`: `ObjectId` ref `users` (optional)
  - `acknowledgedAt`: `Date` (optional)
  - `resolvedBy`: `ObjectId` ref `users` (optional)
  - `resolvedAt`: `Date` (optional)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes:** `{ status: 1, severity: 1, createdAt: -1 }`, `{ type: 1, createdAt: -1 }`, `{ serverId: 1, createdAt: -1 }`

---

## 13. `llm_model_events`
- **Writer:** `apps/api` (idempotent event ingestion from `services/ai`)
- **Fields:**
  - `eventId`: `string` (required, unique)
  - `timestamp`: `Date` (required)
  - `task`: `"explain" | "assistant" | "system"` (required)
  - `trigger`: `string` (required)
  - `eventType`: `string` (required)
  - `oldModel`: `string` (nullable)
  - `newModel`: `string` (nullable)
  - `reason`: `string` (required)
  - `actorLabel`: `string` (nullable)
  - `testResults`: `object` (nullable)
  - `alertId`: `ObjectId` ref `alerts` (optional)
  - `auditRecorded`: `boolean` (default `false`)
  - `emailStatus`: `"sent" | "skipped" | "failed" | "not_required"` (default `"not_required"`)
  - `emailError`: `string` (nullable)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes:** `{ eventId: 1 }` unique, `{ timestamp: -1 }`, `{ task: 1, timestamp: -1 }`
