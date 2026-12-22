import { describe, expect, it } from "vitest";
import { createProxyApp } from "../src/index.js";

describe("apps/proxy health skeleton", () => {
  it("constructs express app", () => {
    const app = createProxyApp(async () => ({ mongo: "ok", redis: "ok" }));
    expect(typeof app.listen).toBe("function");
  });
});
