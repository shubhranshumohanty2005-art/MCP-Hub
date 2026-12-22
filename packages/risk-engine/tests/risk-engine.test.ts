import { describe, expect, it } from "vitest";
import {
  CATEGORY_POLICIES,
  SEVERITY_BASE_POINTS,
  computeRiskScore,
  type RiskFindingInput,
} from "../src/index.js";

describe("packages/risk-engine", () => {
  it("returns 0 / safe for empty findings", () => {
    const result = computeRiskScore([]);
    expect(result.score).toBe(0);
    expect(result.rawSum).toBe(0);
    expect(result.uncappedSum).toBe(0);
    expect(result.riskTier).toBe("safe");
    expect(result.breakdown).toEqual([]);
    expect(result.categorySummaries).toEqual([]);
    expect(result.capped).toBe(false);
  });

  it("prevents trivial info noise from increasing the risk score", () => {
    const infoFindings: RiskFindingInput[] = Array.from({ length: 100 }, (_, idx) => ({
      id: `info-${idx}`,
      title: `Informational note ${idx}`,
      category: "sast",
      severity: "info",
      owaspLlm: ["LLM03:2025"],
    }));

    const result = computeRiskScore(infoFindings);
    expect(result.score).toBe(0);
    expect(result.rawSum).toBe(0);
    expect(result.riskTier).toBe("safe");
    expect(result.breakdown).toHaveLength(100);
    expect(result.breakdown.every((b) => b.points === 0)).toBe(true);
  });

  it("keeps critical poisoning/secret/drift/sandbox findings decisive", () => {
    for (const category of [
      "poisoning",
      "secret",
      "drift",
      "sandbox_behavior",
      "injection",
    ] as const) {
      const single = computeRiskScore([
        {
          id: `${category}-1`,
          title: `Critical ${category}`,
          category,
          severity: "critical",
          owaspLlm: ["LLM01:2025"],
        },
      ]);
      expect(single.score).toBe(45);
      expect(single.riskTier).toBe("medium");
      expect(single.breakdown[0]).toEqual({
        findingId: `${category}-1`,
        title: `Critical ${category}`,
        category,
        severity: "critical",
        points: 45,
        owaspLlm: "LLM01:2025",
      });

      const double = computeRiskScore([
        {
          id: `${category}-1`,
          title: `Critical 1`,
          category,
          severity: "critical",
          owaspLlm: ["LLM01:2025"],
        },
        {
          id: `${category}-2`,
          title: `Critical 2`,
          category,
          severity: "critical",
          owaspLlm: ["LLM02:2025"],
        },
      ]);
      expect(double.score).toBe(90);
      expect(double.riskTier).toBe("critical");
    }
  });

  it("applies exact category multipliers and caps without losing breakdown traceability", () => {
    // capability multiplier = 0.75, cap = 30
    // medium = 12 * 0.75 = 9; 4 mediums = 36 uncapped -> capped at 30 (9 + 9 + 9 + 3)
    const findings: RiskFindingInput[] = [1, 2, 3, 4].map((n) => ({
      id: `cap-${n}`,
      title: `Capability ${n}`,
      category: "capability",
      severity: "medium",
      owaspLlm: ["LLM06:2025"],
    }));

    const result = computeRiskScore(findings);
    expect(result.uncappedSum).toBe(36);
    expect(result.rawSum).toBe(30);
    expect(result.score).toBe(30);
    expect(result.capped).toBe(true);
    expect(result.breakdown.map((b) => b.points)).toEqual([9, 9, 9, 3]);
    expect(result.breakdown.reduce((acc, b) => acc + b.points, 0)).toBe(result.rawSum);
    expect(result.categorySummaries).toEqual([
      {
        category: "capability",
        findingCount: 4,
        uncappedPoints: 36,
        awardedPoints: 30,
        cap: CATEGORY_POLICIES.capability.cap,
        capped: true,
      },
    ]);
  });

  it("applies container_vuln and dependency_vuln multipliers deterministically", () => {
    const result = computeRiskScore([
      {
        id: "dep-1",
        title: "Dep high",
        category: "dependency_vuln",
        severity: "high",
        owaspLlm: ["LLM03:2025"],
      },
      {
        id: "ctr-1",
        title: "Container medium",
        category: "container_vuln",
        severity: "medium",
        owaspLlm: ["LLM03:2025"],
      },
    ]);
    // dep: round(25 * 0.9) = 23, ctr: round(12 * 0.85) = 10
    const depPts = Math.round(
      SEVERITY_BASE_POINTS.high * CATEGORY_POLICIES.dependency_vuln.multiplier,
    );
    const ctrPts = Math.round(
      SEVERITY_BASE_POINTS.medium * CATEGORY_POLICIES.container_vuln.multiplier,
    );
    expect(depPts).toBe(23);
    expect(ctrPts).toBe(10);
    expect(result.score).toBe(33);
    expect(result.rawSum).toBe(result.breakdown.reduce((a, b) => a + b.points, 0));
  });

  it("is order-independent and prioritizes critical findings ahead of low noise under a cap", () => {
    const lowNoise: RiskFindingInput[] = Array.from({ length: 20 }, (_, i) => ({
      id: `sast-low-${String(i).padStart(2, "0")}`,
      title: `Low SAST ${i}`,
      category: "sast",
      severity: "low",
    }));
    const crit: RiskFindingInput = {
      id: "sast-crit-01",
      title: "Critical SAST",
      category: "sast",
      severity: "critical",
      owaspLlm: ["LLM05:2025"],
    };

    const a = computeRiskScore([...lowNoise, crit]);
    const b = computeRiskScore([crit, ...lowNoise.slice().reverse()]);

    expect(a).toEqual(b);
    expect(a.breakdown[0]?.findingId).toBe("sast-crit-01");
    expect(a.breakdown[0]?.points).toBe(45);
    // Remaining headroom in sast cap (80) = 35 -> 8 full lows (32) + 1 partial (3) + 11 zeroed
    expect(a.rawSum).toBe(80);
    expect(a.uncappedSum).toBe(45 + 20 * 4);
    expect(a.capped).toBe(true);
    expect(a.breakdown.reduce((sum, item) => sum + item.points, 0)).toBe(a.rawSum);
  });

  it("caps global score at 100 while keeping exact rawSum traceable", () => {
    const result = computeRiskScore([
      {
        id: "p-1",
        title: "Poison 1",
        category: "poisoning",
        severity: "critical",
        owaspLlm: ["LLM01:2025"],
      },
      {
        id: "s-1",
        title: "Secret 1",
        category: "secret",
        severity: "critical",
        owaspLlm: ["LLM02:2025"],
      },
      {
        id: "d-1",
        title: "Drift 1",
        category: "drift",
        severity: "high",
        owaspLlm: ["LLM03:2025"],
      },
    ]);
    expect(result.rawSum).toBe(115);
    expect(result.score).toBe(100);
    expect(result.riskTier).toBe("critical");
    expect(result.capped).toBe(true);
    expect(result.breakdown.reduce((sum, item) => sum + item.points, 0)).toBe(115);
  });

  it("maps every tier boundary accurately", () => {
    // 0 -> safe
    expect(computeRiskScore([]).riskTier).toBe("safe");
    // 8 -> safe
    expect(
      computeRiskScore([
        { id: "l1", title: "L1", category: "sast", severity: "low" },
        { id: "l2", title: "L2", category: "sast", severity: "low" },
      ]),
    ).toMatchObject({ score: 8, riskTier: "safe" });
    // 12 -> low
    expect(
      computeRiskScore([{ id: "m1", title: "M1", category: "sast", severity: "medium" }]),
    ).toMatchObject({ score: 12, riskTier: "low" });
    // 29 -> low (high=25 + low=4)
    expect(
      computeRiskScore([
        { id: "h1", title: "H1", category: "sast", severity: "high" },
        { id: "l1", title: "L1", category: "sast", severity: "low" },
      ]),
    ).toMatchObject({ score: 29, riskTier: "low" });
    // 33 -> medium (high=25 + low=4 + low=4)
    expect(
      computeRiskScore([
        { id: "h1", title: "H1", category: "sast", severity: "high" },
        { id: "l1", title: "L1", category: "sast", severity: "low" },
        { id: "l2", title: "L2", category: "sast", severity: "low" },
      ]),
    ).toMatchObject({ score: 33, riskTier: "medium" });
    // 54 -> medium (2*high=50 + low=4)
    expect(
      computeRiskScore([
        { id: "h1", title: "H1", category: "sast", severity: "high" },
        { id: "h2", title: "H2", category: "sast", severity: "high" },
        { id: "l1", title: "L1", category: "sast", severity: "low" },
      ]),
    ).toMatchObject({ score: 54, riskTier: "medium" });
    // 57 -> high (crit=45 + med=12)
    expect(
      computeRiskScore([
        { id: "c1", title: "C1", category: "poisoning", severity: "critical" },
        { id: "m1", title: "M1", category: "poisoning", severity: "medium" },
      ]),
    ).toMatchObject({ score: 57, riskTier: "high" });
    // 78 -> high (2*high=50 + 2*med=24 + low=4)
    expect(
      computeRiskScore([
        { id: "h1", title: "H1", category: "poisoning", severity: "high" },
        { id: "h2", title: "H2", category: "poisoning", severity: "high" },
        { id: "m1", title: "M1", category: "poisoning", severity: "medium" },
        { id: "m2", title: "M2", category: "poisoning", severity: "medium" },
        { id: "l1", title: "L1", category: "poisoning", severity: "low" },
      ]),
    ).toMatchObject({ score: 78, riskTier: "high" });
    // 82 -> critical (crit=45 + high=25 + med=12)
    expect(
      computeRiskScore([
        { id: "c1", title: "C1", category: "poisoning", severity: "critical" },
        { id: "h1", title: "H1", category: "poisoning", severity: "high" },
        { id: "m1", title: "M1", category: "poisoning", severity: "medium" },
      ]),
    ).toMatchObject({ score: 82, riskTier: "critical" });
  });
});
