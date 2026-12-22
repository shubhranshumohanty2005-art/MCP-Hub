import { describe, expect, it } from "vitest";
import { computeAuditEntryHash } from "@mcphub/shared";
import { verifyAuditChainEntries } from "../src/audit.js";

describe("@mcphub/db audit hash-chain verifier", () => {
  const makeEntry = (seq: number, prevHash: string, action = "tool_call.blocked") => {
    const timestamp = `2026-12-22T00:00:0${seq}.000Z`;
    const base = {
      sequence: seq,
      timestamp,
      actorType: "proxy",
      actorId: "proxy-1",
      action,
      resourceType: "tool_call",
      resourceId: `tr-${seq}`,
      traceId: `tr-${seq}`,
      metadata: { ruleId: "pol-default-deny" },
      prevHash,
    };
    return { ...base, entryHash: computeAuditEntryHash(base) };
  };

  it("accepts a valid chain", async () => {
    const e1 = makeEntry(1, "GENESIS");
    const e2 = makeEntry(2, e1.entryHash);
    const res = await verifyAuditChainEntries([e1, e2]);
    expect(res.valid).toBe(true);
    expect(res.totalEntries).toBe(2);
  });

  it("detects modified entry metadata", async () => {
    const e1 = makeEntry(1, "GENESIS");
    const e2 = makeEntry(2, e1.entryHash);
    e2.metadata = { ruleId: "tampered" };
    const res = await verifyAuditChainEntries([e1, e2]);
    expect(res.valid).toBe(false);
    expect(res.brokenAtSequence).toBe(2);
  });

  it("detects deleted sequence gap", async () => {
    const e1 = makeEntry(1, "GENESIS");
    const e3 = makeEntry(3, e1.entryHash);
    const res = await verifyAuditChainEntries([e1, e3]);
    expect(res.valid).toBe(false);
    expect(res.brokenAtSequence).toBe(3);
  });
});
