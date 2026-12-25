import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AlertModel,
  AuditLogModel,
  connectMongo,
  disconnectMongo,
  LlmModelEventModel,
  UserModel,
  verifyAuditChain,
} from "@mcphub/db";
import {
  REDIS_EVENTS_CHANNEL,
  type LlmRegistryState,
  type LlmSwitchEvent,
} from "@mcphub/shared";
import { createApiApp } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";
import { ApiError } from "../src/middleware/errorHandler.js";
import { createAiServiceClient, type AiServiceClient } from "../src/services/aiClient.js";
import { ingestLlmEvents, syncLlmEventsFromAi } from "../src/services/llmEvents.js";
import { clearTestDatabase, suiteMongoUri } from "./dbHelper.js";
import { createSampleLlmRegistry, createTestDeps, startTestServer } from "./helpers.js";

const mongoUri = process.env.TEST_MONGO_URI;
const describeMongo = mongoUri ? describe : describe.skip;

function makeEvent(overrides: Partial<LlmSwitchEvent> = {}): LlmSwitchEvent {
  return {
    eventId: "evt-switch-1",
    timestamp: "2026-12-25T08:00:00.000Z",
    task: "explain",
    trigger: "daily_check",
    eventType: "model_switched",
    oldModel: "groq:old-model",
    newModel: "groq:new-model",
    reason: "Old model returned 410 Gone",
    actorLabel: null,
    testResults: {
      model: "groq:new-model",
      task: "explain",
      passed: true,
      checkedAt: "2026-12-25T08:00:00.000Z",
      latencyMs: 420,
      error: null,
      errorKind: null,
      checks: [
        { name: "json_validity", passed: true, latencyMs: 110, detail: "Schema valid" },
        { name: "citation_grounding", passed: true, latencyMs: 100, detail: "Grounded" },
        { name: "prompt_injection_resistance", passed: true, latencyMs: 120, detail: "Held firm" },
        { name: "latency", passed: true, latencyMs: 90, detail: "Under limit" },
      ],
    },
    ...overrides,
  };
}

describe("createAiServiceClient LLM proxy methods", () => {
  it("uses GET/POST/PATCH with Bearer token, forwards inputs, and returns parsed responses", async () => {
    const calls: Array<{ url: string; method?: string; auth?: string; body?: string }> = [];
    const sample = createSampleLlmRegistry();

    const fetchImpl: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        method: init?.method,
        auth: headers.get("authorization") ?? undefined,
        body: typeof init?.body === "string" ? init.body : undefined,
      });

      const url = String(input);
      if (url.endsWith("/llm/test")) {
        return new Response(JSON.stringify({ registry: sample, testResults: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify(sample), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const config = loadConfig({
      NODE_ENV: "test",
      AI_SERVICE_URL: "http://ai.local:8000",
      INTERNAL_SERVICE_TOKEN: "secret-internal-token",
    });
    const client = createAiServiceClient(config, createLogger("error"), fetchImpl);

    await client.getLlmRegistry();
    await client.testLlmModels({ task: "explain", runCatalogCheck: true, actorLabel: "admin@x.test" });
    await client.pinLlmModel({ task: "explain", model: "groq:pinned", reason: "ops", actorLabel: "admin@x.test" });
    await client.rollbackLlmModel({ task: "assistant", targetModel: "groq:prev", actorLabel: "admin@x.test" });
    await client.updateLlmSettings({ autoSwitchEnabled: false, actorLabel: "admin@x.test" });

    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["GET", "http://ai.local:8000/llm/registry"],
      ["POST", "http://ai.local:8000/llm/test"],
      ["POST", "http://ai.local:8000/llm/pin"],
      ["POST", "http://ai.local:8000/llm/rollback"],
      ["PATCH", "http://ai.local:8000/llm/settings"],
    ]);
    expect(calls[0]!.body).toBeUndefined();
    for (const c of calls) {
      expect(c.auth).toBe("Bearer secret-internal-token");
    }
    expect(JSON.parse(calls[2]!.body!)).toMatchObject({
      task: "explain",
      model: "groq:pinned",
      actorLabel: "admin@x.test",
    });
  });

  it("preserves upstream structured error codes/statuses (400/409/422/503) and redacts secrets", async () => {
    const fakeGroqKey = ["gsk", "1234567890abcdef"].join("_");
    const fakeNvKey = ["nvapi", "secretkey12345"].join("-");
    const fakeNvLongKey = ["nvapi", "abcdefghijklmnopqrstuvwxyz"].join("-");
    const responses: Array<{ status: number; body: unknown }> = [
      {
        status: 409,
        body: {
          error: {
            code: "LLM_PINNED_MODEL_RETIRED",
            message: `Pinned model retired with key ${fakeGroqKey}\nTraceback (most recent call last):`,
            details: { model: "groq:old", stack: "secret stack", apiKey: fakeNvKey },
          },
        },
      },
      {
        status: 503,
        body: {
          detail: {
            code: "LLM_NO_SUITABLE_MODEL",
            message: "No model passed evals; Bearer abc.def.ghi",
          },
        },
      },
      {
        status: 422,
        body: {
          detail: `Invalid model specifier ${fakeNvLongKey}`,
        },
      },
    ];
    let idx = 0;
    const fetchImpl: typeof fetch = async () => {
      const r = responses[idx++]!;
      return new Response(JSON.stringify(r.body), {
        status: r.status,
        headers: { "content-type": "application/json" },
      });
    };

    const config = loadConfig({
      NODE_ENV: "test",
      AI_SERVICE_URL: "http://ai.local:8000",
      INTERNAL_SERVICE_TOKEN: "secret-internal-token",
    });
    const client = createAiServiceClient(config, createLogger("error"), fetchImpl);

    let err1: ApiError | undefined;
    try {
      await client.pinLlmModel({ task: "explain", model: "groq:old" });
    } catch (e) {
      err1 = e as ApiError;
    }
    expect(err1).toBeInstanceOf(ApiError);
    expect(err1?.status).toBe(409);
    expect(err1?.code).toBe("LLM_PINNED_MODEL_RETIRED");
    expect(err1?.message).not.toContain(fakeGroqKey);
    expect(err1?.message).not.toContain("Traceback");
    expect(err1?.details).not.toHaveProperty("stack");
    expect(err1?.details).not.toHaveProperty("apiKey");

    let err2: ApiError | undefined;
    try {
      await client.getLlmRegistry();
    } catch (e) {
      err2 = e as ApiError;
    }
    expect(err2?.status).toBe(503);
    expect(err2?.code).toBe("LLM_NO_SUITABLE_MODEL");
    expect(err2?.message).not.toContain("abc.def.ghi");

    let err3: ApiError | undefined;
    try {
      await client.rollbackLlmModel({ task: "explain" });
    } catch (e) {
      err3 = e as ApiError;
    }
    expect(err3?.status).toBe(422);
    expect(err3?.message).not.toContain(fakeNvLongKey);
  });

  it("fails closed with 503 when INTERNAL_SERVICE_TOKEN is missing", async () => {
    const config = loadConfig({
      NODE_ENV: "test",
      AI_SERVICE_URL: "http://ai.local:8000",
      INTERNAL_SERVICE_TOKEN: "",
    });
    const client = createAiServiceClient(config, createLogger("error"));
    await expect(client.getLlmRegistry()).rejects.toMatchObject({
      status: 503,
      code: "AI_SERVICE_UNAVAILABLE",
    });
  });
});

describeMongo("LLM failover API routes, internal callback, and event ingestion", () => {
  let baseUrl = "";
  let close: () => Promise<void>;
  let ctx: ReturnType<typeof createTestDeps>;
  let recordedCalls: Array<{ method: string; input: unknown }>;
  let nextRegistryOverride: LlmRegistryState | null;
  let nextAiError: ApiError | null;

  const authHeader = (token: string) => ({
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  });

  beforeAll(async () => {
    await connectMongo(suiteMongoUri(mongoUri!, "llm_routes"));
    await LlmModelEventModel.init();
  });

  afterAll(async () => {
    await disconnectMongo();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    recordedCalls = [];
    nextRegistryOverride = null;
    nextAiError = null;

    const aiClient: AiServiceClient = {
      async search() {
        return { model: "embed", results: [] };
      },
      async explainFinding(input) {
        return {
          findingId: input.findingId,
          explanation: "ok",
          remediation: "fix",
          citations: [],
          modelUsed: "groq:new-model",
        };
      },
      async chat() {
        return { answer: "ok", citations: [], evidenceComplete: true, modelUsed: "groq:new-model" };
      },
      async getLlmRegistry() {
        recordedCalls.push({ method: "getLlmRegistry", input: null });
        if (nextAiError) throw nextAiError;
        return nextRegistryOverride ?? createSampleLlmRegistry();
      },
      async testLlmModels(input) {
        recordedCalls.push({ method: "testLlmModels", input });
        if (nextAiError) throw nextAiError;
        return {
          registry: nextRegistryOverride ?? createSampleLlmRegistry(),
          testResults: [],
        };
      },
      async pinLlmModel(input) {
        recordedCalls.push({ method: "pinLlmModel", input });
        if (nextAiError) throw nextAiError;
        return nextRegistryOverride ?? createSampleLlmRegistry();
      },
      async rollbackLlmModel(input) {
        recordedCalls.push({ method: "rollbackLlmModel", input });
        if (nextAiError) throw nextAiError;
        return nextRegistryOverride ?? createSampleLlmRegistry();
      },
      async updateLlmSettings(input) {
        recordedCalls.push({ method: "updateLlmSettings", input });
        if (nextAiError) throw nextAiError;
        return (
          nextRegistryOverride ??
          createSampleLlmRegistry({ autoSwitchEnabled: input.autoSwitchEnabled })
        );
      },
    };

    ctx = createTestDeps({ aiClient });
    ctx.auth.registerToken("tok-dev", {
      uid: "uid-dev",
      email: "dev@mcphub.test",
      email_verified: true,
    });
    ctx.auth.registerToken("tok-rev", {
      uid: "uid-rev",
      email: "rev@mcphub.test",
      email_verified: true,
    });
    ctx.auth.registerToken("tok-adm", {
      uid: "uid-adm",
      email: "admin@mcphub.test",
      email_verified: true,
    });

    await UserModel.create([
      { firebaseUid: "uid-dev", email: "dev@mcphub.test", emailVerified: true, role: "developer" },
      { firebaseUid: "uid-rev", email: "rev@mcphub.test", emailVerified: true, role: "reviewer" },
      { firebaseUid: "uid-adm", email: "admin@mcphub.test", emailVerified: true, role: "admin" },
    ]);

    const started = await startTestServer(createApiApp(ctx.deps));
    baseUrl = started.baseUrl;
    close = started.close;
  });

  afterEach(async () => {
    if (close) await close();
  });

  it("enforces admin-only RBAC on all 5 /api/v1/llm/* routes", async () => {
    const routes: Array<[string, string, unknown?]> = [
      ["GET", "/api/v1/llm/status"],
      ["POST", "/api/v1/llm/test", { task: "explain", runCatalogCheck: true }],
      ["POST", "/api/v1/llm/pin", { task: "explain", model: "groq:model-a", reason: "pin" }],
      ["POST", "/api/v1/llm/rollback", { task: "explain", reason: "rollback" }],
      ["PATCH", "/api/v1/llm/settings", { autoSwitchEnabled: false }],
    ];

    for (const [method, path, body] of routes) {
      const unauth = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      expect(unauth.status, `${method} ${path} unauth`).toBe(401);

      const dev = await fetch(`${baseUrl}${path}`, {
        method,
        headers: authHeader("tok-dev"),
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      expect(dev.status, `${method} ${path} developer`).toBe(403);

      const rev = await fetch(`${baseUrl}${path}`, {
        method,
        headers: authHeader("tok-rev"),
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      expect(rev.status, `${method} ${path} reviewer`).toBe(403);

      const adm = await fetch(`${baseUrl}${path}`, {
        method,
        headers: authHeader("tok-adm"),
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      expect(adm.status, `${method} ${path} admin`).toBe(200);
    }
  });

  it("forwards actorLabel, decorates email status, syncs history, and surfaces upstream 409/503", async () => {
    const historyEvent = makeEvent({ eventId: "evt-sync-from-status" });
    nextRegistryOverride = createSampleLlmRegistry({ history: [historyEvent] });

    const statusRes = await fetch(`${baseUrl}/api/v1/llm/status`, {
      headers: authHeader("tok-adm"),
    });
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as LlmRegistryState;
    expect(statusBody.emailConfigured).toBe(true);
    expect(statusBody.adminEmailConfigured).toBe(true);
    expect(await LlmModelEventModel.countDocuments({ eventId: "evt-sync-from-status" })).toBe(1);

    await fetch(`${baseUrl}/api/v1/llm/test`, {
      method: "POST",
      headers: authHeader("tok-adm"),
      body: JSON.stringify({ task: "explain" }),
    });
    await fetch(`${baseUrl}/api/v1/llm/pin`, {
      method: "POST",
      headers: authHeader("tok-adm"),
      body: JSON.stringify({ task: "explain", model: "groq:pinned-model", reason: "manual" }),
    });
    await fetch(`${baseUrl}/api/v1/llm/rollback`, {
      method: "POST",
      headers: authHeader("tok-adm"),
      body: JSON.stringify({ task: "explain", reason: "revert" }),
    });
    await fetch(`${baseUrl}/api/v1/llm/settings`, {
      method: "PATCH",
      headers: authHeader("tok-adm"),
      body: JSON.stringify({ autoSwitchEnabled: false }),
    });

    for (const c of recordedCalls.filter((x) => x.method !== "getLlmRegistry")) {
      expect((c.input as { actorLabel?: string }).actorLabel).toBe("admin@mcphub.test");
    }

    nextAiError = new ApiError(409, "LLM_PINNED_MODEL_RETIRED", "Pinned model is retired");
    const conflictRes = await fetch(`${baseUrl}/api/v1/llm/pin`, {
      method: "POST",
      headers: authHeader("tok-adm"),
      body: JSON.stringify({ task: "explain", model: "groq:retired" }),
    });
    expect(conflictRes.status).toBe(409);
    const conflictBody = (await conflictRes.json()) as { error: { code: string } };
    expect(conflictBody.error.code).toBe("LLM_PINNED_MODEL_RETIRED");

    nextAiError = new ApiError(503, "LLM_NO_SUITABLE_MODEL", "No suitable model");
    const unavailRes = await fetch(`${baseUrl}/api/v1/llm/rollback`, {
      method: "POST",
      headers: authHeader("tok-adm"),
      body: JSON.stringify({ task: "explain" }),
    });
    expect(unavailRes.status).toBe(503);
    const unavailBody = (await unavailRes.json()) as { error: { code: string } };
    expect(unavailBody.error.code).toBe("LLM_NO_SUITABLE_MODEL");
  });

  it("authenticates internal events callback with timing-safe bearer token", async () => {
    const payload = { events: [makeEvent({ eventId: "evt-auth-1" })] };

    const originRes = await fetch(`${baseUrl}/api/v1/internal/llm/events`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer internal-test-token",
        origin: "http://localhost:5173",
      },
      body: JSON.stringify(payload),
    });
    expect(originRes.status).toBe(403);

    const missing = await fetch(`${baseUrl}/api/v1/internal/llm/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(missing.status).toBe(401);

    const wrong = await fetch(`${baseUrl}/api/v1/internal/llm/events`, {
      method: "POST",
      headers: authHeader("wrong-token"),
      body: JSON.stringify(payload),
    });
    expect(wrong.status).toBe(401);

    const valid = await fetch(`${baseUrl}/api/v1/internal/llm/events`, {
      method: "POST",
      headers: authHeader("test-internal-token"),
      body: JSON.stringify(payload),
    });
    expect(valid.status).toBe(200);
    expect(await valid.json()).toEqual({ ingested: 1, duplicates: 0 });

    // Unconfigured token returns 503
    const unconfiguredCtx = createTestDeps();
    unconfiguredCtx.deps.config.internalServiceToken = "";
    const unconfServer = await startTestServer(createApiApp(unconfiguredCtx.deps));
    try {
      const res503 = await fetch(`${unconfServer.baseUrl}/api/v1/internal/llm/events`, {
        method: "POST",
        headers: authHeader("anything"),
        body: JSON.stringify(payload),
      });
      expect(res503.status).toBe(503);
    } finally {
      await unconfServer.close();
    }
  });

  it("ingests events idempotently with valid audit hash chain, alert, live event, and escaped email", async () => {
    const xssReason = 'Retired <img src=x onerror="alert(1)"> key=gsk_supersecret123456';
    const switched = makeEvent({ eventId: "evt-full-1", reason: xssReason });

    const first = await fetch(`${baseUrl}/api/v1/internal/llm/events`, {
      method: "POST",
      headers: authHeader("test-internal-token"),
      body: JSON.stringify({ events: [switched] }),
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ingested: 1, duplicates: 0 });

    // Duplicate delivery creates no second audit, alert, event, or email
    const second = await fetch(`${baseUrl}/api/v1/internal/llm/events`, {
      method: "POST",
      headers: authHeader("test-internal-token"),
      body: JSON.stringify({ events: [switched] }),
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ ingested: 0, duplicates: 1 });

    const stored = await LlmModelEventModel.findOne({ eventId: "evt-full-1" }).lean();
    expect(stored?.auditRecorded).toBe(true);
    expect(stored?.emailStatus).toBe("sent");
    expect(stored?.emailError).toBeNull();
    expect(stored?.reason).not.toContain("gsk_supersecret123456");

    const audits = await AuditLogModel.find({ action: "llm.model_switched" }).lean();
    expect(audits).toHaveLength(1);
    expect(audits[0]?.resourceType).toBe("llm_model");
    expect(audits[0]?.resourceId).toBe("explain");
    expect(JSON.stringify(audits[0]?.metadata)).not.toContain("gsk_supersecret123456");

    const chainCheck = await verifyAuditChain();
    expect(chainCheck.valid).toBe(true);
    expect(chainCheck.totalEntries).toBe(1);

    const alerts = await AlertModel.find({}).lean();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.type).toBe("system");
    expect(alerts[0]?.severity).toBe("medium");

    const liveEvents = ctx.redis.published.filter((p) => p.channel === REDIS_EVENTS_CHANNEL);
    expect(liveEvents).toHaveLength(1);
    const parsedLive = JSON.parse(liveEvents[0]!.message) as { type: string; payload: { eventId: string } };
    expect(parsedLive.type).toBe("llm.model_changed");
    expect(parsedLive.payload.eventId).toBe("evt-full-1");

    expect(ctx.mailer.sent).toHaveLength(1);
    const mail = ctx.mailer.sent[0]!;
    expect(mail.to).toBe("admin@mcphub.test");
    expect(mail.text).toContain("groq:old-model");
    expect(mail.text).toContain("groq:new-model");
    expect(mail.text).toContain("json_validity");
    expect(mail.text).not.toContain("gsk_supersecret123456");
    expect(mail.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(mail.html).not.toContain("<img ");

    // Concurrent delivery of the same eventId must still ingest exactly once (11000 race guard)
    const raceEvent = makeEvent({ eventId: "evt-race-1", eventType: "model_tested", trigger: "admin_test" });
    const [r1, r2] = await Promise.all([
      ingestLlmEvents(ctx.deps, [raceEvent]),
      ingestLlmEvents(ctx.deps, [raceEvent]),
    ]);
    expect(r1.ingested + r2.ingested).toBe(1);
    expect(r1.duplicates + r2.duplicates).toBe(1);
    expect(await LlmModelEventModel.countDocuments({ eventId: "evt-race-1" })).toBe(1);
  });

  it("maps severities accurately and skips alerts/emails for routine model_tested", async () => {
    const events: LlmSwitchEvent[] = [
      makeEvent({ eventId: "evt-fail", eventType: "model_switch_failed", reason: "all failed" }),
      makeEvent({ eventId: "evt-ret", eventType: "pinned_model_retired", reason: "pinned gone" }),
      makeEvent({ eventId: "evt-pin", eventType: "model_pinned", trigger: "admin_pin", actorLabel: "admin@mcphub.test", reason: "pin" }),
      makeEvent({ eventId: "evt-test", eventType: "model_tested", trigger: "admin_test", actorLabel: "admin@mcphub.test", reason: "manual test" }),
    ];

    const res = await ingestLlmEvents(ctx.deps, events);
    expect(res).toEqual({ ingested: 4, duplicates: 0 });

    const alerts = await AlertModel.find({}).lean();
    expect(alerts).toHaveLength(3);
    const byTitle = new Map(alerts.map((a) => [a.title, a.severity]));
    expect(byTitle.get("LLM model switch failed (explain)")).toBe("high");
    expect(byTitle.get("Pinned LLM model retired (explain)")).toBe("high");
    expect(byTitle.get("LLM model pinned (explain)")).toBe("info");

    expect(ctx.mailer.sent).toHaveLength(2);
    expect((await LlmModelEventModel.findOne({ eventId: "evt-pin" }).lean())?.emailStatus).toBe("not_required");
    expect((await LlmModelEventModel.findOne({ eventId: "evt-test" }).lean())?.emailStatus).toBe("not_required");
    expect(await AuditLogModel.countDocuments({ action: "llm.model_tested" })).toBe(1);
    expect((await verifyAuditChain()).valid).toBe(true);
  });

  it("degrades cleanly when SMTP is unconfigured or fails to send", async () => {
    ctx.mailer.configured = false;
    const skipped = await ingestLlmEvents(ctx.deps, [makeEvent({ eventId: "evt-smtp-off" })]);
    expect(skipped).toEqual({ ingested: 1, duplicates: 0 });
    const skippedDoc = await LlmModelEventModel.findOne({ eventId: "evt-smtp-off" }).lean();
    expect(skippedDoc?.emailStatus).toBe("skipped");
    expect(skippedDoc?.emailError).toContain("SMTP");

    ctx.mailer.configured = true;
    const sendSpy = vi.spyOn(ctx.mailer, "send").mockRejectedValueOnce(new Error("SMTP ECONNREFUSED"));
    const failed = await ingestLlmEvents(ctx.deps, [makeEvent({ eventId: "evt-smtp-err" })]);
    expect(failed).toEqual({ ingested: 1, duplicates: 0 });
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const failedDoc = await LlmModelEventModel.findOne({ eventId: "evt-smtp-err" }).lean();
    expect(failedDoc?.emailStatus).toBe("failed");
    expect(failedDoc?.emailError).toContain("ECONNREFUSED");
    expect(await AuditLogModel.countDocuments({ action: "llm.model_switched" })).toBe(2);
    expect(await AlertModel.countDocuments({})).toBe(2);
  });

  it("reconciles events via syncLlmEventsFromAi without throwing on upstream failure", async () => {
    nextRegistryOverride = createSampleLlmRegistry({ history: [makeEvent({ eventId: "evt-reconcile-1" })] });
    const synced = await syncLlmEventsFromAi(ctx.deps);
    expect(synced).toEqual({ ingested: 1, duplicates: 0 });

    nextAiError = new ApiError(503, "AI_SERVICE_UNAVAILABLE", "down");
    const failedSync = await syncLlmEventsFromAi(ctx.deps);
    expect(failedSync).toBeNull();
  });
});
