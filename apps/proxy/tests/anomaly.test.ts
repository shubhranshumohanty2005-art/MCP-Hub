import { describe, expect, it } from "vitest";
import { scoreToolCallAnomaly } from "../src/anomaly/index.js";

// Regression test for CodeQL js/polynomial-redos (#49): the AI service URL was
// trimmed with an anchored /\/+$/ regex.
describe("anomaly scorer endpoint normalization", () => {
  it("strips trailing slashes from the AI service URL", async () => {
    let captured = "";
    const fetchImpl = (async (url: string | URL | Request) => {
      captured = String(url);
      return new Response(
        JSON.stringify({ score: 0.1, isAnomalous: false, reasons: [], modelUsed: "test-anomaly" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const result = await scoreToolCallAnomaly(
      { agentId: "agent-1", serverSlug: "docs", toolName: "read_doc" },
      {
        aiServiceUrl: `http://ai.test.local${"/".repeat(50_000)}`,
        timeoutMs: 1000,
        fetchImpl,
      },
    );

    expect(captured).toBe("http://ai.test.local/anomaly/score");
    expect(result.degraded).toBe(false);
    expect(result.modelUsed).toBe("test-anomaly");
  });
});
