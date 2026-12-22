import { computeAuditEntryHash, type ActorType } from "@mcphub/shared";
import { AuditLogModel, CounterModel } from "./models.js";

export interface AppendAuditInput {
  actorType: ActorType;
  actorId: string;
  actorLabel?: string;
  action: string;
  resourceType: string;
  resourceId: string;
  traceId?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Appends a tamper-evident SHA-256 hash-chained entry to audit_log.
 * Retries on rare sequence race collisions to guarantee linear chain integrity.
 */
export async function appendAuditLog(input: AppendAuditInput) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const counter = await CounterModel.findByIdAndUpdate(
      "audit_log_seq",
      { $inc: { seq: 1 } },
      { returnDocument: "after", upsert: true },
    ).lean<{ seq: number }>();

    const sequence = counter.seq;
    const prev =
      sequence === 1
        ? null
        : await AuditLogModel.findOne({ sequence: sequence - 1 }).lean<{
            entryHash: string;
          } | null>();
    const prevHash = prev?.entryHash ?? "GENESIS";
    const timestamp = new Date();
    const entryHash = computeAuditEntryHash({
      sequence,
      timestamp: timestamp.toISOString(),
      actorType: input.actorType,
      actorId: input.actorId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      traceId: input.traceId ?? null,
      metadata: input.metadata ?? {},
      prevHash,
    });

    try {
      return await AuditLogModel.create({
        sequence,
        timestamp,
        actorType: input.actorType,
        actorId: input.actorId,
        actorLabel: input.actorLabel,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        traceId: input.traceId,
        metadata: input.metadata ?? {},
        prevHash,
        entryHash,
      });
    } catch (err: unknown) {
      const code = (err as { code?: number })?.code;
      if (code === 11000 && attempt < 4) continue;
      throw err;
    }
  }
  throw new Error("Failed to append audit_log entry after retries");
}

export interface AuditChainVerification {
  valid: boolean;
  totalEntries: number;
  brokenAtSequence: number | null;
  reason: string | null;
  checkedAt: string;
}

export async function verifyAuditChainEntries(
  entries: Array<{
    sequence: number;
    timestamp: Date | string;
    actorType: string;
    actorId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    traceId?: string | null;
    metadata?: Record<string, unknown>;
    prevHash: string;
    entryHash: string;
  }>,
): Promise<AuditChainVerification> {
  let expectedPrev = "GENESIS";
  let expectedSeq = 1;
  for (const e of entries) {
    if (e.sequence !== expectedSeq) {
      return {
        valid: false,
        totalEntries: entries.length,
        brokenAtSequence: e.sequence,
        reason: `Expected sequence ${expectedSeq} but found ${e.sequence}`,
        checkedAt: new Date().toISOString(),
      };
    }
    if (e.prevHash !== expectedPrev) {
      return {
        valid: false,
        totalEntries: entries.length,
        brokenAtSequence: e.sequence,
        reason: `prevHash mismatch at sequence ${e.sequence}`,
        checkedAt: new Date().toISOString(),
      };
    }
    const ts =
      e.timestamp instanceof Date ? e.timestamp.toISOString() : new Date(e.timestamp).toISOString();
    const recomputed = computeAuditEntryHash({
      sequence: e.sequence,
      timestamp: ts,
      actorType: e.actorType,
      actorId: e.actorId,
      action: e.action,
      resourceType: e.resourceType,
      resourceId: e.resourceId,
      traceId: e.traceId ?? null,
      metadata: e.metadata ?? {},
      prevHash: e.prevHash,
    });
    if (recomputed !== e.entryHash) {
      return {
        valid: false,
        totalEntries: entries.length,
        brokenAtSequence: e.sequence,
        reason: `entryHash tampered at sequence ${e.sequence}`,
        checkedAt: new Date().toISOString(),
      };
    }
    expectedPrev = e.entryHash;
    expectedSeq += 1;
  }
  return {
    valid: true,
    totalEntries: entries.length,
    brokenAtSequence: null,
    reason: null,
    checkedAt: new Date().toISOString(),
  };
}

export async function verifyAuditChain(): Promise<AuditChainVerification> {
  const entries = await AuditLogModel.find({}).sort({ sequence: 1 }).lean();
  return verifyAuditChainEntries(entries as Parameters<typeof verifyAuditChainEntries>[0]);
}
