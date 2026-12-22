import { ScanModel, ServerModel, ServerVersionModel, ToolModel } from "@mcphub/db";
import {
  QUEUE_NAMES,
  StaticScanJobSchema,
  type DiffScanJob,
  type SandboxScanJob,
} from "@mcphub/shared";
import type { Queue } from "bullmq";
import type { WorkerAiClient } from "../ai-client.js";
import type { WorkerConfig } from "../config.js";
import type { EventPublisher } from "../events.js";
import { scanDurationSeconds, scannerRunsTotal, scansTotal } from "../metrics.js";
import { runStaticPipeline } from "../static-pipeline.js";
import { recomputeAndPersistVersionRisk, upsertFindings } from "./persistence.js";

export interface StaticProcessorDeps {
  config: WorkerConfig;
  events: EventPublisher;
  aiClient: WorkerAiClient;
  sandboxQueue: Queue<SandboxScanJob>;
  diffQueue: Queue<DiffScanJob>;
}

export async function processStaticScanJob(
  rawData: unknown,
  deps: StaticProcessorDeps,
): Promise<void> {
  const job = StaticScanJobSchema.parse(rawData);
  const startMs = Date.now();

  const existing = await ScanModel.findById(job.scanId).lean();
  if (existing && existing.status === "completed") {
    return; // Idempotent replay protection
  }

  await ScanModel.updateOne(
    { _id: job.scanId },
    { $set: { status: "running", startedAt: new Date(), progress: 5, stage: "initializing" } },
  );
  await ServerModel.updateOne({ _id: job.serverId }, { $set: { status: "scanning" } });

  const emitProgress = async (progress: number, stage: string, message?: string) => {
    await ScanModel.updateOne({ _id: job.scanId }, { $set: { progress, stage } });
    await deps.events.scanProgress({
      scanId: job.scanId,
      serverId: job.serverId,
      versionId: job.versionId,
      scanType: "static",
      status: "running",
      progress,
      stage,
      ...(message ? { message } : {}),
    });
  };

  try {
    const [otherServers, otherTools] = await Promise.all([
      ServerModel.find({ _id: { $ne: job.serverId } }, { slug: 1 })
        .limit(500)
        .lean(),
      ToolModel.find({ serverId: { $ne: job.serverId } }, { serverId: 1, name: 1 })
        .limit(1000)
        .lean(),
    ]);

    const slugById = new Map(otherServers.map((s) => [String(s._id), s.slug]));
    const existingTools = otherTools
      .map((t) => {
        const slug = slugById.get(String(t.serverId));
        return slug ? { serverSlug: slug, toolName: t.name } : null;
      })
      .filter((x): x is { serverSlug: string; toolName: string } => x !== null);

    const pipeline = await runStaticPipeline({
      targetDir: job.sourceRef,
      semgrepRulesPath: deps.config.semgrepRulesPath,
      scannerTimeoutMs: deps.config.scannerTimeoutMs,
      registrySlugs: otherServers.map((s) => s.slug),
      existingTools,
      aiClient: deps.aiClient,
      serverIdForEmbedding: job.serverId,
      onProgress: (stage, progress, message) => emitProgress(progress, stage, message),
    });

    for (const sr of pipeline.scannerResults) {
      scannerRunsTotal.inc({ scanner: sr.scanner, status: sr.status });
    }

    // Upsert tools with canonical toolHash values
    for (const tool of pipeline.tools) {
      await ToolModel.findOneAndUpdate(
        { versionId: job.versionId, name: tool.name },
        {
          $set: {
            serverId: job.serverId,
            versionId: job.versionId,
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            outputSchema: tool.outputSchema,
            toolHash: tool.toolHash,
            capabilities: tool.capabilities,
            capabilityConfidence: tool.capabilityConfidence,
            poisonScore: tool.poisonScore,
            poisonLabel: tool.poisonLabel,
            hasHiddenChars: tool.hasHiddenChars,
            hiddenCharCount: tool.hiddenCharCount,
          },
        },
        { upsert: true, returnDocument: "after" },
      );
    }

    await upsertFindings({
      scanId: job.scanId,
      serverId: job.serverId,
      versionId: job.versionId,
      findings: pipeline.findings,
      events: deps.events,
    });

    await ServerVersionModel.updateOne(
      { _id: job.versionId },
      {
        $set: {
          bundleHash: pipeline.bundleHash,
          permissionManifest: pipeline.permissionManifest,
        },
      },
    );
    await ServerModel.updateOne(
      { _id: job.serverId },
      {
        $set: {
          currentVersionId: job.versionId,
          capabilities: pipeline.permissionManifest.capabilities,
          embeddingIndexed: pipeline.embeddingIndexed,
        },
      },
    );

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
          scannerResults: pipeline.scannerResults,
          riskScore: risk.score,
          riskTier: risk.riskTier,
          completedAt: new Date(),
        },
      },
    );

    scansTotal.inc({ scan_type: "static", status: "completed" });
    scanDurationSeconds.observe({ scan_type: "static" }, (Date.now() - startMs) / 1000);

    await deps.events.scanProgress({
      scanId: job.scanId,
      serverId: job.serverId,
      versionId: job.versionId,
      scanType: "static",
      status: "completed",
      progress: 100,
      stage: "completed",
      riskScore: risk.score,
      riskTier: risk.riskTier,
    });

    // Chain follow-on diff and sandbox scans cleanly with idempotent jobIds.
    if (job.chainDiff && job.baseVersionId) {
      const diffKey = `diff-${job.baseVersionId}-${job.versionId}-${job.scanId}`;
      await deps.diffQueue.add(
        QUEUE_NAMES.DIFF,
        {
          scanId: job.scanId,
          serverId: job.serverId,
          baseVersionId: job.baseVersionId,
          targetVersionId: job.versionId,
          idempotencyKey: diffKey,
          triggeredBy: job.triggeredBy,
        },
        { jobId: diffKey },
      );
    }

    if (job.chainSandbox) {
      const versionDoc = await ServerVersionModel.findById(job.versionId).lean();
      if (versionDoc?.command) {
        const sandboxKey = `sandbox-${job.versionId}-${job.scanId}`;
        await deps.sandboxQueue.add(
          QUEUE_NAMES.SANDBOX,
          {
            scanId: job.scanId,
            serverId: job.serverId,
            versionId: job.versionId,
            idempotencyKey: sandboxKey,
            imageRef: deps.config.sandboxDefaultImage,
            command: [versionDoc.command, ...(versionDoc.args ?? [])],
            envKeys: versionDoc.envKeys ?? [],
            tools: pipeline.tools.map((t) => ({ name: t.name, inputSchema: t.inputSchema })),
            maxFuzzCalls: 10,
            triggeredBy: job.triggeredBy,
          },
          { jobId: sandboxKey },
        );
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    scansTotal.inc({ scan_type: "static", status: "failed" });
    await ScanModel.updateOne(
      { _id: job.scanId },
      { $set: { status: "failed", stage: "failed", error: message, completedAt: new Date() } },
    );
    await deps.events.scanProgress({
      scanId: job.scanId,
      serverId: job.serverId,
      versionId: job.versionId,
      scanType: "static",
      status: "failed",
      progress: 100,
      stage: "failed",
      message,
    });
    throw err;
  }
}
