import { afterEach, describe, expect, it, vi } from "vitest";

// The published image cannot be rebuilt per deployment, so runtime config
// (window.__MCPHUB_CONFIG__) must override baked Vite values.
describe("web env runtime config", () => {
  afterEach(() => {
    delete window.__MCPHUB_CONFIG__;
    vi.resetModules();
  });

  it("prefers runtime config over build-time values", async () => {
    window.__MCPHUB_CONFIG__ = {
      apiBaseUrl: "http://runtime.example/api/v1/",
      firebaseApiKey: "runtime-key",
    };
    vi.resetModules();
    const { env, isFirebaseConfigured } = await import("../src/lib/env.js");

    expect(env.apiBaseUrl).toBe("http://runtime.example/api/v1");
    expect(env.firebase.apiKey).toBe("runtime-key");
    expect(isFirebaseConfigured).toBe(false);
  });

  it("falls back to build-time defaults when no runtime config exists", async () => {
    vi.resetModules();
    const { env, isFirebaseConfigured } = await import("../src/lib/env.js");

    expect(env.apiBaseUrl).toBe("http://localhost:4000/api/v1");
    expect(env.firebase.apiKey).toBe("");
    expect(isFirebaseConfigured).toBe(false);
  });

  it("is configured when all four Firebase web values are present at runtime", async () => {
    window.__MCPHUB_CONFIG__ = {
      firebaseApiKey: "k",
      firebaseAuthDomain: "d",
      firebaseProjectId: "p",
      firebaseAppId: "a",
    };
    vi.resetModules();
    const { isFirebaseConfigured } = await import("../src/lib/env.js");

    expect(isFirebaseConfigured).toBe(true);
  });
});
