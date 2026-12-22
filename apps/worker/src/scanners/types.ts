import type { Capability } from "@mcphub/shared";
import type { StoredFindingDraft } from "../normalize.js";

export interface ScannedToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

export interface LoadedSourceFile {
  relativePath: string;
  content: string;
}

export interface LoadedServerArtifact {
  rootDir: string;
  slug: string;
  name: string;
  version: string;
  description: string;
  envKeys: string[];
  tools: ScannedToolDefinition[];
  files: LoadedSourceFile[];
}

export interface ScannerExecutionResult {
  scanner: string;
  status: "ok" | "skipped" | "error";
  durationMs: number;
  findingCount: number;
  findings: StoredFindingDraft[];
  version?: string;
  error?: string;
}

export interface PermissionManifest {
  shellExec: boolean;
  fileAccess: string[];
  networkEgress: string[];
  secretAccess: string[];
  capabilities: Capability[];
}
