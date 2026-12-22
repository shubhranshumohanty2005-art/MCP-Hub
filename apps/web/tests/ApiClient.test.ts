import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest, buildQueryString, configureApiClient } from "../src/lib/api/client";

describe("API Client", () => {
  beforeEach(() => {
    configureApiClient({
      baseUrl: "http://api.test/api/v1",
      tokenProvider: async () => "mock-firebase-jwt",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    configureApiClient({ baseUrl: null, tokenProvider: null });
  });

  it("serializes query params skipping empty/undefined values", () => {
    expect(buildQueryString({ q: "fs", page: 2, status: undefined, empty: "" })).toBe(
      "?q=fs&page=2",
    );
    expect(buildQueryString({})).toBe("");
  });

  it("attaches Bearer token and parses JSON responses", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const data = await apiRequest<{ ok: boolean }>("/servers", { query: { page: 1 } });
    expect(data).toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("http://api.test/api/v1/servers?page=1");
    expect((init?.headers as Headers).get("Authorization")).toBe("Bearer mock-firebase-jwt");
  });

  it("surfaces structured ApiError with requestId from error envelope", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "FORBIDDEN",
            message: "Requires reviewer role",
            requestId: "req-abc-123",
          },
        }),
        { status: 403, headers: { "content-type": "application/json" } },
      ),
    );

    await expect(apiRequest("/policies", { method: "POST", body: {} })).rejects.toSatisfy(
      (err: unknown) => {
        return (
          err instanceof ApiError &&
          err.status === 403 &&
          err.code === "FORBIDDEN" &&
          err.requestId === "req-abc-123" &&
          err.message === "Requires reviewer role"
        );
      },
    );
  });

  it("maps network failures to ApiError without faking success", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(apiRequest("/dashboard/summary")).rejects.toSatisfy((err: unknown) => {
      return err instanceof ApiError && err.status === 0 && err.code === "NETWORK_ERROR";
    });
  });
});
