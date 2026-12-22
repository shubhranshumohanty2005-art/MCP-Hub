import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AgentModel, connectMongo, disconnectMongo, UserModel } from "@mcphub/db";
import { clearTestDatabase, suiteMongoUri } from "./dbHelper.js";
import { createApiApp } from "../src/app.js";
import { hashAgentApiKey } from "../src/modules/agents/routes.js";
import { attachWebSocketServer, type WsServerHandle } from "../src/ws/index.js";
import { createTestDeps, startTestServer } from "./helpers.js";

const mongoUri = process.env.TEST_MONGO_URI;
const describeMongo = mongoUri ? describe : describe.skip;

describeMongo("Agent API keys & WebSocket authentication", () => {
  let baseUrl = "";
  let wsUrl = "";
  let wsHandle: WsServerHandle;
  let close: () => Promise<void>;
  let pepper = "";

  beforeAll(async () => {
    await connectMongo(suiteMongoUri(mongoUri!, "api_keys_ws"));
  });

  afterAll(async () => {
    await disconnectMongo();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    const ctx = createTestDeps();
    pepper = ctx.deps.config.agentKeyPepper;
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
    wsHandle = attachWebSocketServer(started.server, ctx.deps);
    baseUrl = started.baseUrl;
    wsUrl = baseUrl.replace("http://", "ws://") + "/ws";
    close = async () => {
      await wsHandle.close();
      await started.close();
    };
  });

  afterEach(async () => {
    if (close) await close();
  });

  it("generates mcphub_ak_ API key shown once, stores ONLY HMAC-SHA256 hash, never exposes hash, and revokes cleanly", async () => {
    const createAgent = await fetch(`${baseUrl}/api/v1/agents`, {
      method: "POST",
      headers: {
        authorization: "Bearer tok-adm",
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "finance-agent", tags: ["finance"] }),
    });
    expect(createAgent.status).toBe(201);
    const agent = (await createAgent.json()) as { id: string };

    const createKey = await fetch(`${baseUrl}/api/v1/agents/${agent.id}/keys`, {
      method: "POST",
      headers: {
        authorization: "Bearer tok-adm",
        "content-type": "application/json",
      },
      body: JSON.stringify({ label: "prod-key", expiresInDays: 30 }),
    });
    expect(createKey.status).toBe(201);
    const keyRes = (await createKey.json()) as {
      keyId: string;
      keyPrefix: string;
      rawKey: string;
    };
    expect(keyRes.rawKey).toMatch(/^mcphub_ak_[0-9a-f]{8}_[A-Za-z0-9_-]+$/);
    expect(keyRes.rawKey.startsWith(keyRes.keyPrefix)).toBe(true);

    // Verify DB stores HMAC-SHA256 hash only, never rawKey
    const stored = await AgentModel.findById(agent.id).lean();
    expect(stored!.apiKeys[0]!.keyHash).toBe(hashAgentApiKey(pepper, keyRes.rawKey));
    expect(JSON.stringify(stored)).not.toContain(keyRes.rawKey);

    // GET /api/v1/agents must not leak keyHash or rawKey
    const listRes = await fetch(`${baseUrl}/api/v1/agents`, {
      headers: { authorization: "Bearer tok-adm" },
    });
    const listText = await listRes.text();
    expect(listText).not.toContain("keyHash");
    expect(listText).not.toContain(keyRes.rawKey);

    // Revoke immediately
    const revokeRes = await fetch(
      `${baseUrl}/api/v1/agents/${agent.id}/keys/${keyRes.keyId}/revoke`,
      {
        method: "POST",
        headers: { authorization: "Bearer tok-adm" },
      },
    );
    expect(revokeRes.status).toBe(200);
    const revokedAgent = (await revokeRes.json()) as { apiKeys: Array<{ revoked: boolean }> };
    expect(revokedAgent.apiKeys[0]!.revoked).toBe(true);
  });

  it("closes unauthenticated/invalid WebSocket connections with 4401", async () => {
    const code = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${wsUrl}?token=bad-token`);
      ws.on("close", (c) => resolve(c));
    });
    expect(code).toBe(4401);

    const frameCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(wsUrl);
      ws.on("open", () => ws.send(JSON.stringify({ type: "hello" })));
      ws.on("close", (c) => resolve(c));
    });
    expect(frameCode).toBe(4401);
  });

  it("authenticates WebSocket via first auth frame and relays broadcast events", async () => {
    const messages = await new Promise<string[]>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const received: string[] = [];
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "auth", token: "tok-adm" }));
      });
      ws.on("message", (data) => {
        const str = data.toString("utf8");
        received.push(str);
        if (received.length === 1) {
          wsHandle.broadcast(JSON.stringify({ type: "scan.progress", payload: { progress: 50 } }));
        } else {
          ws.close();
          resolve(received);
        }
      });
      ws.on("error", reject);
    });
    expect(JSON.parse(messages[0]!).type).toBe("auth.ok");
    expect(JSON.parse(messages[1]!).type).toBe("scan.progress");
  });
});
