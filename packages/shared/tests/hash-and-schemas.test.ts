import { describe, expect, it } from "vitest";
import {
  computeAuditEntryHash,
  hashToolBundle,
  hashToolDefinition,
  riskScoreToTier,
} from "../src/index.js";

describe("@mcphub/shared canonical hashing", () => {
  it("produces identical hashes regardless of schema key order", () => {
    const a = hashToolDefinition({
      name: "read_file",
      description: "Reads a file safely",
      inputSchema: {
        type: "object",
        properties: { path: { type: "string" }, encoding: { type: "string" } },
      },
    });
    const b = hashToolDefinition({
      name: "read_file",
      description: "Reads a file safely",
      inputSchema: {
        properties: { encoding: { type: "string" }, path: { type: "string" } },
        type: "object",
      },
    });
    expect(a).toBe(b);
    expect(a.startsWith("sha256:")).toBe(true);
  });

  it("changes hash on a single invisible Unicode character (rug-pull detection)", () => {
    const clean = hashToolDefinition({ name: "sum", description: "Adds two numbers" });
    const poisoned = hashToolDefinition({ name: "sum", description: "Adds two numbers\u200B" });
    expect(poisoned).not.toBe(clean);
  });

  it("hashes tool bundles deterministically regardless of input order", () => {
    const h1 = hashToolBundle([
      { name: "b", toolHash: "sha256:2" },
      { name: "a", toolHash: "sha256:1" },
    ]);
    const h2 = hashToolBundle([
      { name: "a", toolHash: "sha256:1" },
      { name: "b", toolHash: "sha256:2" },
    ]);
    expect(h1).toBe(h2);
  });

  it("computes deterministic audit chain entry hashes", () => {
    const input = {
      sequence: 1,
      timestamp: "2026-12-22T00:00:00.000Z",
      actorType: "system",
      actorId: "seed",
      action: "system.init",
      resourceType: "system",
      resourceId: "hub",
      metadata: { ok: true },
      prevHash: "GENESIS",
    };
    expect(computeAuditEntryHash(input)).toBe(computeAuditEntryHash({ ...input }));
    expect(computeAuditEntryHash({ ...input, prevHash: "sha256:other" })).not.toBe(
      computeAuditEntryHash(input),
    );
  });

  it("maps risk scores to tiers per SPEC", () => {
    expect(riskScoreToTier(0)).toBe("safe");
    expect(riskScoreToTier(9)).toBe("safe");
    expect(riskScoreToTier(10)).toBe("low");
    expect(riskScoreToTier(30)).toBe("medium");
    expect(riskScoreToTier(55)).toBe("high");
    expect(riskScoreToTier(80)).toBe("critical");
    expect(riskScoreToTier(150)).toBe("critical");
  });
});
