import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadServerArtifactFromDir } from "../src/scanners/manifest-loader.js";

// Regression test for CodeQL js/file-system-race (#50): files are now opened once
// and fstat/read through the same descriptor instead of stat-then-read.
describe("manifest loader file walking", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mcphub-manifest-"));

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("loads text files, skips oversize files, and ignores excluded dirs", () => {
    writeFileSync(
      path.join(root, "manifest.json"),
      JSON.stringify({ name: "demo", slug: "demo", version: "1.2.3", tools: [{ name: "ping" }] }),
    );
    writeFileSync(path.join(root, "server.ts"), "export const a = 1;\n");
    writeFileSync(path.join(root, "Dockerfile"), "FROM node:22-slim\n");
    writeFileSync(path.join(root, "huge.ts"), "x".repeat(300 * 1024));
    writeFileSync(path.join(root, "notes.png"), "not text");
    mkdirSync(path.join(root, "node_modules"));
    writeFileSync(path.join(root, "node_modules", "dep.ts"), "export const dep = 1;\n");

    const artifact = loadServerArtifactFromDir(root);
    const names = artifact.files.map((f) => f.relativePath).sort();

    expect(artifact.slug).toBe("demo");
    expect(artifact.version).toBe("1.2.3");
    expect(artifact.tools.map((t) => t.name)).toEqual(["ping"]);
    expect(names).toContain("server.ts");
    expect(names).toContain("Dockerfile");
    expect(names).not.toContain("huge.ts");
    expect(names).not.toContain("notes.png");
    expect(names.some((n) => n.startsWith("node_modules/"))).toBe(false);
  });
});
