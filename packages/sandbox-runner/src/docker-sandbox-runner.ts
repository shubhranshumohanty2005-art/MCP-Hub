import type {
  SandboxExecResult,
  SandboxHandle,
  SandboxRunner,
  SandboxSecurityInspection,
  SandboxSpec,
  SandboxStdioSession,
  SandboxTrace,
} from "@mcphub/shared";
import { DockerApiError, DockerEngineClient } from "./docker-client.js";
import { fetchSinkholeEvents } from "./sinkhole.js";
import {
  DEFAULT_SANDBOX_NETWORK,
  DEFAULT_SINKHOLE_URL,
  buildContainerCreateBody,
  buildContainerName,
  loadSeccompProfileInline,
  normalizeSandboxLimits,
} from "./spec.js";

export interface DockerSandboxRunnerOptions {
  dockerHost?: string;
  apiVersion?: string;
  networkName?: string;
  defaultSinkholeUrl?: string;
  seccompProfilePath?: string;
  /** Host-reachable URL to poll sinkhole `/_events` if different from container `SINKHOLE_URL`. */
  sinkholeControlUrl?: string;
}

interface DockerInfoResponse {
  Runtimes?: Record<string, unknown>;
  SecurityOptions?: string[];
}

interface DockerCreateResponse {
  Id: string;
}

interface DockerInspectResponse {
  Config?: {
    User?: string;
  };
  HostConfig?: {
    ReadonlyRootfs?: boolean;
    CapDrop?: string[] | null;
    CapAdd?: string[] | null;
    SecurityOpt?: string[] | null;
    Privileged?: boolean;
    NetworkMode?: string;
    Binds?: string[] | null;
    Mounts?: Array<{ Source?: string; Destination?: string }> | null;
  };
  Mounts?: Array<{ Source?: string; Destination?: string }> | null;
  State?: {
    ExitCode?: number;
    OOMKilled?: boolean;
    Running?: boolean;
  };
}

interface DockerWaitResponse {
  StatusCode?: number;
}

function isDockerSocketPath(value: string | undefined): boolean {
  if (!value) return false;
  const lower = value.toLowerCase();
  return lower.includes("docker.sock") || lower.includes("docker_engine");
}

function parseBlockedSignalsFromStderr(stderr: string): {
  syscallsBlocked: string[];
  fileWriteAttempts: string[];
} {
  const syscallsBlocked: string[] = [];
  const fileWriteAttempts: string[] = [];

  for (const line of stderr.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/read-only file system|EROFS/i.test(trimmed)) {
      fileWriteAttempts.push(trimmed.slice(0, 300));
    }
    if (/operation not permitted|EPERM|ENOSYS|seccomp|bad system call/i.test(trimmed)) {
      syscallsBlocked.push(trimmed.slice(0, 300));
    }
  }
  return {
    syscallsBlocked: Array.from(new Set(syscallsBlocked)).slice(0, 50),
    fileWriteAttempts: Array.from(new Set(fileWriteAttempts)).slice(0, 50),
  };
}

export class DockerSandboxRunner implements SandboxRunner {
  private readonly client: DockerEngineClient;
  private readonly networkName: string;
  private readonly defaultSinkholeUrl: string;
  private readonly defaultSeccompPath?: string;
  private readonly sinkholeControlUrl?: string;
  private cachedRuntimeInfo: { runtime: "runsc" | "runc"; seccompSupported: boolean } | null = null;

  constructor(options?: DockerSandboxRunnerOptions) {
    this.client = new DockerEngineClient({
      dockerHost: options?.dockerHost,
      apiVersion: options?.apiVersion,
    });
    this.networkName =
      options?.networkName ?? process.env.SANDBOX_NETWORK_NAME ?? DEFAULT_SANDBOX_NETWORK;
    this.defaultSinkholeUrl =
      options?.defaultSinkholeUrl ?? process.env.SINKHOLE_URL ?? DEFAULT_SINKHOLE_URL;
    this.defaultSeccompPath = options?.seccompProfilePath;
    this.sinkholeControlUrl = options?.sinkholeControlUrl ?? process.env.SINKHOLE_CONTROL_URL;
  }

  public async getRuntimeInfo(): Promise<{ runtime: "runsc" | "runc"; seccompSupported: boolean }> {
    if (this.cachedRuntimeInfo) {
      return this.cachedRuntimeInfo;
    }
    const info = await this.client.json<DockerInfoResponse>("GET", "/info");
    const runtimes = info.Runtimes ?? {};
    const runtime: "runsc" | "runc" = Object.prototype.hasOwnProperty.call(runtimes, "runsc")
      ? "runsc"
      : "runc";
    const secOpts = info.SecurityOptions ?? [];
    const seccompSupported = secOpts.some((opt) => opt.toLowerCase().includes("seccomp"));
    this.cachedRuntimeInfo = { runtime, seccompSupported };
    return this.cachedRuntimeInfo;
  }

  private async ensureSandboxNetwork(): Promise<void> {
    try {
      await this.client.json("GET", `/networks/${encodeURIComponent(this.networkName)}`);
    } catch (err) {
      if (err instanceof DockerApiError && err.statusCode === 404) {
        await this.client.json("POST", "/networks/create", {
          Name: this.networkName,
          Driver: "bridge",
          Internal: true,
          CheckDuplicate: true,
          Labels: { "mcphub.sandbox.network": "true" },
        });
        return;
      }
      throw err;
    }
  }

  private async createContainer(spec: SandboxSpec, stdinOnce: boolean): Promise<SandboxHandle> {
    const { runtime, seccompSupported } = await this.getRuntimeInfo();
    if (!seccompSupported && runtime === "runc") {
      throw new Error(
        "Docker runtime reports seccomp disabled and gVisor (runsc) is unavailable; refusing to start sandbox.",
      );
    }
    if (spec.networkMode === "sinkhole_only") {
      await this.ensureSandboxNetwork();
    }

    const seccompJson = loadSeccompProfileInline(
      spec.seccompProfilePath ?? this.defaultSeccompPath,
    );
    const body = buildContainerCreateBody({
      spec,
      runtime,
      seccompJson,
      networkName: this.networkName,
      sinkholeUrl: spec.sinkholeUrl ?? this.defaultSinkholeUrl,
      stdinOnce,
    });

    const containerName = buildContainerName(spec.runId);
    const created = await this.client.json<DockerCreateResponse>(
      "POST",
      `/containers/create?name=${encodeURIComponent(containerName)}`,
      body,
    );

    return {
      runId: spec.runId,
      containerId: created.Id,
      runtime,
      startedAt: new Date().toISOString(),
      networkName: spec.networkMode === "none" ? "none" : this.networkName,
    };
  }

  public async spawnStdio(spec: SandboxSpec): Promise<SandboxStdioSession> {
    const handle = await this.createContainer(spec, false);
    let attach: Awaited<ReturnType<DockerEngineClient["attachContainer"]>> | null = null;
    try {
      attach = await this.client.attachContainer(handle.containerId);
      await this.client.request(
        "POST",
        `/containers/${encodeURIComponent(handle.containerId)}/start`,
      );

      let closed = false;
      const close = async (): Promise<void> => {
        if (closed) return;
        closed = true;
        attach?.close();
        await this.destroy(handle);
      };

      return {
        handle,
        stdin: attach.socket,
        stdout: attach.stdout,
        stderr: attach.stderr,
        close,
      };
    } catch (err) {
      attach?.close();
      await this.destroy(handle);
      throw err;
    }
  }

  public async runOnce(spec: SandboxSpec, stdinPayload?: string): Promise<SandboxExecResult> {
    const limits = normalizeSandboxLimits(spec.limits);
    const startMs = Date.now();
    const handle = await this.createContainer(spec, true);
    const sinceIso = handle.startedAt;

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let exitCode: number | null = null;
    let oomKilled = false;
    let attach: Awaited<ReturnType<DockerEngineClient["attachContainer"]>> | null = null;

    const MAX_CAPTURE_BYTES = 1024 * 1024;
    let stdoutBytes = 0;
    let stderrBytes = 0;

    try {
      attach = await this.client.attachContainer(handle.containerId);

      attach.stdout.on("data", (chunk: Buffer) => {
        if (stdoutBytes < MAX_CAPTURE_BYTES) {
          stdout += chunk.toString("utf8");
          stdoutBytes += chunk.length;
        }
      });
      attach.stderr.on("data", (chunk: Buffer) => {
        if (stderrBytes < MAX_CAPTURE_BYTES) {
          stderr += chunk.toString("utf8");
          stderrBytes += chunk.length;
        }
      });

      const streamsEnded = new Promise<void>((resolve) => {
        let remaining = 2;
        const done = () => {
          remaining -= 1;
          if (remaining <= 0) resolve();
        };
        attach?.stdout.once("end", done);
        attach?.stdout.once("close", done);
        attach?.stderr.once("end", done);
        attach?.stderr.once("close", done);
      });

      const startRes = await this.client.request(
        "POST",
        `/containers/${encodeURIComponent(handle.containerId)}/start`,
      );
      if (startRes.statusCode >= 300) {
        throw new DockerApiError(
          `Failed to start sandbox container ${handle.containerId}: HTTP ${startRes.statusCode} ${startRes.body}`,
          startRes.statusCode,
          startRes.body,
        );
      }

      if (stdinPayload !== undefined && stdinPayload.length > 0) {
        attach.socket.write(stdinPayload);
      }
      attach.socket.end();

      const waitPromise = this.client
        .json<DockerWaitResponse>(
          "POST",
          `/containers/${encodeURIComponent(handle.containerId)}/wait`,
          undefined,
          limits.timeoutMs + 5_000,
        )
        .then((res) => {
          exitCode = typeof res.StatusCode === "number" ? res.StatusCode : null;
        });

      let timer: NodeJS.Timeout | undefined;
      const timeoutPromise = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), limits.timeoutMs);
      });

      const race = await Promise.race([waitPromise.then(() => "exited" as const), timeoutPromise]);
      if (timer) clearTimeout(timer);

      if (race === "timeout") {
        timedOut = true;
        await this.client
          .request("POST", `/containers/${encodeURIComponent(handle.containerId)}/kill`)
          .catch(() => undefined);
        await waitPromise.catch(() => undefined);
      }

      await Promise.race([streamsEnded, new Promise<void>((r) => setTimeout(r, 1_000))]);

      try {
        const inspect = await this.client.json<DockerInspectResponse>(
          "GET",
          `/containers/${encodeURIComponent(handle.containerId)}/json`,
        );
        oomKilled = Boolean(inspect.State?.OOMKilled);
        if (exitCode === null && typeof inspect.State?.ExitCode === "number") {
          exitCode = inspect.State.ExitCode;
        }
      } catch {
        // Ignore inspect failure if daemon dropped container state.
      }
    } finally {
      attach?.close();
      await this.destroy(handle);
    }

    const { syscallsBlocked, fileWriteAttempts } = parseBlockedSignalsFromStderr(stderr);
    const networkAttempts: SandboxTrace["networkAttempts"] = [];

    if (spec.networkMode === "sinkhole_only") {
      const controlUrl = this.sinkholeControlUrl ?? spec.sinkholeUrl ?? this.defaultSinkholeUrl;
      const canaryValues = new Set((spec.canaries ?? []).map((c) => c.value));
      try {
        const events = await fetchSinkholeEvents(controlUrl, { since: sinceIso, timeoutMs: 3_000 });
        for (const ev of events) {
          const matchedFromSpec = (ev.matchedCanaries ?? []).find((v) => canaryValues.has(v));
          const matchedCanary = matchedFromSpec ?? ev.matchedCanary ?? undefined;
          networkAttempts.push({
            ts: ev.ts,
            destination: `${ev.host ?? ""}${ev.path ?? ""}`,
            method: ev.method,
            blocked: false, // captured by internal sinkhole, never exited to internet
            ...(matchedCanary ? { matchedCanary } : {}),
          });
        }
      } catch {
        // Sinkhole polling is best-effort when running outside Compose network.
      }
    }

    return {
      stdout,
      stderr,
      exitCode,
      timedOut,
      durationMs: Date.now() - startMs,
      trace: {
        syscallsBlocked,
        fileWriteAttempts,
        networkAttempts,
        oomKilled,
        timedOut,
        exitCode,
      },
    };
  }

  public async inspectSecurity(handle: SandboxHandle): Promise<SandboxSecurityInspection> {
    const inspect = await this.client.json<DockerInspectResponse>(
      "GET",
      `/containers/${encodeURIComponent(handle.containerId)}/json`,
    );
    const user = (inspect.Config?.User ?? "").trim();
    const uidPart = user.split(":")[0] ?? "";
    const nonRoot = uidPart.length > 0 && uidPart !== "0" && uidPart !== "root";

    const hostConfig = inspect.HostConfig ?? {};
    const readOnlyRootfs = Boolean(hostConfig.ReadonlyRootfs);
    const capDrop = (hostConfig.CapDrop ?? []).map((c) => c.toUpperCase());
    const capAdd = hostConfig.CapAdd ?? [];
    const capDropAll = capDrop.includes("ALL") && capAdd.length === 0;

    const secOpts = hostConfig.SecurityOpt ?? [];
    const noNewPrivileges = secOpts.some(
      (o) => o === "no-new-privileges:true" || o === "no-new-privileges",
    );
    const seccompEnabled =
      handle.runtime === "runsc" ||
      secOpts.some((o) => o.startsWith("seccomp=") && !o.endsWith("=unconfined"));

    const binds = hostConfig.Binds ?? [];
    const hcMounts = hostConfig.Mounts ?? [];
    const resolvedMounts = inspect.Mounts ?? [];
    const hasDockerSocket =
      binds.some((b) => isDockerSocketPath(b)) ||
      hcMounts.some((m) => isDockerSocketPath(m.Source) || isDockerSocketPath(m.Destination)) ||
      resolvedMounts.some((m) => isDockerSocketPath(m.Source) || isDockerSocketPath(m.Destination));

    return {
      nonRoot,
      readOnlyRootfs,
      capDropAll,
      noNewPrivileges,
      hasDockerSocket,
      seccompEnabled,
      networkMode: hostConfig.NetworkMode ?? "unknown",
    };
  }

  public async destroy(handle: SandboxHandle): Promise<void> {
    try {
      const res = await this.client.request(
        "DELETE",
        `/containers/${encodeURIComponent(handle.containerId)}?force=1&v=1`,
      );
      if (
        res.statusCode !== 200 &&
        res.statusCode !== 204 &&
        res.statusCode !== 404 &&
        res.statusCode !== 409
      ) {
        // Best-effort log; never throw during cleanup when container is already tearing down.
        console.warn(
          `[sandbox-runner] destroy returned HTTP ${res.statusCode} for ${handle.containerId}`,
        );
      }
    } catch {
      // Idempotent cleanup: swallow connection/not-found errors during teardown.
    }
  }
}
