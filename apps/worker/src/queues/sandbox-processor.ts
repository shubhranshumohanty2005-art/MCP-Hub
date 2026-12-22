import { AlertModel, ScanModel } from "@mcphub/db";
import type { SandboxRunner } from "@mcphub/sandbox-runner";
import { SandboxScanJobSchema } from "@mcphub/shared";
import type { WorkerConfig } from "../config.js";
import type { EventPublisher } from "../events.js";
import { sandboxRunsTotal, scanDurationSeconds, scansTotal } from "../metrics.js";
import { runSandboxFuzz } from "../sandbox/runner.js";
import { recomputeAndPersistVersionRisk, upsertFindings } from "./persistence.js";

export interface SandboxProcessorDeps {
  config: WorkerConfig;
  events: EventPublisher;
  runner: SandboxRunner;
}

export async function processSandboxScanJob(
  rawData: unknown,
  deps: SandboxProcessorDeps,
): Promise<void> {
  const job = SandboxScanJobSchema.parse(rawData);
  const startMs = Date.now();

  await ScanModel.updateOne(
    { _id: job.scanId },
    { $set: { status: "running", stage: "sandbox", progress: 15, startedAt: new Date() } },
  );
  await deps.events.scanProgress({
    scanId: job.scanId,
    serverId: job.serverId,
    versionId: job.versionId,
    scanType: "sandbox",
    status: "running",
    progress: 15,
    stage: "sandbox",
    message: "Executing dynamic fuzzing inside isolated SandboxRunner container",
  });

  try {
    const fuzzRes = await runSandboxFuzz({
      runner: deps.runner,
      runId: job.idempotencyKey,
      imageRef: job.imageRef,
      command: job.command,
      envKeys: job.envKeys,
      tools: job.tools,
      maxFuzzCalls: job.maxFuzzCalls ?? 10,
      timeoutMs: deps.config.sandboxTimeoutMs,
      sinkholeUrl: deps.config.sinkholeUrl,
      sinkholeControlUrl: deps.config.sinkholeControlUrl,
    });

    await upsertFindings({
      scanId: job.scanId,
      serverId: job.serverId,
      versionId: job.versionId,
      findings: fuzzRes.findings,
      events: deps.events,
    });

    const hasCanaryExfil = fuzzRes.findings.some((f) => f.ruleId === "sandbox-canary-exfiltration");
    if (hasCanaryExfil) {
      await AlertModel.create({
        type: "exfiltration",
        severity: "critical",
        title: "Canary secret exfiltration detected in sandbox",
        message: `Dynamic fuzzing captured ${fuzzRes.sinkholeHits.length} sinkhole hit(s) containing a synthetic CANARY_MCPHUB_* value.`,
        serverId: job.serverId,
        versionId: job.versionId,
        status: "open",
      });
    }

    const risk = await recomputeAndPersistVersionRisk({
      serverId: job.serverId,
      versionId: job.versionId,
    });

    await ScanModel.updateOne(
      { _id: job.scanId },
      {
        $set: {
          status: "completed",
          progress: 100,
          stage: "completed",
          sandboxTimeline: fuzzRes.timeline,
          sinkholeHits: fuzzRes.sinkholeHits,
          riskScore: risk.score,
          riskTier: risk.riskTier,
          completedAt: new Date(),
        },
        $push: {
          scannerResults: {
            scanner: "sandbox",
            status: "ok",
            durationMs: fuzzRes.durationMs,
            findingCount: fuzzRes.findings.length,
          },
        },
      },
    );

    sandboxRunsTotal.inc({
      outcome: fuzzRes.timedOut ? "timeout" : hasCanaryExfil ? "canary_hit" : "ok",
    });
    scansTotal.inc({ scan_type: "sandbox", status: "completed" });
    scanDurationSeconds.observe({ scan_type: "sandbox" }, (Date.now() - startMs) / 1000);

    await deps.events.scanProgress({
      scanId: job.scanId,
      serverId: job.serverId,
      versionId: job.versionId,
      scanType: "sandbox",
      status: "completed",
      progress: 100,
      stage: "completed",
      riskScore: risk.score,
      riskTier: risk.riskTier,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sandboxRunsTotal.inc({ outcome: "error" });
    scansTotal.inc({ scan_type: "sandbox", status: "failed" });
    await ScanModel.updateOne(
      { _id: job.scanId },
      { $set: { status: "failed", stage: "failed", error: message, completedAt: new Date() } },
    );
    await deps.events.scanProgress({
      scanId: job.scanId,
      serverId: job.serverId,
      versionId: job.versionId,
      scanType: "sandbox",
      status: "failed",
      progress: 100,
      stage: "failed",
      message,
    });
    throw err;
  }
}
