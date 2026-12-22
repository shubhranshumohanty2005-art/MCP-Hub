import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RiskBadge } from "../src/components/RiskBadge";
import type { RiskTier } from "../src/lib/api/types";

describe("RiskBadge", () => {
  const tiers: Array<{ tier: RiskTier; expectedLabel: string }> = [
    { tier: "safe", expectedLabel: "SAFE" },
    { tier: "low", expectedLabel: "LOW" },
    { tier: "medium", expectedLabel: "MEDIUM" },
    { tier: "high", expectedLabel: "HIGH" },
    { tier: "critical", expectedLabel: "CRITICAL" },
  ];

  it.each(tiers)("renders icon + text label + class for %s", ({ tier, expectedLabel }) => {
    const { container } = render(<RiskBadge tier={tier} score={42} />);
    const badge = container.querySelector(`[data-risk-tier="${tier}"]`);
    expect(badge).not.toBeNull();
    expect(badge?.className).toContain(`badge-${tier}`);
    expect(badge?.querySelector("svg")).not.toBeNull();
    expect(screen.getByText(`${expectedLabel} · 42`)).toBeInTheDocument();
  });
});
