import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApiApp } from "../src/app.js";
import { createTestDeps, startTestServer } from "./helpers.js";

describe("apps/api health, readiness, metrics, and error envelope", () => {
  let baseUrl = "";
  let close: () => Promise<void>;

  beforeAll(async () => {
    const { deps } = createTestDeps({
      readinessChecks: async () => ({ mongo: "ok", redis: "ok" }),
    });
    const started = await startTestServer(createApiApp(deps));
    baseUrl = started.baseUrl;
    close = started.close;
  });

  afterAll(async () => {
    await close();
  });

  it("GET /health returns 200 ok", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; service: string };
    expect(body.status).toBe("ok");
    expect(body.service).toBe("api");
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("GET /ready returns 200 when dependencies are ok", async () => {
    const res = await fetch(`${baseUrl}/ready`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; checks: Record<string, string> };
    expect(body.checks.mongo).toBe("ok");
    expect(body.checks.redis).toBe("ok");
  });

  it("GET /ready returns 503 when a dependency is down", async () => {
    const { deps } = createTestDeps({
      readinessChecks: async () => ({ mongo: "ok", redis: "down" }),
    });
    const down = await startTestServer(createApiApp(deps));
    try {
      const res = await fetch(`${down.baseUrl}/ready`);
      expect(res.status).toBe(503);
    } finally {
      await down.close();
    }
  });

  it("GET /metrics exposes Prometheus counters", async () => {
    const res = await fetch(`${baseUrl}/metrics`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("mcphub_api_http_requests_total");
    expect(text).toContain("mcphub_api_http_request_duration_seconds");
    expect(text).toContain("mcphub_api_otp_events_total");
    expect(text).toContain("mcphub_api_auth_attempts_total");
  });

  it("unknown route returns unified error envelope with requestId", async () => {
    const res = await fetch(`${baseUrl}/does-not-exist`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string; requestId: string } };
    expect(body.error.code).toBe("NOT_FOUND");
    expect(body.error.requestId).toBeTruthy();
  });
});
