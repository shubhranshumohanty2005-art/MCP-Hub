# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.0.x` | Yes |
| `< 1.0.0` (pre-release development branches) | No — please upgrade to the latest release |

## Reporting a Vulnerability

**Please do NOT report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

To report a vulnerability privately:

1. Open a private draft advisory via [GitHub Security Advisories](https://github.com/shubhranshumohanty2005-art/MCP-Hub/security/advisories/new).
2. Include:
   - Affected component (e.g., `apps/proxy`, `apps/api`, `apps/worker`, `services/ai`, `packages/policy-engine`, `packages/sandbox-runner`, `.github/actions/mcp-guard`) and commit or release tag
   - Description of the vulnerability and potential impact (e.g., policy bypass, sandbox escape, SSRF, secret exposure, auth bypass, prompt/tool-description poisoning evasion)
   - Minimal reproduction steps or proof-of-concept using **synthetic/canary values only** (never real credentials or third-party data)
   - Suggested remediation, if you have one

### Response Expectations

MCP Hub is an open-source project maintained on a best-effort basis without a paid bug bounty program:

- **Acknowledgment:** Best effort within **72 hours** of report receipt.
- **Triage & Assessment:** Within **7 days**, we aim to confirm reproducibility, severity, and affected versions.
- **Remediation & Disclosure:** Fixes are developed privately on a security branch and released with credit to the reporter (if desired) once validated.

## Scope

In scope:
- Authentication, Email OTP, RBAC, or Firebase token verification bypasses in `apps/api`
- Policy evaluation, fail-closed, or tool-hash drift (rug-pull) bypasses in `apps/proxy` or `packages/policy-engine`
- Container escape, secret leakage, or network isolation bypasses in `packages/sandbox-runner`, `infra/seccomp/`, or `infra/sinkhole/`
- SSRF or archive-extraction flaws in registry import pipelines
- Command injection or rule bypasses in `apps/worker` scanner integrations
- Model artifact integrity verification issues (e.g., `model-v1.0.0` SHA-256 verification) or internal token auth bypasses in `services/ai`
- XSS or server-side secret exposure in `apps/web`
- Supply-chain issues in `.github/actions/mcp-guard` or repository workflows

Out of scope:
- Findings against third-party services not controlled by MCP Hub (e.g., Firebase, MongoDB Atlas, Groq, NVIDIA, GitHub)
- Vulnerabilities intentionally present inside the harmless synthetic fixtures under `demo-servers/` (`poisoned-description`, `rug-pull`, `shadowing`, `exfiltration`)
- Denial-of-service reports that require exhausting host hardware resources without a specific algorithmic flaw

## Security Model & Known Trade-Offs

- **Default host binding:** All Docker Compose ports bind strictly to `127.0.0.1` by default.
- **Fail-closed defaults:** Proxy tool calls, policy checks, auth verification, and tool-definition hash comparisons fail closed on errors or missing data.
- **Sandbox runtime:** On Linux hosts with gVisor (`runsc`), `DockerSandboxRunner` uses `runsc`. On default Windows Docker Desktop (where `runsc` is unavailable), sandboxes run with hardened `runc`, `infra/seccomp/mcp-sandbox.json`, `CapDrop: ALL`, `no-new-privileges`, read-only rootfs, resource limits, canary secrets, and an `internal: true` sinkhole network.
- **Docker socket access:** `proxy` and `worker` mount `/var/run/docker.sock` to spawn isolated sandbox containers. Sandboxed MCP servers **never** receive the Docker socket or real credentials. Multi-tenant production deployments should place a restricted Docker socket proxy in front of the daemon.
- **Client-side secrets:** Only public `VITE_FIREBASE_*` and endpoint URLs are passed into the web build. Server-side secrets (`FIREBASE_PRIVATE_KEY`, `INTERNAL_SERVICE_TOKEN`, `OTP_HMAC_SECRET`, `AGENT_KEY_PEPPER`, `NVIDIA_API_KEY`, `GROQ_API_KEY`) stay strictly server-side.
- **Model integrity:** Release artifact `model-v1.0.0` is verified against its pinned SHA-256 digest (`2c808ef47d313cc8ebe7d7279ae8f0e03b3f470af1f0ab74e91357aeb43c9780`) during setup/build; missing or mismatched artifacts fail closed.

## Safe Harbor

Good-faith security research conducted on your own local MCP Hub instance following this policy will not be met with legal action from the maintainer. Do not test against systems or accounts you do not own.
