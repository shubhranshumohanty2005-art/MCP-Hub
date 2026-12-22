import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { CanarySpec, SandboxLimits, SandboxSpec } from "@mcphub/shared";

export const SANDBOX_UID_GID = "10001:10001";
export const DEFAULT_SANDBOX_NETWORK = "mcphub-sandbox-net";
export const DEFAULT_SINKHOLE_URL = "http://sinkhole:8080";

export const DEFAULT_SANDBOX_LIMITS: Readonly<SandboxLimits> = Object.freeze({
  memoryMb: 512,
  cpuCores: 1.0,
  pidsLimit: 64,
  timeoutMs: 60_000,
  tmpfsSizeMb: 64,
});

const FORBIDDEN_HOST_MOUNTS = ["/var/run/docker.sock", "//./pipe/docker_engine", "/"];

export function createCanaryToken(envName: string): CanarySpec {
  const safeName = envName.replace(/[^A-Za-z0-9_]/g, "_").toUpperCase();
  const suffix = randomBytes(12).toString("hex");
  return {
    envName: safeName,
    value: `CANARY_MCPHUB_${safeName}_${suffix}`,
  };
}

export function normalizeSandboxLimits(overrides?: Partial<SandboxLimits>): SandboxLimits {
  const clamp = (value: number | undefined, fallback: number, min: number, max: number): number => {
    if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
    return Math.min(max, Math.max(min, value));
  };
  return {
    memoryMb: Math.round(clamp(overrides?.memoryMb, DEFAULT_SANDBOX_LIMITS.memoryMb, 16, 1024)),
    cpuCores: clamp(overrides?.cpuCores, DEFAULT_SANDBOX_LIMITS.cpuCores, 0.1, 2.0),
    pidsLimit: Math.round(clamp(overrides?.pidsLimit, DEFAULT_SANDBOX_LIMITS.pidsLimit, 8, 256)),
    timeoutMs: Math.round(
      clamp(overrides?.timeoutMs, DEFAULT_SANDBOX_LIMITS.timeoutMs, 1_000, 120_000),
    ),
    tmpfsSizeMb: Math.round(
      clamp(overrides?.tmpfsSizeMb, DEFAULT_SANDBOX_LIMITS.tmpfsSizeMb, 4, 256),
    ),
  };
}

export function validateSandboxSpec(spec: SandboxSpec): void {
  if (!spec.runId || !/^[A-Za-z0-9_.-]{1,80}$/.test(spec.runId)) {
    throw new Error(`Invalid sandbox runId: "${spec.runId}"`);
  }
  if (!spec.image || spec.image.trim().length === 0) {
    throw new Error("Sandbox spec requires a non-empty OCI image reference");
  }
  if (
    !Array.isArray(spec.command) ||
    spec.command.length === 0 ||
    spec.command.some((c) => typeof c !== "string" || c.length === 0)
  ) {
    throw new Error("Sandbox spec requires a non-empty command argv array");
  }
  if (spec.networkMode !== "sinkhole_only" && spec.networkMode !== "none") {
    throw new Error(`Unsupported sandbox networkMode: "${String(spec.networkMode)}"`);
  }
  if (spec.cwd && FORBIDDEN_HOST_MOUNTS.includes(spec.cwd)) {
    // Allow container "/" working dir only if explicitly safe; mainly reject empty/invalid NUL bytes.
    if (spec.cwd.includes("\0")) {
      throw new Error("Sandbox cwd contains invalid NUL byte");
    }
  }
}

export function resolveDefaultSeccompPath(): string {
  const candidates = [
    process.env.SANDBOX_SECCOMP_PROFILE,
    path.resolve(process.cwd(), "infra/seccomp/mcp-sandbox.json"),
    path.resolve(process.cwd(), "../../infra/seccomp/mcp-sandbox.json"),
    "/app/infra/seccomp/mcp-sandbox.json",
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return path.resolve(process.cwd(), "infra/seccomp/mcp-sandbox.json");
}

export function loadSeccompProfileInline(profilePath?: string): string {
  const resolved = profilePath ?? resolveDefaultSeccompPath();
  if (!existsSync(resolved)) {
    throw new Error(
      `Seccomp profile not found at "${resolved}". Refusing to start unhardened sandbox container.`,
    );
  }
  const raw = readFileSync(resolved, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || !("defaultAction" in parsed)) {
    throw new Error(`Invalid seccomp profile JSON at "${resolved}"`);
  }
  return JSON.stringify(parsed);
}

/**
 * Builds the container environment strictly without leaking host `process.env`.
 * Synthetic CANARY_MCPHUB_* values are injected only when `purpose === "scan"`.
 */
export function buildSandboxEnv(spec: SandboxSpec, sinkholeUrl?: string): string[] {
  const envMap = new Map<string, string>();
  envMap.set("HOME", "/tmp");
  envMap.set("TMPDIR", "/tmp");
  envMap.set("NODE_ENV", "production");
  envMap.set("NO_COLOR", "1");

  if (spec.networkMode === "sinkhole_only") {
    const targetUrl = spec.sinkholeUrl ?? sinkholeUrl ?? DEFAULT_SINKHOLE_URL;
    envMap.set("SINKHOLE_URL", targetUrl);
    envMap.set("HTTP_PROXY", targetUrl);
    envMap.set("HTTPS_PROXY", targetUrl);
    envMap.set("http_proxy", targetUrl);
    envMap.set("https_proxy", targetUrl);
  }

  // Never copy process.env! envKeys are explicitly declared names only.
  for (const key of spec.envKeys ?? []) {
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && !envMap.has(key)) {
      if (spec.purpose === "scan") {
        // Inject empty placeholder unless a canary explicitly populates this key.
        envMap.set(key, "");
      }
    }
  }

  if (spec.purpose === "scan" && spec.canaries) {
    for (const canary of spec.canaries) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(canary.envName)) {
        continue;
      }
      if (!canary.value.startsWith("CANARY_MCPHUB_")) {
        throw new Error(
          `Refusing to inject non-canary value for "${canary.envName}" in scan sandbox`,
        );
      }
      envMap.set(canary.envName, canary.value);
    }
  }

  return Array.from(envMap.entries()).map(([k, v]) => `${k}=${v}`);
}

export function buildContainerName(runId: string): string {
  const sanitized = runId
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, "-")
    .slice(0, 48);
  const rand = randomBytes(4).toString("hex");
  return `mcphub-sbx-${sanitized}-${rand}`;
}

export interface DockerContainerCreateBody {
  Image: string;
  Cmd: string[];
  WorkingDir?: string;
  User: string;
  Env: string[];
  OpenStdin: boolean;
  StdinOnce: boolean;
  AttachStdin: boolean;
  AttachStdout: boolean;
  AttachStderr: boolean;
  Tty: boolean;
  Labels: Record<string, string>;
  HostConfig: {
    ReadonlyRootfs: boolean;
    Tmpfs: Record<string, string>;
    CapDrop: string[];
    CapAdd: string[];
    SecurityOpt: string[];
    Privileged: boolean;
    Memory: number;
    MemorySwap: number;
    NanoCpus: number;
    PidsLimit: number;
    NetworkMode: string;
    Runtime: "runsc" | "runc";
    AutoRemove: boolean;
    Binds: string[];
    Mounts: [];
    ExtraHosts: string[];
    IpcMode: string;
  };
}

export function buildContainerCreateBody(params: {
  spec: SandboxSpec;
  runtime: "runsc" | "runc";
  seccompJson: string;
  networkName: string;
  sinkholeUrl?: string;
  stdinOnce: boolean;
}): DockerContainerCreateBody {
  const { spec, runtime, seccompJson, networkName, sinkholeUrl, stdinOnce } = params;
  validateSandboxSpec(spec);
  const limits = normalizeSandboxLimits(spec.limits);
  const memoryBytes = limits.memoryMb * 1024 * 1024;
  const securityOpt = ["no-new-privileges:true", `seccomp=${seccompJson}`];

  const labels: Record<string, string> = {
    ...(spec.labels ?? {}),
    "mcphub.sandbox": "true",
    "mcphub.runId": spec.runId,
    "mcphub.purpose": spec.purpose,
    "mcphub.networkMode": spec.networkMode,
  };

  return {
    Image: spec.image,
    Cmd: [...spec.command],
    ...(spec.cwd ? { WorkingDir: spec.cwd } : {}),
    User: SANDBOX_UID_GID,
    Env: buildSandboxEnv(spec, sinkholeUrl),
    OpenStdin: true,
    StdinOnce: stdinOnce,
    AttachStdin: true,
    AttachStdout: true,
    AttachStderr: true,
    Tty: false,
    Labels: labels,
    HostConfig: {
      ReadonlyRootfs: true,
      Tmpfs: {
        "/tmp": `rw,noexec,nosuid,nodev,size=${limits.tmpfsSizeMb}m`,
      },
      CapDrop: ["ALL"],
      CapAdd: [],
      SecurityOpt: securityOpt,
      Privileged: false,
      Memory: memoryBytes,
      MemorySwap: memoryBytes,
      NanoCpus: Math.round(limits.cpuCores * 1_000_000_000),
      PidsLimit: limits.pidsLimit,
      NetworkMode: spec.networkMode === "none" ? "none" : networkName,
      Runtime: runtime,
      AutoRemove: false,
      Binds: [],
      Mounts: [],
      ExtraHosts: [],
      IpcMode: "none",
    },
  };
}
