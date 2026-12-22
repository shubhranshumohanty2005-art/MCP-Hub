export interface SandboxLimits {
  memoryMb: number;
  cpuCores: number;
  pidsLimit: number;
  timeoutMs: number;
  tmpfsSizeMb: number;
}

export interface CanarySpec {
  envName: string;
  value: string;
}

export interface SandboxSpec {
  runId: string;
  purpose: "scan" | "proxy";
  image: string;
  command: string[];
  cwd?: string;
  envKeys?: string[];
  canaries?: CanarySpec[];
  sinkholeUrl?: string;
  networkMode: "sinkhole_only" | "none";
  limits?: Partial<SandboxLimits>;
  seccompProfilePath?: string;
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

export interface SandboxSecurityInspection {
  nonRoot: boolean;
  readOnlyRootfs: boolean;
  capDropAll: boolean;
  noNewPrivileges: boolean;
  hasDockerSocket: boolean;
  seccompEnabled: boolean;
  networkMode: string;
}

export interface SandboxRunner {
  getRuntimeInfo(): Promise<{ runtime: "runsc" | "runc"; seccompSupported: boolean }>;
  spawnStdio(spec: SandboxSpec): Promise<SandboxStdioSession>;
  runOnce(spec: SandboxSpec, stdinPayload?: string): Promise<SandboxExecResult>;
  inspectSecurity(handle: SandboxHandle): Promise<SandboxSecurityInspection>;
  destroy(handle: SandboxHandle): Promise<void>;
}
