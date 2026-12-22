import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectMongo,
  disconnectMongo,
  ServerModel,
  ServerVersionModel,
  UserModel,
  PolicyModel,
  ApprovalModel,
  AlertModel,
  AgentModel,
} from "@mcphub/db";
import { clearTestDatabase, suiteMongoUri } from "./dbHelper.js";
import { createApiApp } from "../src/app.js";
import { seedDefaultPolicies } from "../src/services/policySeed.js";
import { createTestDeps, startTestServer } from "./helpers.js";

const mongoUri = process.env.TEST_MONGO_URI;
const describeMongo = mongoUri ? describe : describe.skip;

describeMongo("RBAC enforcement across all endpoints", () => {
  let baseUrl = "";
  let close: () => Promise<void>;
  let serverId = "";
  let versionId = "";
  let policyId = "";
  let approvalId = "";
  let alertId = "";
  let targetUserId = "";
  let agentId = "";

  const authHeader = (token: string) => ({
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  });

  beforeAll(async () => {
    await connectMongo(suiteMongoUri(mongoUri!, "rbac"));
  });

  afterAll(async () => {
    await disconnectMongo();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    const ctx = createTestDeps();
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

    const dev = await UserModel.create({
      firebaseUid: "uid-dev",
      email: "dev@mcphub.test",
      emailVerified: true,
      role: "developer",
    });
    await UserModel.create({
      firebaseUid: "uid-rev",
      email: "rev@mcphub.test",
      emailVerified: true,
      role: "reviewer",
    });
    const adm = await UserModel.create({
      firebaseUid: "uid-adm",
      email: "admin@mcphub.test",
      emailVerified: true,
      role: "admin",
    });
    targetUserId = String(dev._id);

    await seedDefaultPolicies();
    const customPolicy = await PolicyModel.create({
      ruleId: "pol-custom-test",
      name: "Custom Test Policy",
      description: "Non-system rule",
      enabled: true,
      priority: 200,
      effect: "block",
      conditions: { toolNamePattern: "^danger_" },
      isSystem: false,
    });
    policyId = String(customPolicy._id);

    const server = await ServerModel.create({
      slug: "demo-server",
      name: "Demo Server",
      description: "Safe test server",
      sourceType: "manifest",
      transport: "stdio",
      ownerId: dev._id,
      status: "pending_review",
      riskScore: 5,
      riskTier: "safe",
      capabilities: ["read"],
    });
    serverId = String(server._id);

    const version = await ServerVersionModel.create({
      serverId: server._id,
      version: "1.0.0",
      createdBy: dev._id,
      status: "pending_review",
    });
    versionId = String(version._id);
    server.currentVersionId = version._id;
    await server.save();

    const agent = await AgentModel.create({
      name: "finance-bot",
      tags: ["finance"],
      ownerId: adm._id,
      apiKeys: [],
    });
    agentId = String(agent._id);

    const approval = await ApprovalModel.create({
      traceId: "trace-rbac-1",
      agentId: agent._id,
      serverId: server._id,
      versionId: version._id,
      toolName: "delete_row",
      toolHash: "sha256:abc",
      ruleId: "pol-destructive-approval",
      reason: "Destructive tool",
      riskTier: "high",
      capabilities: ["destructive"],
      status: "pending",
      requestedAt: new Date(),
      expiresAt: new Date(Date.now() + 120_000),
    });
    approvalId = String(approval._id);

    const alert = await AlertModel.create({
      type: "drift",
      severity: "high",
      title: "Hash mismatch",
      message: "Tool changed",
      status: "open",
    });
    alertId = String(alert._id);

    const started = await startTestServer(createApiApp(ctx.deps));
    baseUrl = started.baseUrl;
    close = started.close;
  });

  afterEach(async () => {
    if (close) await close();
  });

  it("rejects unauthenticated requests with 401", async () => {
    for (const path of [
      "/api/v1/auth/me",
      "/api/v1/servers",
      "/api/v1/users",
      "/api/v1/audit/verify",
      "/api/v1/agents",
    ]) {
      const res = await fetch(`${baseUrl}${path}`);
      expect(res.status).toBe(401);
    }
  });

  it("enforces developer role restrictions (403 on reviewer/admin routes)", async () => {
    const devRead = await fetch(`${baseUrl}/api/v1/servers`, { headers: authHeader("tok-dev") });
    expect(devRead.status).toBe(200);

    const deniedCalls: Array<[string, string, unknown?]> = [
      ["GET", "/api/v1/users"],
      ["PATCH", `/api/v1/users/${targetUserId}/role`, { role: "admin" }],
      ["PATCH", `/api/v1/servers/${serverId}`, { description: "x" }],
      ["DELETE", `/api/v1/servers/${serverId}`],
      [
        "POST",
        `/api/v1/servers/${serverId}/review`,
        { versionId, action: "approve", reason: "ok ok" },
      ],
      [
        "POST",
        "/api/v1/policies",
        { name: "x y", description: "d", priority: 50, effect: "block", conditions: {} },
      ],
      [
        "PATCH",
        `/api/v1/policies/${policyId}`,
        { name: "x y", description: "d", priority: 50, effect: "block", conditions: {} },
      ],
      ["DELETE", `/api/v1/policies/${policyId}`],
      ["POST", `/api/v1/approvals/${approvalId}/resolve`, { decision: "approved" }],
      ["PATCH", `/api/v1/alerts/${alertId}`, { status: "acknowledged" }],
      ["GET", "/api/v1/audit/verify"],
      ["GET", "/api/v1/audit/export?format=csv"],
      ["POST", "/api/v1/agents", { name: "new-agent" }],
      ["POST", `/api/v1/agents/${agentId}/keys`, { label: "k1" }],
    ];

    for (const [method, path, body] of deniedCalls) {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: authHeader("tok-dev"),
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      expect(res.status, `${method} ${path} should be 403 for developer`).toBe(403);
    }
  });

  it("enforces reviewer role (allows review/policies/approvals/alerts/audit, denies admin-only)", async () => {
    expect(
      (await fetch(`${baseUrl}/api/v1/audit/verify`, { headers: authHeader("tok-rev") })).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/audit/export?format=json`, {
          headers: authHeader("tok-rev"),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/servers/${serverId}/review`, {
          method: "POST",
          headers: authHeader("tok-rev"),
          body: JSON.stringify({ versionId, action: "approve", reason: "Looks safe" }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/alerts/${alertId}`, {
          method: "PATCH",
          headers: authHeader("tok-rev"),
          body: JSON.stringify({ status: "acknowledged" }),
        })
      ).status,
    ).toBe(200);

    // Admin-only routes must still be 403 for reviewer
    const adminOnly: Array<[string, string, unknown?]> = [
      ["GET", "/api/v1/users"],
      ["PATCH", `/api/v1/users/${targetUserId}/role`, { role: "reviewer" }],
      ["DELETE", `/api/v1/servers/${serverId}`],
      ["DELETE", `/api/v1/policies/${policyId}`],
      ["POST", "/api/v1/agents", { name: "rev-agent" }],
      ["POST", `/api/v1/agents/${agentId}/keys`, { label: "rev-key" }],
    ];
    for (const [method, path, body] of adminOnly) {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: authHeader("tok-rev"),
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      expect(res.status, `${method} ${path} should be 403 for reviewer`).toBe(403);
    }
  });

  it("allows admin on admin routes and protects system policies from deletion", async () => {
    expect(
      (await fetch(`${baseUrl}/api/v1/users`, { headers: authHeader("tok-adm") })).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/users/${targetUserId}/role`, {
          method: "PATCH",
          headers: authHeader("tok-adm"),
          body: JSON.stringify({ role: "reviewer" }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/policies/${policyId}`, {
          method: "DELETE",
          headers: authHeader("tok-adm"),
        })
      ).status,
    ).toBe(204);

    const sysPolicy = await PolicyModel.findOne({ ruleId: "pol-finance-no-network" }).lean();
    const delSys = await fetch(`${baseUrl}/api/v1/policies/${String(sysPolicy!._id)}`, {
      method: "DELETE",
      headers: authHeader("tok-adm"),
    });
    expect(delSys.status).toBe(403);

    expect(
      (
        await fetch(`${baseUrl}/api/v1/servers/${serverId}`, {
          method: "DELETE",
          headers: authHeader("tok-adm"),
        })
      ).status,
    ).toBe(204);
  });
});
