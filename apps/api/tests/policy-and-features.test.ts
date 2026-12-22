import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AgentModel,
  ApprovalModel,
  connectMongo,
  disconnectMongo,
  FindingModel,
  PolicyModel,
  ServerModel,
  ServerVersionModel,
  ToolModel,
  UserModel,
} from "@mcphub/db";
import { clearTestDatabase, suiteMongoUri } from "./dbHelper.js";
import { APPROVAL_CHANNEL_PREFIX, REDIS_EVENTS_CHANNEL } from "@mcphub/shared";
import { createApiApp } from "../src/app.js";
import { seedDefaultPolicies } from "../src/services/policySeed.js";
import { createFakeAiClient, createTestDeps, startTestServer } from "./helpers.js";

const mongoUri = process.env.TEST_MONGO_URI;
const describeMongo = mongoUri ? describe : describe.skip;

describeMongo(
  "Policies, server import SSRF, approval dual-publish, audit chain, and AI fallback",
  () => {
    let baseUrl = "";
    let close: () => Promise<void>;
    let redis: ReturnType<typeof createTestDeps>["redis"];
    let queues: ReturnType<typeof createTestDeps>["queues"];

    beforeAll(async () => {
      await connectMongo(suiteMongoUri(mongoUri!, "policy_features"));
    });

    afterAll(async () => {
      await disconnectMongo();
    });

    beforeEach(async () => {
      await clearTestDatabase();
      const ctx = createTestDeps();
      redis = ctx.redis;
      queues = ctx.queues;
      ctx.auth.registerToken("tok-adm", {
        uid: "uid-adm",
        email: "admin@mcphub.test",
        email_verified: true,
      });
      await UserModel.create({
        firebaseUid: "uid-adm",
        email: "admin@mcphub.test",
        emailVerified: true,
        role: "admin",
      });

      const started = await startTestServer(createApiApp(ctx.deps));
      baseUrl = started.baseUrl;
      close = started.close;
    });

    afterEach(async () => {
      if (close) await close();
    });

    it("idempotently seeds all 6 default policies including pol-finance-no-network", async () => {
      const first = await seedDefaultPolicies();
      const second = await seedDefaultPolicies();
      expect(first).toBe(6);
      expect(second).toBe(0);
      const rules = await PolicyModel.find({}).lean();
      const ids = rules.map((r) => r.ruleId);
      expect(ids).toContain("pol-default-deny");
      expect(ids).toContain("pol-finance-no-network");
      expect(ids).toContain("pol-critical-block");
      expect(ids).toContain("pol-destructive-approval");
      expect(ids).toContain("pol-high-approval");
      expect(ids).toContain("pol-allow-safe-read");
    });

    it("blocks SSRF git import and queues scan.static on valid HTTPS import", async () => {
      const bad = await fetch(`${baseUrl}/api/v1/servers`, {
        method: "POST",
        headers: { authorization: "Bearer tok-adm", "content-type": "application/json" },
        body: JSON.stringify({
          name: "Bad Server",
          sourceType: "git",
          sourceUrl: "https://169.254.169.254/latest/meta-data/",
          transport: "stdio",
        }),
      });
      expect(bad.status).toBe(400);
      expect(queues.staticJobs).toHaveLength(0);

      const good = await fetch(`${baseUrl}/api/v1/servers`, {
        method: "POST",
        headers: { authorization: "Bearer tok-adm", "content-type": "application/json" },
        body: JSON.stringify({
          name: "Good Server",
          sourceType: "git",
          sourceUrl: "https://github.com/modelcontextprotocol/servers",
          transport: "stdio",
          version: "1.0.0",
        }),
      });
      expect(good.status).toBe(201);
      expect(queues.staticJobs).toHaveLength(1);
    });

    it("atomically resolves pending approval and publishes to BOTH mcphub:events and mcphub:approvals:<id>", async () => {
      const admin = await UserModel.findOne({ email: "admin@mcphub.test" }).lean();
      const server = await ServerModel.create({
        slug: "pay-srv",
        name: "Pay Server",
        description: "Payments",
        sourceType: "manifest",
        transport: "stdio",
        ownerId: admin!._id,
        status: "approved",
        capabilities: ["destructive"],
        riskTier: "high",
      });
      const version = await ServerVersionModel.create({
        serverId: server._id,
        version: "1.0.0",
        createdBy: admin!._id,
      });
      const agent = await AgentModel.create({
        name: "ops-agent",
        tags: [],
        ownerId: admin!._id,
      });
      const approval = await ApprovalModel.create({
        traceId: "trace-approve-1",
        agentId: agent._id,
        serverId: server._id,
        versionId: version._id,
        toolName: "drop_temp",
        toolHash: "sha256:def",
        ruleId: "pol-destructive-approval",
        reason: "Destructive",
        riskTier: "high",
        capabilities: ["destructive"],
        status: "pending",
        requestedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      });
      const approvalId = String(approval._id);

      const r1 = await fetch(`${baseUrl}/api/v1/approvals/${approvalId}/resolve`, {
        method: "POST",
        headers: { authorization: "Bearer tok-adm", "content-type": "application/json" },
        body: JSON.stringify({ decision: "approved", note: "Ticket #123" }),
      });
      expect(r1.status).toBe(200);

      const channels = redis.published.map((p) => p.channel);
      expect(channels).toContain(REDIS_EVENTS_CHANNEL);
      expect(channels).toContain(`${APPROVAL_CHANNEL_PREFIX}${approvalId}`);

      // Second resolve must conflict (409)
      const r2 = await fetch(`${baseUrl}/api/v1/approvals/${approvalId}/resolve`, {
        method: "POST",
        headers: { authorization: "Bearer tok-adm", "content-type": "application/json" },
        body: JSON.stringify({ decision: "denied" }),
      });
      expect(r2.status).toBe(409);

      // Audit chain must be valid and exportable in JSON/CSV
      const verifyRes = await fetch(`${baseUrl}/api/v1/audit/verify`, {
        headers: { authorization: "Bearer tok-adm" },
      });
      expect(verifyRes.status).toBe(200);
      const verify = (await verifyRes.json()) as { valid: boolean; totalEntries: number };
      expect(verify.valid).toBe(true);
      expect(verify.totalEntries).toBeGreaterThanOrEqual(1);

      const csvRes = await fetch(`${baseUrl}/api/v1/audit/export?format=csv`, {
        headers: { authorization: "Bearer tok-adm" },
      });
      expect(csvRes.status).toBe(200);
      expect(csvRes.headers.get("content-type")).toContain("text/csv");
      expect(await csvRes.text()).toContain("approval.resolved");
    });

    it("builds permission graph from agents x servers x tools", async () => {
      await seedDefaultPolicies();
      const admin = await UserModel.findOne({ email: "admin@mcphub.test" }).lean();
      const server = await ServerModel.create({
        slug: "net-srv",
        name: "Net Server",
        description: "Network tool",
        sourceType: "manifest",
        transport: "stdio",
        ownerId: admin!._id,
        status: "approved",
        capabilities: ["network"],
        riskTier: "low",
      });
      const version = await ServerVersionModel.create({
        serverId: server._id,
        version: "1.0.0",
        createdBy: admin!._id,
      });
      server.approvedVersionId = version._id;
      await server.save();
      await ToolModel.create({
        serverId: server._id,
        versionId: version._id,
        name: "fetch_url",
        description: "Fetches URL",
        toolHash: "sha256:123",
        capabilities: ["network"],
      });
      await AgentModel.create({
        name: "finance-bot",
        tags: ["finance"],
        ownerId: admin!._id,
      });

      const res = await fetch(`${baseUrl}/api/v1/servers/graph`, {
        headers: { authorization: "Bearer tok-adm" },
      });
      expect(res.status).toBe(200);
      const graph = (await res.json()) as {
        nodes: Array<{ type: string }>;
        edges: Array<{ decision: string; ruleId: string }>;
      };
      expect(graph.nodes.map((n) => n.type)).toEqual(
        expect.arrayContaining(["agent", "server", "tool"]),
      );
      expect(graph.edges.length).toBeGreaterThanOrEqual(2);
    });

    it("falls back to keyword search and returns 503 for explain/assistant when AI service is unavailable", async () => {
      await close();
      const ctx = createTestDeps({ aiClient: createFakeAiClient(false) });
      ctx.auth.registerToken("tok-adm", {
        uid: "uid-adm",
        email: "admin@mcphub.test",
        email_verified: true,
      });
      const admin = await UserModel.findOne({ email: "admin@mcphub.test" }).lean();
      const srv = await ServerModel.create({
        slug: "search-me",
        name: "Search Target",
        description: "Findable server",
        sourceType: "manifest",
        transport: "stdio",
        ownerId: admin!._id,
        status: "approved",
      });
      const finding = await FindingModel.create({
        serverId: srv._id,
        fingerprint: "fp_test_ai_1",
        scanner: "semgrep",
        ruleId: "test-rule",
        category: "sast",
        severity: "high",
        title: "Test finding",
        description: "Something risky",
      });

      const down = await startTestServer(createApiApp(ctx.deps));
      try {
        const searchRes = await fetch(`${down.baseUrl}/api/v1/servers?q=Search&mode=semantic`, {
          headers: { authorization: "Bearer tok-adm" },
        });
        expect(searchRes.status).toBe(200);
        const searchBody = (await searchRes.json()) as { searchModeUsed: string; items: unknown[] };
        expect(searchBody.searchModeUsed).toBe("keyword");
        expect(searchBody.items.length).toBe(1);

        const explainRes = await fetch(
          `${down.baseUrl}/api/v1/findings/${String(finding._id)}/explain`,
          {
            method: "POST",
            headers: { authorization: "Bearer tok-adm" },
          },
        );
        expect(explainRes.status).toBe(503);

        const chatRes = await fetch(`${down.baseUrl}/api/v1/assistant/chat`, {
          method: "POST",
          headers: { authorization: "Bearer tok-adm", "content-type": "application/json" },
          body: JSON.stringify({ question: "What are the top risks?" }),
        });
        expect(chatRes.status).toBe(503);
      } finally {
        await down.close();
      }
    });
  },
);
