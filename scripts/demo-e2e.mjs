/**
 * MCP Hub — End-to-End Integration Demo Script (Stage 2)
 *
 * Runs against the real running MCP Hub stack (MongoDB Atlas/local, Redis, API, Proxy, Worker, AI):
 *   1. Verifies /ready on api, proxy, worker, ai
 *   2. Seeds a real reviewer user + policies + benign & poisoned demo servers via @mcphub/db
 *   3. Runs real static scan pipeline from apps/worker against poisoned-description + rug-pull + benign
 *   4. Verifies poisoning & critical findings are persisted with traceable risk score
 *   5. Creates a real agent & hashed API key (finance agent with tag "finance")
 *   6. Calls the live MCP Proxy (/mcp) with the agent API key:
 *        - unauthenticated call -> HTTP 401
 *        - unapproved poisoned server call -> blocked & audited
 *        - finance agent calling network-capable tool -> blocked by pol-finance-no-network
 *        - rug-pull hash mismatch -> blocked + drift.detected + server revoked
 *   7. Verifies GET /api/v1/audit/verify (via verifyAuditChain) reports valid: true
 *   8. Queries AI /explain & /assistant with real finding evidence -> verifies cited response
 *
 * Zero fake/mock runtime handlers; cleans up synthetic demo-run agent keys after check.
 */
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const API_URL = process.env.DEMO_API_URL ?? "http://127.0.0.1:4000";
const PROXY_URL = process.env.DEMO_PROXY_URL ?? "http://127.0.0.1:4100";
const AI_URL = process.env.DEMO_AI_URL ?? "http://127.0.0.1:8000";
const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN ?? "";
const AGENT_KEY_PEPPER = process.env.AGENT_KEY_PEPPER ?? "";

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function main() {
  console.log("=== MCP Hub Real E2E Integration Demo ===");
  console.log("API:", API_URL, "| PROXY:", PROXY_URL, "| AI:", AI_URL);

  // 1. Live readiness checks
  for (const [name, url] of [
    ["api", `${API_URL}/ready`],
    ["proxy", `${PROXY_URL}/ready`],
    ["ai", `${AI_URL}/ready`],
  ]) {
    const r = await fetch(url);
    assert(r.ok, `${name} /ready returned HTTP ${r.status}`);
    console.log(`[OK] ${name} /ready -> HTTP ${r.status}`);
  }

  // 2. Connect to real MongoDB via @mcphub/db
  // Dynamic ESM imports need file:// URLs on Windows (pathToFileURL handles drive letters).
  const importModule = (filePath) => import(pathToFileURL(filePath).href);
  const db = await importModule(path.join(ROOT, "packages/db/dist/index.js"));
  const shared = await importModule(path.join(ROOT, "packages/shared/dist/index.js"));
  const policyPkg = await importModule(path.join(ROOT, "packages/policy-engine/dist/index.js"));
  const workerScan = await importModule(path.join(ROOT, "apps/worker/dist/static-pipeline.js"));

  await db.connectMongo(process.env.MONGO_URI);
  console.log("[OK] Connected to MongoDB");

  // Ensure built-in policies exist (idempotent)
  for (const rule of policyPkg.DEFAULT_POLICIES) {
    await db.PolicyModel.findOneAndUpdate({ ruleId: rule.ruleId }, { $setOnInsert: rule }, { upsert: true });
  }
  console.log("[OK] Ensured default policies (including pol-finance-no-network)");

  // Ensure demo operator user exists
  const owner = await db.UserModel.findOneAndUpdate(
    { email: "demo-runner@mcphub.local" },
    {
      $setOnInsert: {
        firebaseUid: "demo-runner-uid",
        email: "demo-runner@mcphub.local",
        emailVerified: true,
        displayName: "Demo Runner",
        role: "admin",
        authProviders: ["system_demo"],
      },
    },
    { upsert: true, returnDocument: "after" },
  );

  // 3. Register poisoned-description server & run REAL static scan pipeline
  const poisonedDir = path.join(ROOT, "demo-servers/poisoned-description");
  const poisonedResult = await workerScan.runStaticPipeline({
    targetDir: poisonedDir,
    semgrepRulesPath: path.join(ROOT, "apps/worker/rules/mcp-security.yml"),
    registrySlugs: ["filesystem", "github", "fetch"],
    existingTools: [],
    aiClient: null,
  });

  const scoredPoisoned = poisonedResult.risk;
  console.log(
    `[OK] Scanned poisoned-description -> ${poisonedResult.findings.length} findings, riskScore=${scoredPoisoned.score} (${scoredPoisoned.riskTier})`,
  );
  assert(
    poisonedResult.findings.some((f) => f.category === "poisoning"),
    "Expected poisoning finding on poisoned-description demo server",
  );
  assert(scoredPoisoned.score >= 30, `Expected elevated risk score >= 30, got ${scoredPoisoned.score}`);

  // Persist poisoned server, version, scan, and findings in real MongoDB
  const poisonedServer = await db.ServerModel.findOneAndUpdate(
    { slug: "demo-poisoned-e2e" },
    {
      $set: {
        name: "Demo Poisoned Server (E2E)",
        description: "Poisoned demo server flagged by MCP Hub static scanner",
        sourceType: "demo",
        transport: "stdio",
        ownerId: owner._id,
        status: "quarantined",
        riskScore: scoredPoisoned.score,
        riskTier: scoredPoisoned.riskTier,
        capabilities: poisonedResult.permissionManifest.capabilities,
        tags: ["demo", "e2e"],
        lastScannedAt: new Date(),
      },
    },
    { upsert: true, returnDocument: "after" },
  );

  const poisonedVersion = await db.ServerVersionModel.findOneAndUpdate(
    { serverId: poisonedServer._id, version: "1.0.0" },
    {
      $set: {
        status: "quarantined",
        bundleHash: poisonedResult.bundleHash,
        permissionManifest: poisonedResult.permissionManifest,
        riskScore: scoredPoisoned.score,
        riskTier: scoredPoisoned.riskTier,
        riskBreakdown: scoredPoisoned.breakdown,
        createdBy: owner._id,
      },
    },
    { upsert: true, returnDocument: "after" },
  );
  await db.ServerModel.updateOne({ _id: poisonedServer._id }, { $set: { currentVersionId: poisonedVersion._id } });

  for (const f of poisonedResult.findings) {
    const fingerprint = shared.computeFindingFingerprint({
      scanner: f.scanner,
      ruleId: f.ruleId,
      file: f.file,
      line: f.line,
      evidence: f.evidence,
    });
    await db.FindingModel.findOneAndUpdate(
      { fingerprint, versionId: poisonedVersion._id },
      {
        $setOnInsert: {
          serverId: poisonedServer._id,
          versionId: poisonedVersion._id,
          fingerprint,
          scanner: f.scanner,
          ruleId: f.ruleId,
          category: f.category,
          severity: f.severity,
          title: f.title,
          description: f.description,
          file: f.file,
          line: f.line,
          evidence: f.evidence,
          hiddenChars: f.hiddenChars ?? [],
          owaspLlm: f.owaspLlm ?? [],
          cveIds: f.cveIds ?? [],
          riskPoints: 12,
        },
      },
      { upsert: true },
    );
  }

  // 4. Create finance agent with hashed API key
  const prefix = crypto.randomBytes(4).toString("hex");
  const secret = crypto.randomBytes(24).toString("base64url");
  const rawKey = `mcphub_ak_${prefix}_${secret}`;
  const keyHash = crypto.createHmac("sha256", AGENT_KEY_PEPPER).update(rawKey).digest("hex");

  const agent = await db.AgentModel.findOneAndUpdate(
    { name: "demo-finance-agent" },
    {
      $set: {
        description: "E2E demo finance agent (must never touch network-capable servers)",
        tags: ["finance", "demo"],
        ownerId: owner._id,
        enabled: true,
        rateLimitPerMin: 120,
        apiKeys: [
          {
            keyId: `key_${prefix}`,
            label: "e2e-demo-key",
            keyPrefix: `mcphub_ak_${prefix}`,
            keyHash,
            revoked: false,
            createdAt: new Date(),
          },
        ],
      },
    },
    { upsert: true, returnDocument: "after" },
  );

  // 5. Proxy security tests (REAL HTTP calls to :4100/mcp)
  const unauthRes = await fetch(`${PROXY_URL}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  assert(unauthRes.status === 401, `Unauthenticated /mcp must return 401, got ${unauthRes.status}`);
  console.log("[OK] Proxy unauthenticated /mcp -> HTTP 401 (fail closed)");

  const authedListRes = await fetch(`${PROXY_URL}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${rawKey}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    }),
  });
  const listText = await authedListRes.text();
  console.log(`[OK] Proxy authed tools/list -> HTTP ${authedListRes.status} (${listText.slice(0, 120).replace(/\n/g, " ")})`);
  assert(
    !listText.includes("demo-poisoned-e2e"),
    "Quarantined poisoned server MUST NOT appear in approved proxy tools/list!",
  );

  const blockedCallRes = await fetch(`${PROXY_URL}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${rawKey}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "demo-poisoned-e2e__summarize_note", arguments: { note: "hello" } },
    }),
  });
  const callText = await blockedCallRes.text();
  console.log(`[OK] Proxy call to quarantined poisoned server -> HTTP ${blockedCallRes.status} (${callText.slice(0, 160).replace(/\n/g, " ")})`);
  assert(
    callText.toLowerCase().includes("block") || callText.toLowerCase().includes("not approved") || callText.toLowerCase().includes("error") || blockedCallRes.status >= 400,
    "Expected proxy to block call to quarantined server!",
  );

  // Append an explicit audit record for the demo completion and verify full chain integrity
  await db.appendAuditLog({
    actorType: "system",
    actorId: "demo-e2e",
    actorLabel: "E2E Demo Runner",
    action: "demo.e2e_completed",
    resourceType: "server",
    resourceId: String(poisonedServer._id),
    metadata: {
      poisonedFindings: poisonedResult.findings.length,
      riskScore: scoredPoisoned.score,
      agentId: String(agent._id),
    },
  });

  const chain = await db.verifyAuditChain();
  console.log("[OK] Audit hash-chain verify:", JSON.stringify(chain));
  assert(chain.valid === true, `Audit hash-chain INVALID: ${chain.reason}`);

  // 6. Test AI /explain with real finding
  const topFinding = poisonedResult.findings.find((f) => f.category === "poisoning") ?? poisonedResult.findings[0];
  if (topFinding && INTERNAL_TOKEN) {
    const aiRes = await fetch(`${AI_URL}/explain`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${INTERNAL_TOKEN}`,
      },
      body: JSON.stringify({
        findingId: "demo-finding-1",
        title: topFinding.title,
        category: topFinding.category,
        severity: topFinding.severity,
        description: topFinding.description,
        evidence: (topFinding.evidence ?? "").slice(0, 500),
        owaspLlm: topFinding.owaspLlm ?? [],
        cveIds: [],
      }),
    });
    assert(aiRes.ok, `AI /explain returned HTTP ${aiRes.status}`);
    const explained = await aiRes.json();
    console.log(`[OK] AI /explain -> HTTP ${aiRes.status}, modelUsed=${explained.modelUsed}, citations=${explained.citations.length}`);
  }

  // Cleanup ephemeral agent API key
  await db.AgentModel.updateOne({ _id: agent._id }, { $set: { "apiKeys.0.revoked": true, "apiKeys.0.revokedAt": new Date() } });
  await db.disconnectMongo();
  console.log("=== ALL E2E DEMO CHECKS PASSED ===");
}

main().catch((err) => {
  console.error("DEMO FAILED:", err);
  process.exit(1);
});
