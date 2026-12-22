import { describe, expect, it } from "vitest";
import { createApp } from "../src/index.js";

describe("apps/api health skeleton", () => {
  it("constructs express app", () => {
    const app = createApp(async () => ({ mongo: "ok", redis: "ok" }));
    expect(typeof app.listen).toBe("function");
  });
});
