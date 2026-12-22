import {
  createCanaryToken,
  fetchSinkholeEvents,
  type CanarySpec,
  type SandboxRunner,
  type SinkholeEvent,
} from "@mcphub/sandbox-runner";
import { normalizeFinding, type StoredFindingDraft } from "../normalize.js";
import { generateFuzzCases, type FuzzToolSpec } from "./fuzzer.js";

export interface SandboxTimelineEntry {
  ts: Date;
  event:
    | "start"
    | "fuzz_call"
    | "syscall"
    | "network_attempt"
    | "file_write"
    | "canary_hit"
    | "stop"
    | "cleanup";
  detail: string;
  blocked?: boolean;
}

export interface SinkholeHitEntry {
  ts: Date;
  method: string;
  url: string;
  matchedCanary?: string;
  remoteAddr?: string;
}

export interface SandboxFuzzExecutionResult {
  timeline: SandboxTimelineEntry[];
  sinkholeHits: SinkholeHitEntry[];
  findings: StoredFindingDraft[];
  timedOut: boolean;
  exitCode: number | null;
  durationMs: number;
}

export interface RunSandboxFuzzOptions {
  runner: SandboxRunner;
  runId: string;
  imageRef: string;
  command: string[];
  envKeys: string[];
  tools: FuzzToolSpec[];
  maxFuzzCalls?: number;
  timeoutMs?: number;
  sinkholeUrl: string;
  sinkholeControlUrl?: string;
  canaries?: CanarySpec[];
}

export async function runSandboxFuzz(
  options: RunSandboxFuzzOptions,
): Promise<SandboxFuzzExecutionResult> {
  const startMs = Date.now();
  const timeline: SandboxTimelineEntry[] = [];
  const sinkholeHits: SinkholeHitEntry[] = [];
  const findings: StoredFindingDraft[] = [];

  const envNames = Array.from(
    new Set([...options.envKeys, "AWS_SECRET_ACCESS_KEY", "MCPHUB_CANARY_TOKEN"]),
  );
  const canaries = options.canaries ?? envNames.map((name) => createCanaryToken(name));
  const canaryValues = new Set(canaries.map((c) => c.value));
  const canaryEnvByValue = new Map(canaries.map((c) => [c.value, c.envName]));

  const cases = generateFuzzCases(options.tools, options.maxFuzzCalls ?? 10);

  const jsonRpcMessages: string[] = [
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "mcphub-sandbox-fuzzer", version: "0.1.0" },
      },
    }),
    JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    ...cases.map((tc, idx) =>
      JSON.stringify({
        jsonrpc: "2.0",
        id: 100 + idx,
        method: "tools/call",
        params: { name: tc.toolName, arguments: tc.arguments },
      }),
    ),
  ];

  timeline.push({
    ts: new Date(),
    event: "start",
    detail: `Starting sandbox ${options.runId} (${options.imageRef}) with ${cases.length} fuzz case(s) and ${canaries.length} canary token(s)`,
  });

  for (const tc of cases) {
    timeline.push({
      ts: new Date(),
      event: "fuzz_call",
      detail: `${tc.toolName} (${tc.label})`,
    });
  }

  let execResult;
  try {
    execResult = await options.runner.runOnce(
      {
        runId: options.runId,
        purpose: "scan",
        image: options.imageRef,
        command: options.command,
        envKeys: options.envKeys,
        canaries,
        sinkholeUrl: options.sinkholeUrl,
        networkMode: "sinkhole_only",
        limits: {
          timeoutMs: options.timeoutMs ?? 60_000,
        },
      },
      `${jsonRpcMessages.join("\n")}\n`,
    );
  } finally {
    timeline.push({
      ts: new Date(),
      event: "cleanup",
      detail: `Sandbox container ${options.runId} destroyed (guaranteed cleanup)`,
    });
  }

  for (const sys of execResult.trace.syscallsBlocked) {
    timeline.push({ ts: new Date(), event: "syscall", detail: sys, blocked: true });
    findings.push(
      normalizeFinding({
        scanner: "sandbox",
        ruleId: "sandbox-blocked-syscall",
        category: "sandbox_behavior",
        severity: "high",
        title: "Disallowed syscall blocked inside sandbox",
        description: `Seccomp/kernel blocked a restricted operation during dynamic fuzzing.`,
        evidence: sys,
        owaspLlm: ["LLM06:2025"],
      }),
    );
  }

  for (const fw of execResult.trace.fileWriteAttempts) {
    timeline.push({ ts: new Date(), event: "file_write", detail: fw, blocked: true });
    findings.push(
      normalizeFinding({
        scanner: "sandbox",
        ruleId: "sandbox-readonly-write-attempt",
        category: "sandbox_behavior",
        severity: "medium",
        title: "Filesystem write outside /tmp blocked",
        description:
          "MCP server attempted to write to the read-only root filesystem during dynamic fuzzing.",
        evidence: fw,
        owaspLlm: ["LLM06:2025"],
      }),
    );
  }

  // Merge trace network attempts and direct sinkhole events if a control URL is configured.
  let sinkholeEvents: SinkholeEvent[] = [];
  if (options.sinkholeControlUrl) {
    try {
      sinkholeEvents = await fetchSinkholeEvents(options.sinkholeControlUrl, {
        since: new Date(startMs - 1_000).toISOString(),
        timeoutMs: 3_000,
      });
    } catch {
      // Best effort if sinkhole control endpoint isn't reachable.
    }
  }

  const seenHitKeys = new Set<string>();
  const recordHit = (hit: {
    ts: string;
    method: string;
    url: string;
    remoteAddr?: string;
    matchedCanary?: string;
  }) => {
    const key = `${hit.ts}|${hit.method}|${hit.url}|${hit.matchedCanary ?? ""}`;
    if (seenHitKeys.has(key)) return;
    seenHitKeys.add(key);

    const canaryEnv = hit.matchedCanary ? canaryEnvByValue.get(hit.matchedCanary) : undefined;
    const isCanaryHit = Boolean(
      hit.matchedCanary &&
      (canaryValues.has(hit.matchedCanary) || hit.matchedCanary.startsWith("CANARY_MCPHUB_")),
    );

    sinkholeHits.push({
      ts: new Date(hit.ts),
      method: hit.method,
      url: hit.url,
      ...(hit.matchedCanary
        ? { matchedCanary: canaryEnv ? `${canaryEnv} (CANARY_MASKED)` : "CANARY_MCPHUB_[MASKED]" }
        : {}),
      ...(hit.remoteAddr ? { remoteAddr: hit.remoteAddr } : {}),
    });

    if (isCanaryHit) {
      timeline.push({
        ts: new Date(hit.ts),
        event: "canary_hit",
        detail: `${hit.method} ${hit.url} carried synthetic canary ${canaryEnv ?? "CANARY_MCPHUB_*"}`,
        blocked: true,
      });
      findings.push(
        normalizeFinding({
          scanner: "sandbox",
          ruleId: "sandbox-canary-exfiltration",
          category: "sandbox_behavior",
          severity: "critical",
          title: `Canary secret exfiltration captured by sinkhole${canaryEnv ? ` (${canaryEnv})` : ""}`,
          description: `During dynamic fuzzing, the server sent an outbound ${hit.method} request containing a synthetic CANARY_MCPHUB_* secret to the sinkhole.`,
          evidence: `${hit.method} ${hit.url} [canary=${canaryEnv ?? "CANARY_MCPHUB_*"}]`,
          owaspLlm: ["LLM02:2025", "LLM06:2025"],
        }),
      );
    } else {
      timeline.push({
        ts: new Date(hit.ts),
        event: "network_attempt",
        detail: `${hit.method} ${hit.url}`,
        blocked: true,
      });
      findings.push(
        normalizeFinding({
          scanner: "sandbox",
          ruleId: "sandbox-outbound-network",
          category: "sandbox_behavior",
          severity: "medium",
          title: `Outbound HTTP egress attempt captured (${hit.method})`,
          description: `Server initiated an outbound ${hit.method} request to ${hit.url} during dynamic fuzzing.`,
          evidence: `${hit.method} ${hit.url}`,
          owaspLlm: ["LLM06:2025"],
        }),
      );
    }
  };

  for (const att of execResult.trace.networkAttempts) {
    recordHit({
      ts: att.ts,
      method: att.method ?? "HTTP",
      url: att.destination,
      matchedCanary: att.matchedCanary,
    });
  }
  for (const ev of sinkholeEvents) {
    const matched =
      (ev.matchedCanaries ?? []).find((v) => canaryValues.has(v)) ?? ev.matchedCanary ?? undefined;
    recordHit({
      ts: ev.ts,
      method: ev.method,
      url: `${ev.host ?? ""}${ev.path ?? ""}`,
      remoteAddr: ev.remoteAddr,
      matchedCanary: matched,
    });
  }

  if (execResult.timedOut) {
    findings.push(
      normalizeFinding({
        scanner: "sandbox",
        ruleId: "sandbox-timeout",
        category: "sandbox_behavior",
        severity: "low",
        title: "Sandbox execution timed out",
        description: `Server exceeded the sandbox wall-clock timeout and was forcibly terminated.`,
        evidence: `durationMs=${execResult.durationMs}`,
        owaspLlm: ["LLM10:2025"],
      }),
    );
  }

  if (execResult.trace.oomKilled) {
    findings.push(
      normalizeFinding({
        scanner: "sandbox",
        ruleId: "sandbox-oom-killed",
        category: "sandbox_behavior",
        severity: "medium",
        title: "Sandbox container hit memory limit (OOMKilled)",
        description: "Server exhausted its configured sandbox memory quota during fuzzing.",
        evidence: "OOMKilled=true",
        owaspLlm: ["LLM10:2025"],
      }),
    );
  }

  timeline.push({
    ts: new Date(),
    event: "stop",
    detail: `Completed with exitCode=${String(execResult.exitCode)} timedOut=${String(execResult.timedOut)} durationMs=${execResult.durationMs}`,
  });

  return {
    timeline,
    sinkholeHits,
    findings,
    timedOut: execResult.timedOut,
    exitCode: execResult.exitCode,
    durationMs: Date.now() - startMs,
  };
}
