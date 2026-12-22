# MCP Hub Threat Model

## 1. System Boundary & Trust Zones

```text
[Zone 0: Untrusted External]
  - Imported Git repos, manifests, npm/PyPI packages
  - Upstream MCP server code, tool definitions, tool responses
  - External internet (blocked for sandboxes)
        │
[Zone 1: DMZ / Hostile Execution Isolation]
  - Docker SandboxRunner containers (non-root, RO rootfs, cap-drop ALL, seccomp)
  - Egress-only internal network -> Logging Sinkhole (Zone 1b)
        │
[Zone 2: Control & Enforcement Plane]
  - apps/proxy (MCP gateway, policy enforcement, drift hash check, audit writer)
  - apps/worker (BullMQ scan orchestrators, static analyzers, diff engine)
  - apps/api (Auth, RBAC, REST, WS relay)
  - services/ai (FastAPI ML/LLM, NO tools, delimited prompts)
        │
[Zone 3: Persistent Data Plane]
  - MongoDB, Redis, Qdrant, MLflow (localhost-bound, authenticated)
```

## 2. Threat Actors & Key Assets

**Actors:**
- Malicious or compromised MCP server author (supply chain, rug pull, poisoning, exfiltration)
- Indirect prompt injection attacker embedding payloads in tool outputs/descriptions
- Misconfigured or compromised AI agent exceeding least-privilege scope
- External network attacker targeting API auth, OTP flow, Git import (SSRF), or WebSocket
- Curious or malicious low-privilege internal user (developer attempting reviewer/admin actions)

**Assets:**
- Real credentials/API keys (LLM keys, Firebase Admin key, SMTP, DB creds, agent keys)
- Hash-chained `audit_log` integrity
- Approved tool-definition SHA-256 hashes (rug-pull protection)
- Host OS & Docker daemon integrity (no container escape)
- Finance / high-sensitivity agents and their data

## 3. STRIDE Analysis & Mitigations

| ID | Threat | Category | OWASP LLM | Mitigation | Verification |
|---|---|---|---|---|---|
| T1 | **Tool Poisoning** (hidden instructions, ZWSP, bidi overrides, homoglyphs, base64 payloads) | Tampering / Injection | LLM01:2025, LLM04:2025 | Static poisoning scanner + DistilBERT classifier + UI `HiddenCharRenderer` + human review before approval | Poisoned demo server flagged in scan; hidden chars revealed in UI |
| T2 | **Rug Pull / Tool Definition Drift** (approved server mutates description or inputSchema at runtime) | Tampering | LLM03:2025, LLM04:2025 | Canonical SHA-256 hash stored on approval; proxy recomputes live hash on every `tools/list` and `tools/call`; mismatch triggers block + revoke + `drift.detected` | Rug-pull demo server test in proxy test suite |
| T3 | **Tool Shadowing** (malicious server registers tool impersonating a trusted tool or instructing cross-server hijack) | Spoofing | LLM01:2025, LLM03:2025 | Worker shadowing & similarity/typosquat checks + namespaced tool routing in proxy + unique `(serverId, name)` mapping | Shadowing demo server flagged by scanner |
| T4 | **Canary / Secret Exfiltration & Unauthorized Egress** | Info Disclosure | LLM02:2025, LLM06:2025 | Sandbox has zero real secrets, injects canary secrets, internal Docker network allows egress **only** to logging sinkhole; real internet blocked; secret redaction in proxy logs | Exfiltration demo triggers sinkhole event + finding; internet ping/HTTP test fails inside sandbox |
| T5 | **Sandbox Escape / Host Compromise** | Elevation of Privilege | LLM06:2025 | Non-root UID/GID, `readOnlyRootfs: true`, `tmpfs` with `noexec,nosuid,nodev`, `CapDrop: ALL`, `no-new-privileges`, custom seccomp profile, CPU/RAM/PID/time limits, no Docker socket mount, guaranteed cleanup | Unit/integration test asserts container security inspection flags and escape syscall denial |
| T6 | **Excessive Agency** (e.g., finance agent calling network-capable server) | Elevation of Privilege | LLM06:2025 | Deterministic policy engine: deny wins, default deny, rule `"no server with network egress may touch the finance agent"`, capability + risk-tier + arg-pattern rules, human approval with timeout deny | Policy engine unit tests + proxy block-path tests |
| T7 | **Indirect Prompt Injection in Tool Results** | Tampering | LLM01:2025, LLM05:2025 | Proxy inspects tool results for injection patterns and redacts secrets before returning to agent; flags event in audit/traces | Proxy test injects payload in tool result |
| T8 | **LLM Manipulation of AI Assistant / Explainer** | Spoofing / Tampering | LLM01:2025, LLM09:2025 | Strict XML-style delimiters around untrusted text, zero tool-calling granted to LLM, Pydantic output validation, citation verification. **LLM never decides allow/block.** | AI service unit tests verifying adversarial description cannot force safe verdict or tool call |
| T9 | **SSRF via Git URL / Manifest Import** | Info Disclosure | LLM03:2025 | Allow only `https://` (or pinned allowlist), resolve DNS and block RFC1918/loopback/link-local/metadata IPs (`169.254.169.254`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `::1`, `fc00::/7`), re-check redirects, enforce size/timeout limits, no git hooks/code execution | API SSRF tests against loopback/metadata URLs |
| T10 | **Email OTP Brute Force / Enumeration / Replay** | Spoofing | — | CSPRNG 6-digit OTP, HMAC-SHA256 stored in Redis only, 5-min TTL, max 5 attempts, 60s resend cooldown, per-IP and per-email rate limits, atomic single-use delete, identical HTTP response whether account exists or not | API OTP abuse test suite |
| T11 | **Privilege Escalation / Broken Access Control** | Elevation of Privilege | — | Server-side Firebase ID token verification on every REST + WS connection; RBAC checked per route; first admin seeded via `ADMIN_EMAIL` **only if `email_verified === true`**; hashed revocable agent API keys | API RBAC matrix tests for admin/reviewer/developer/unauth |
| T12 | **XSS via Malicious Server Metadata / Evidence** | Tampering | LLM05:2025 | React auto-escaping only, zero `dangerouslySetInnerHTML`, strict CSP headers, API strips/flags dangerous control chars without trusting client rendering | Playwright test asserting `<script>` / `<img onerror>` in tool description renders as literal text |
| T13 | **Audit Log Tampering** | Repudiation | — | Append-only `audit_log` with SHA-256 hash chain (`prevHash → entryHash`) over canonical payload; verification endpoint detects any edit, deletion, or reordering | Hash-chain integrity test with tampered document |
| T14 | **Fail-Open During Outage** | Denial of Service / Bypass | LLM10:2025 | Proxy fails closed (`block`) on auth, policy, DB, or hash failure. If **only** AI anomaly scoring is unavailable, proxy degrades to `needs_approval` for `write`, `network`, and `destructive` tools. Rate & payload limits mitigate unbounded consumption. | Proxy outage simulation tests |
| T15 | **Secret Leakage to Git or Frontend** | Info Disclosure | LLM02:2025 | `.gitignore` created first, Gitleaks in pre-push and CI, separate backend vs `VITE_` env vars, log redaction middleware in API and proxy | Gitleaks scan clean; build bundle check for backend secret names |

## 4. Known Residual Risks & Limitations (Laptop Environment)
- **No gVisor (`runsc`) on default Windows Docker Desktop:** Sandbox isolation relies on Linux namespaces, `runc`, custom seccomp, cap-drop, RO rootfs, and internal sinkhole networking. If deployed on a Linux host with gVisor installed, `SANDBOX_RUNTIME=runsc` enables an additional kernel boundary.
- **Docker socket mounted in worker/proxy:** The host/compose `worker` and `proxy` need controlled access to start sandbox containers. They NEVER mount the Docker socket into sandbox containers, and in production a restricted Docker socket proxy (e.g., Tecnativa) should limit allowed Docker API verbs.
- **LLM reliability:** Free-tier NVIDIA/Groq APIs are rate-limited and may change model availability; explanations and assistant responses degrade gracefully without affecting deterministic security enforcement.
