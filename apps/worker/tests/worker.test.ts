import { describe, expect, it } from "vitest";
import { QUEUE_NAMES } from "@mcphub/shared";

describe("apps/worker foundation", () => {
  it("imports canonical queue names", () => {
    expect(QUEUE_NAMES.STATIC).toBe("scan.static");
    expect(QUEUE_NAMES.SANDBOX).toBe("scan.sandbox");
    expect(QUEUE_NAMES.DIFF).toBe("scan.diff");
  });
});
