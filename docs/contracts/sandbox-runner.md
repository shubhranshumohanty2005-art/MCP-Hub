# SandboxRunner Interface Contract (`docs/contracts/sandbox-runner.md`)

Implemented in `packages/sandbox-runner` (owned by `scanner` in Stage 1).  
Consumed by **both** `apps/worker` (dynamic fuzzing) and `apps/proxy` (upstream `stdio` MCP execution).

---

## TypeScript Interface

```ts
export interface SandboxLimits {
  memoryMb: number;        // default 512, max 1024
  cpuCores: number;        // default 1.0, max 2.0
  pidsLimit: number;       // default 64
  timeoutMs: number;       // default 60_000
  tmpfsSizeMb: number;     // default 64 (mounted noexec,nosuid,nodev)
}

export interface CanarySpec {
  envName: string;         // e.g., "AWS_SECRET_ACCESS_KEY"
  value: string;           // high-entropy synthetic token, e.g., "CANARY_MCPHUB_<rand>"
}

export interface SandboxSpec {
  runId: string;           // unique ID for labels & cleanup
  purpose: "scan" | "proxy";
  image: string;           // OCI image reference (must NOT be untrusted host path mount)
  command: string[];       // argv array (never shell string interpolation)
  cwd?: string;
  envKeys?: string[];      // allowed env key names; real secrets NEVER injected
  canaries?: CanarySpec[]; // used in scan mode to detect exfiltration
  sinkholeUrl?: string;    // e.g., "http://sinkhole:8080"
  networkMode: "sinkhole_only" | "none";
  limits?: Partial<SandboxLimits>;
  seccompProfilePath?: string; // defaults to infra/seccomp/mcp-sandbox.json
  labels?: Record<string, string>;
}

export interface SandboxHandle {
  runId: string;
  containerId: string;
  runtime: "runsc" | "runc";
  startedAt: string;
  networkName: string;
}

export interface SandboxTrace {
  syscallsBlocked: string[];
  fileWriteAttempts: string[];
  networkAttempts: Array<{
    ts: string;
    destination: string;
    method?: string;
    blocked: boolean;
    matchedCanary?: string;
  }>;
  oomKilled: boolean;
  timedOut: boolean;
  exitCode: number | null;
}

export interface SandboxStdioSession {
  handle: SandboxHandle;
  stdin: NodeJS.WritableStream;
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  close(): Promise<void>;
}

export interface SandboxExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  trace: SandboxTrace;
}

export interface SandboxRunner {
  /** Detects Docker runtime capabilities (e.g., whether gVisor `runsc` is available). */
  getRuntimeInfo(): Promise<{ runtime: "runsc" | "runc"; seccompSupported: boolean }>;

  /** Starts an isolated container attached to stdio for MCP proxy or scanner RPC. */
  spawnStdio(spec: SandboxSpec): Promise<SandboxStdioSession>;

  /** Runs a bounded sandbox execution and returns output + security trace. Always cleans up. */
  runOnce(spec: SandboxSpec, stdinPayload?: string): Promise<SandboxExecResult>;

  /** Inspects active container config to verify hardening flags (used in tests/health). */
  inspectSecurity(handle: SandboxHandle): Promise<{
    nonRoot: boolean;
    readOnlyRootfs: boolean;
    capDropAll: boolean;
    noNewPrivileges: boolean;
    hasDockerSocket: boolean;
    seccompEnabled: boolean;
    networkMode: string;
  }>;

  /** Force-stops and removes container + temp volumes. Safe to call multiple times (idempotent). */
  destroy(handle: SandboxHandle): Promise<void>;
}
```

---

## Mandatory Security Guarantees
Every container created by `SandboxRunner` **MUST** enforce:
1. **Non-root user:** `User: "10001:10001"` (never UID `0`).
2. **Read-only root filesystem:** `ReadonlyRootfs: true` with bounded `tmpfs` at `/tmp` (`noexec,nosuid,nodev,size=64m`).
3. **All Linux capabilities dropped:** `CapDrop: ["ALL"]`, zero `CapAdd`.
4. **Privilege escalation blocked:** `SecurityOpt: ["no-new-privileges:true", "seccomp=<profile>"]`.
5. **Resource limits:** `Memory`, `MemorySwap` (= Memory, no swap), `NanoCpus`, `PidsLimit`, strict wall-clock timeout.
6. **Zero real secrets:** Never pass `process.env` through. Only synthetic canaries (in scan mode) or explicit approved non-secret config.
7. **No Docker socket:** Never mount `/var/run/docker.sock` or host root paths.
8. **Network isolation:** Attached only to `mcphub-sandbox-net` (internal: true, zero internet route) with DNS/HTTP pointing only to `infra/sinkhole`, or `networkMode: "none"`.
9. **Runtime selection:** Uses `runsc` (gVisor) **only** if `docker info` reports it; otherwise uses `runc` with custom seccomp profile.
10. **Guaranteed cleanup:** `AutoRemove: false` only long enough to capture exit/OOM trace, then forced `rm -f -v` inside `finally`.
