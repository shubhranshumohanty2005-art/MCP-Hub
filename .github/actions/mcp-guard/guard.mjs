import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

function sortKeysDeep(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] !== undefined) out[k] = sortKeysDeep(value[k]);
    }
    return out;
  }
  return value;
}

function hashTool(tool) {
  const payload = {
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: sortKeysDeep(tool.inputSchema ?? {}),
  };
  if (tool.outputSchema) payload.outputSchema = sortKeysDeep(tool.outputSchema);
  return `sha256:${createHash("sha256").update(JSON.stringify(sortKeysDeep(payload)), "utf8").digest("hex")}`;
}

function hashBundle(tools) {
  const sorted = tools
    .map((t) => ({ name: t.name, toolHash: hashTool(t) }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return `sha256:${createHash("sha256").update(JSON.stringify(sorted), "utf8").digest("hex")}`;
}

function extractServersFromManifest(doc, filePath) {
  const servers = [];
  if (doc.mcpServers && typeof doc.mcpServers === "object") {
    for (const [slug, cfg] of Object.entries(doc.mcpServers)) {
      servers.push({
        slug,
        file: filePath,
        tools: Array.isArray(cfg?.tools) ? cfg.tools : [],
        bundleHash: cfg?.bundleHash ?? (Array.isArray(cfg?.tools) ? hashBundle(cfg.tools) : null),
      });
    }
  } else if (doc.slug || doc.name) {
    const tools = Array.isArray(doc.tools) ? doc.tools : [];
    servers.push({
      slug: String(doc.slug ?? doc.name).toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
      file: filePath,
      tools,
      bundleHash: doc.bundleHash ?? (tools.length > 0 ? hashBundle(tools) : null),
    });
  }
  return servers;
}

async function loadAllowlistFromApi(apiUrl, apiToken) {
  const headers = { Accept: "application/json" };
  if (apiToken) headers.Authorization = `Bearer ${apiToken}`;
  const url = `${apiUrl.replace(/\/+$/, "")}/servers?status=approved&limit=100`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    throw new Error(`MCP Hub API lookup failed with HTTP ${res.status}`);
  }
  const data = await res.json();
  const map = new Map();
  for (const srv of data.items ?? []) {
    map.set(srv.slug, { status: srv.status, approvedBundleHash: srv.approvedBundleHash ?? null });
  }
  return map;
}

function loadAllowlistFromFile(allowlistPath) {
  const resolved = path.resolve(allowlistPath);
  if (!existsSync(resolved)) {
    throw new Error(`Allowlist file not found: ${resolved}`);
  }
  const raw = JSON.parse(readFileSync(resolved, "utf8"));
  const map = new Map();
  for (const entry of raw.approvedServers ?? []) {
    map.set(entry.slug, {
      status: "approved",
      approvedBundleHash: entry.approvedBundleHash ?? null,
    });
  }
  return map;
}

async function main() {
  const manifestInput = (process.env.INPUT_MANIFEST_PATHS ?? "").trim();
  const allowlistPath = (process.env.INPUT_ALLOWLIST_PATH ?? "").trim();
  const apiUrl = (process.env.INPUT_API_URL ?? "").trim();
  const apiToken = (process.env.INPUT_API_TOKEN ?? "").trim();

  if (!manifestInput) {
    console.error("[mcp-guard] ERROR: manifest-paths input is required.");
    process.exit(1);
  }
  if (!allowlistPath && !apiUrl) {
    console.error("[mcp-guard] ERROR: Provide either allowlist-path or api-url.");
    process.exit(1);
  }

  let approved;
  try {
    approved = apiUrl ? await loadAllowlistFromApi(apiUrl, apiToken) : loadAllowlistFromFile(allowlistPath);
  } catch (err) {
    console.error("[mcp-guard] ERROR loading approved servers:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  const paths = manifestInput
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const violations = [];
  let checkedCount = 0;

  for (const p of paths) {
    const resolved = path.resolve(p);
    if (!existsSync(resolved)) {
      violations.push({ file: p, slug: "*", reason: `Manifest file does not exist: ${p}` });
      continue;
    }
    const doc = JSON.parse(readFileSync(resolved, "utf8"));
    const servers = extractServersFromManifest(doc, p);
    for (const srv of servers) {
      checkedCount += 1;
      const entry = approved.get(srv.slug);
      if (!entry || entry.status !== "approved") {
        violations.push({
          file: srv.file,
          slug: srv.slug,
          reason: `Server "${srv.slug}" is NOT approved in MCP Hub.`,
        });
        continue;
      }
      if (entry.approvedBundleHash && srv.bundleHash && entry.approvedBundleHash !== srv.bundleHash) {
        violations.push({
          file: srv.file,
          slug: srv.slug,
          reason: `Bundle hash drift for "${srv.slug}": expected ${entry.approvedBundleHash}, got ${srv.bundleHash}.`,
        });
      }
    }
  }

  if (violations.length > 0) {
    console.error(`[mcp-guard] FAIL: ${violations.length} violation(s) found across ${checkedCount} server(s):`);
    for (const v of violations) {
      console.error(`  - [${v.file}] ${v.slug}: ${v.reason}`);
    }
    process.exit(1);
  }

  console.log(`[mcp-guard] PASS: ${checkedCount} MCP server(s) verified as approved with no drift.`);
}

main();
