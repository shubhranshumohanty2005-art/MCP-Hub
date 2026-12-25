# Redis Events & WebSocket Relay Contract (`docs/contracts/events.md`)

**Transport:** Redis Pub/Sub → `apps/api` WebSocket server (`ws://localhost:4000/ws`).  
**Authentication:** Clients pass Firebase ID token on WS handshake via `Sec-WebSocket-Protocol` or `?token=<idToken>` (preferred: first `auth` frame within 5 seconds before any event is sent — API validates via `admin.auth().verifyIdToken(token, true)`). Unauthenticated or expired tokens close with code `4401`.  
**Authorization:** Events contain no secrets or raw API keys. Clients receive only events their role permits (`developer+` receives operational events; sensitive audit metadata stays redacted).  
**Keepalive:** Server pings every `25s`; disconnects stale sockets after `2` missed pongs.

---

## Common Envelope
Every message published to Redis channel `mcphub:events` (and individual typed channel `mcphub:events:<eventType>`) and forwarded over WebSocket uses this JSON envelope:

```ts
export interface HubEvent<T extends HubEventType = HubEventType, P = unknown> {
  eventId: string;       // UUID v4
  type: T;
  timestamp: string;     // ISO-8601 UTC
  source: "worker" | "proxy" | "api";
  traceId?: string;
  payload: P;
}
```

---

## Event Types & Payloads

### 1. `scan.progress`
- **Publisher:** `apps/worker`
- **Payload:**
```ts
{
  scanId: string;
  serverId: string;
  versionId: string;
  scanType: "static" | "sandbox" | "diff" | "full";
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  progress: number;          // 0..100
  stage: string;             // semgrep | trivy | gitleaks | osv | capabilities | poisoning | typosquat | classifier | sandbox | diff | scoring
  message?: string;
  riskScore?: number;        // set on completion
  riskTier?: "safe" | "low" | "medium" | "high" | "critical";
}
```

### 2. `finding.created`
- **Publisher:** `apps/worker` (and `apps/proxy` for runtime drift/injection)
- **Payload:**
```ts
{
  findingId: string;
  scanId?: string;
  serverId: string;
  versionId?: string;
  scanner: string;
  category: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  title: string;
  owaspLlm: string[];
  riskPoints: number;
}
```

### 3. `drift.detected`
- **Publisher:** `apps/proxy` (and `apps/worker` on version diff revocation)
- **Payload:**
```ts
{
  alertId: string;
  serverId: string;
  serverSlug: string;
  versionId: string;
  toolName: string;
  expectedHash: string;
  observedHash: string;
  actionTaken: "blocked_and_revoked";
  agentId?: string;
  traceId?: string;
}
```

### 4. `approval.requested`
- **Publisher:** `apps/proxy`
- **Payload:**
```ts
{
  approvalId: string;
  traceId: string;
  agentId: string;
  agentName: string;
  serverId: string;
  serverSlug: string;
  toolName: string;
  riskTier: "safe" | "low" | "medium" | "high" | "critical";
  capabilities: Array<"read" | "write" | "network" | "destructive">;
  ruleId: string;
  reason: string;
  expiresAt: string;         // ISO-8601 UTC
  sanitizedArgs: Record<string, unknown>;
}
```

### 5. `approval.resolved`
- **Publisher:** `apps/api` (or `apps/proxy` on timeout expiration)
- **Payload:**
```ts
{
  approvalId: string;
  traceId: string;
  status: "approved" | "denied" | "expired";
  resolvedBy?: string;       // user email or "system:timeout"
  note?: string;
  resolvedAt: string;
}
```

> **Note:** `apps/proxy` also subscribes directly to `mcphub:approvals:<approvalId>` in Redis so waiting tool calls unblock immediately upon reviewer action without polling MongoDB!

### 6. `call.blocked`
- **Publisher:** `apps/proxy`
- **Payload:**
```ts
{
  traceId: string;
  agentId: string;
  agentName: string;
  serverId?: string;
  serverSlug?: string;
  toolName: string;
  ruleId: string;
  ruleName: string;
  reason: string;
  riskTier: "safe" | "low" | "medium" | "high" | "critical";
  hashMatched: boolean;
  latencyMs: number;
}
```

### 7. `call.logged`
- **Publisher:** `apps/proxy`
- **Payload:**
```ts
{
  traceId: string;
  agentId: string;
  agentName: string;
  serverId?: string;
  serverSlug?: string;
  toolName: string;
  decision: "allow" | "block" | "needs_approval";
  status: "ok" | "blocked" | "error" | "timeout";
  ruleId: string;
  latencyMs: number;
  anomalyScore?: number;
  injectionDetected: boolean;
}
```

### 8. `llm.model_changed`
- **Publisher:** `apps/api` (when ingesting LLM registry events from `services/ai`)
- **Payload:**
```ts
{
  eventId: string;
  task: "explain" | "assistant" | "system";
  eventType: string;
  oldModel?: string | null;
  newModel?: string | null;
  reason: string;
  alertId?: string;
}
```
