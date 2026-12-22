import { AlertModel, ScanModel, ServerModel, ServerVersionModel, ToolModel } from "@mcphub/db";
import { DiffScanJobSchema, type Capability } from "@mcphub/shared";
import { computeVersionDiff } from "../diff/index.js";
import type { EventPublisher } from "../events.js";
import { driftRevocationsTotal, scanDurationSeconds, scansTotal } from "../metrics.js";
import { recomputeAndPersistVersionRisk, upsertFindings } from "./persistence.js";

export interface DiffProcessorDeps {
  events: EventPublisher;
}

export async function processDiffScanJob(rawData: unknown, deps: DiffProcessorDeps): Promise<void> {
  const job = DiffScanJobSchema.parse(rawData);
  const startMs = Date.now();

  await deps.events.scanProgress({
    scanId: job.scanId,
    serverId: job.serverId,
    versionId: job.targetVersionId,
    scanType: "diff",
    status: "running",
    progress: 25,
    stage: "diff",
    message: "Comparing canonical toolHash definitions against base version",
  });

  try {
    const [server, baseVersion, targetVersion, baseTools, targetTools] = await Promise.all([
      ServerModel.findById(job.serverId).lean(),
      ServerVersionModel.findById(job.baseVersionId).lean(),
      ServerVersionModel.findById(job.targetVersionId).lean(),
      ToolModel.find({ versionId: job.baseVersionId }).lean(),
      ToolModel.find({ versionId: job.targetVersionId }).lean(),
    ]);

    const baseWasApproved =
      String(server?.approvedVersionId ?? "") === job.baseVersionId ||
      server?.status === "approved" ||
      baseVersion?.status === "approved";

    const diff = computeVersionDiff({
      baseTools: baseTools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>,
        outputSchema: (t.outputSchema ?? undefined) as Record<string, unknown> | undefined,
        toolHash: t.toolHash,
      })),
      targetTools: targetTools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>,
        outputSchema: (t.outputSchema ?? undefined) as Record<string, unknown> | undefined,
        toolHash: t.toolHash,
      })),
      baseCapabilities: (baseVersion?.permissionManifest?.capabilities ?? []) as Capability[],
      targetCapabilities: (targetVersion?.permissionManifest?.capabilities ?? []) as Capability[],
      baseWasApproved,
    });

    await ServerVersionModel.updateOne(
      { _id: job.targetVersionId },
      {
        $set: {
          diffFromVersionId: job.baseVersionId,
          diffSummary: diff.summary,
        },
      },
    );

    if (diff.hasDrift) {
      await upsertFindings({
        scanId: job.scanId,
        serverId: job.serverId,
        versionId: job.targetVersionId,
        findings: diff.findings,
        events: deps.events,
      });

      // Any tool/capability change revokes prior approval immediately.
      if (diff.summary.approvalRevoked) {
        driftRevocationsTotal.inc();
        await ServerModel.updateOne(
          { _id: job.serverId },
          {
            $set: {
              status: "pending_review",
              revokedReason: "Tool definitions or capabilities drifted from approved base version",
            },
            $unset: {
              approvedVersionId: "",
              approvedBundleHash: "",
            },
          },
        );
      }

      const firstModified = diff.summary.modifiedTools[0];
      const alert = await AlertModel.create({
        type: "drift",
        severity: firstModified ? "critical" : "high",
        title: `Version drift detected on ${server?.slug ?? job.serverId}`,
        message: `Added: ${diff.summary.addedTools.length}, Removed: ${diff.summary.removedTools.length}, Modified: ${diff.summary.modifiedTools.length}, CapabilitiesChanged: ${String(diff.summary.capabilitiesChanged)}. ApprovalRevoked: ${String(diff.summary.approvalRevoked)}.`,
        serverId: job.serverId,
        versionId: job.targetVersionId,
        status: "open",
      });

      await deps.events.driftDetected({
        alertId: String(alert._id),
        serverId: job.serverId,
        serverSlug: server?.slug ?? job.serverId,
        versionId: job.targetVersionId,
        toolName:
          firstModified?.name ?? diff.summary.addedTools[0] ?? diff.summary.removedTools[0] ?? "*",
        expectedHash: firstModified?.oldHash ?? baseVersion?.bundleHash ?? "",
        observedHash: firstModified?.newHash ?? targetVersion?.bundleHash ?? "",
        actionTaken: "blocked_and_revoked",
      });
    }

    const risk = await recomputeAndPersistVersionRisk({
      serverId: job.serverId,
      versionId: job.targetVersionId,
      preserveStatus: diff.summary.approvalRevoked,
    });

    await ScanModel.updateOne(
      { _id: job.scanId },
      {
        $set: {
          status: "completed",
          progress: 100,
          stage: "completed",
          riskScore: risk.score,
          riskTier: risk.riskTier,
          completedAt: new Date(),
        },
        $push: {
          scannerResults: {
            scanner: "diff",
            status: "ok",
            durationMs: Date.now() - startMs,
            findingCount: diff.findings.length,
          },
        },
      },
    );

    scansTotal.inc({ scan_type: "diff", status: "completed" });
    scanDurationSeconds.observe({ scan_type: "diff" }, (Date.now() - startMs) / 1000);

    await deps.events.scanProgress({
      scanId: job.scanId,
      serverId: job.serverId,
      versionId: job.targetVersionId,
      scanType: "diff",
      status: "completed",
      progress: 100,
      stage: "completed",
      riskScore: risk.score,
      riskTier: risk.riskTier,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    scansTotal.inc({ scan_type: "diff", status: "failed" });
    await ScanModel.updateOne(
      { _id: job.scanId },
      { $set: { status: "failed", stage: "failed", error: message, completedAt: new Date() } },
    );
    await deps.events.scanProgress({
      scanId: job.scanId,
      serverId: job.serverId,
      versionId: job.targetVersionId,
      scanType: "diff",
      status: "failed",
      progress: 100,
      stage: "failed",
      message,
    });
    throw err;
  }
}
