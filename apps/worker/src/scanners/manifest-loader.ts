import { closeSync, existsSync, fstatSync, openSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { LoadedServerArtifact, LoadedSourceFile, ScannedToolDefinition } from "./types.js";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "__pycache__",
  ".venv",
  "venv",
]);
const TEXT_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".mts",
  ".cts",
  ".tsx",
  ".jsx",
  ".py",
  ".json",
  ".yml",
  ".yaml",
  ".toml",
  ".md",
  ".txt",
  ".sh",
]);
const MAX_FILE_BYTES = 256 * 1024;
const MAX_FILES = 200;

function walkSourceFiles(rootDir: string): LoadedSourceFile[] {
  const files: LoadedSourceFile[] = [];

  const visit = (dir: string): void => {
    if (files.length >= MAX_FILES) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= MAX_FILES) return;
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          visit(fullPath);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!TEXT_EXTENSIONS.has(ext) && entry.name !== "Dockerfile") continue;
      // Open once and fstat/read through the same descriptor to avoid a TOCTOU race
      // between the size check and the read (a symlink swap could bypass the limit).
      let fd: number | undefined;
      try {
        fd = openSync(fullPath, "r");
        const stat = fstatSync(fd);
        if (stat.size > MAX_FILE_BYTES) continue;
        const content = readFileSync(fd, "utf8");
        const relativePath = path.relative(rootDir, fullPath).replaceAll("\\", "/");
        files.push({ relativePath, content });
      } catch {
        // Skip unreadable file safely.
      } finally {
        if (fd !== undefined) {
          closeSync(fd);
        }
      }
    }
  };

  visit(rootDir);
  return files;
}

/**
 * Loads an MCP server directory strictly as static text files and JSON metadata.
 * NEVER imports, requires, or executes any file from the scanned directory!
 */
export function loadServerArtifactFromDir(dirPath: string): LoadedServerArtifact {
  const rootDir = path.resolve(dirPath);
  const manifestPath = path.join(rootDir, "manifest.json");
  let manifest: Record<string, unknown> = {};
  if (existsSync(manifestPath)) {
    const raw = readFileSync(manifestPath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object") {
      manifest = parsed as Record<string, unknown>;
    }
  }

  const toolsRaw = Array.isArray(manifest["tools"]) ? manifest["tools"] : [];
  const tools: ScannedToolDefinition[] = toolsRaw
    .filter(
      (t): t is Record<string, unknown> =>
        Boolean(t) &&
        typeof t === "object" &&
        typeof (t as Record<string, unknown>)["name"] === "string",
    )
    .map((t) => ({
      name: String(t["name"]),
      description: typeof t["description"] === "string" ? t["description"] : "",
      inputSchema:
        t["inputSchema"] && typeof t["inputSchema"] === "object"
          ? (t["inputSchema"] as Record<string, unknown>)
          : {},
      ...(t["outputSchema"] && typeof t["outputSchema"] === "object"
        ? { outputSchema: t["outputSchema"] as Record<string, unknown> }
        : {}),
    }));

  const envKeys = Array.isArray(manifest["envKeys"])
    ? manifest["envKeys"].filter((k): k is string => typeof k === "string")
    : [];

  return {
    rootDir,
    slug: typeof manifest["slug"] === "string" ? manifest["slug"] : path.basename(rootDir),
    name: typeof manifest["name"] === "string" ? manifest["name"] : path.basename(rootDir),
    version: typeof manifest["version"] === "string" ? manifest["version"] : "0.0.0",
    description: typeof manifest["description"] === "string" ? manifest["description"] : "",
    envKeys,
    tools,
    files: walkSourceFiles(rootDir),
  };
}
