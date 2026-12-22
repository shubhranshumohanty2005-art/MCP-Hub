import { FindingModel, ServerModel, ServerVersionModel } from "@mcphub/db";
import { computeRiskScore, type RiskScoreResult } from "@mcphub/risk-engine";
import type { FindingCategory, OwaspLlmCategory, Severity } from "@mcphub/shared";
import type { EventPublisher } from "../events.js";
import { findingsCreatedTotal } from "../metrics.js";
import type { StoredFindingDraft } from "../normalize.js";

export async function upsertFindings(params: {
  scanId: string;
  serverId: string;
  versionId: string;
  findings: StoredFindingDraft[];
  events: EventPublisher;
}): Promise<Map<string, string>> {
  const idByFingerprint = new Map<string, string>();
  for (const finding of params.findings) {
    const doc = await FindingModel.findOneAndUpdate(
      { fingerprint: finding.fingerprint, versionId: params.versionId },
      {
        $setOnInsert: {
          scanId: params.scanId,
          serverId: params.serverId,
          versionId: params.versionId,
          fingerprint: finding.fingerprint,
          scanner: finding.scanner,
          ruleId: finding.ruleId,
          category: finding.category,
          severity: finding.severity,
          title: finding.title,
          description: finding.description,
          file: finding.file,
          line: finding.line,
          column: finding.column,
          evidence: finding.evidence,
          hiddenChars: finding.hiddenChars,
          owaspLlm: finding.owaspLlm,
          cveIds: finding.cveIds,
          toolName: finding.toolName,
          resolved: false,
        },
      },
      { upsert: true, returnDocument: "after" },
    );
    const findingId = String(doc._id);
    idByFingerprint.set(finding.fingerprint, findingId);
    findingsCreatedTotal.inc({ scanner: finding.scanner, severity: finding.severity });

    await params.events.findingCreated({
      findingId,
      scanId: params.scanId,
      serverId: params.serverId,
      versionId: params.versionId,
      scanner: finding.scanner,
      category: finding.category,
      severity: finding.severity,
      title: finding.title,
      owaspLlm: finding.owaspLlm,
      riskPoints: doc.riskPoints ?? 0,
    });
  }
  return idByFingerprint;
}

export async function recomputeAndPersistVersionRisk(params: {
  serverId: string;
  versionId: string;
  preserveStatus?: boolean;
}): Promise<RiskScoreResult> {
  const allDocs = await FindingModel.find({
    serverId: params.serverId,
    versionId: params.versionId,
    resolved: { $ne: true },
  }).lean();

  const risk = computeRiskScore(
    allDocs.map((d) => ({
      id: String(d._id),
      title: d.title,
      category: d.category as FindingCategory,
      severity: d.severity as Severity,
      owaspLlm: (d.owaspLlm ?? []) as OwaspLlmCategory[],
    })),
  );

  // Store exact riskPoints back on each finding document so UI traces every point.
  if (risk.breakdown.length > 0) {
    await FindingModel.bulkWrite(
      risk.breakdown.map((item) => ({
        updateOne: {
          filter: { _id: item.findingId },
          update: { $set: { riskPoints: item.points } },
        },
      })),
    );
  }

  const versionUpdate: Record<string, unknown> = {
    riskScore: risk.score,
    riskTier: risk.riskTier,
    riskBreakdown: risk.breakdown,
  };
  const serverUpdate: Record<string, unknown> = {
    riskScore: risk.score,
    riskTier: risk.riskTier,
    lastScannedAt: new Date(),
  };

  if (!params.preserveStatus) {
    const nextStatus = risk.riskTier === "critical" ? "quarantined" : "pending_review";
    versionUpdate["status"] = nextStatus;
    serverUpdate["status"] = nextStatus;
  }

  await ServerVersionModel.updateOne({ _id: params.versionId }, { $set: versionUpdate });
  await ServerModel.updateOne({ _id: params.serverId }, { $set: serverUpdate });
  return risk;
}
