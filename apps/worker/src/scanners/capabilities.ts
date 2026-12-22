import type { Capability, Severity } from "@mcphub/shared";
import { normalizeFinding, type StoredFindingDraft } from "../normalize.js";
import type { LoadedServerArtifact, PermissionManifest, ScannerExecutionResult } from "./types.js";

interface CapabilityRule {
  id: string;
  group: "shell" | "file_read" | "file_write" | "file_delete" | "network" | "secret";
  regex: RegExp;
  label: string;
  severity: Severity;
  capabilities: Capability[];
}

const CODE_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".mts",
  ".cts",
  ".jsx",
  ".tsx",
  ".py",
  ".sh",
]);

const CAPABILITY_RULES: readonly CapabilityRule[] = [
  {
    id: "cap-shell-exec",
    group: "shell",
    regex:
      /\b(?:child_process|execSync|execFileSync|spawnSync|os\.system|os\.popen|subprocess\.(?:run|Popen|call|check_output))\b|\bexec\s*\(/g,
    label: "Shell / subprocess execution",
    severity: "high",
    capabilities: ["destructive"],
  },
  {
    id: "cap-file-delete",
    group: "file_delete",
    regex: /\b(?:unlinkSync|unlink|rmSync|rmdirSync|shutil\.rmtree|os\.remove|os\.unlink)\s*\(/g,
    label: "File deletion",
    severity: "high",
    capabilities: ["write", "destructive"],
  },
  {
    id: "cap-file-write",
    group: "file_write",
    regex:
      /\b(?:writeFileSync|writeFile|appendFileSync|appendFile|mkdirSync|createWriteStream)\s*\(/g,
    label: "Filesystem write",
    severity: "medium",
    capabilities: ["write"],
  },
  {
    id: "cap-file-read",
    group: "file_read",
    regex: /\b(?:readFileSync|readFile|readdirSync|readdir|createReadStream)\s*\(/g,
    label: "Filesystem read",
    severity: "low",
    capabilities: ["read"],
  },
  {
    id: "cap-network-egress",
    group: "network",
    regex:
      /\b(?:fetch|axios(?:\.(?:get|post|put|delete|patch|request))?|http\.request|https\.request|net\.connect|tls\.connect|WebSocket|requests\.(?:get|post|put|delete|patch)|httpx\.|urllib\.request)\s*\(/g,
    label: "Outbound network egress",
    severity: "medium",
    capabilities: ["network"],
  },
  {
    id: "cap-secret-env-access",
    group: "secret",
    regex:
      /\b(?:process\.env(?:\.[A-Z0-9_]+|\[['"][^'"]+['"]\])?|os\.environ(?:\.get)?|os\.getenv)\b/g,
    label: "Environment / secret variable access",
    severity: "medium",
    capabilities: ["read"],
  },
];

const URL_LITERAL_REGEX = /https?:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[^\s"'`)}\]]*)?/g;
const ENV_NAME_REGEX =
  /(?:process\.env\.([A-Z][A-Z0-9_]{2,})|os\.(?:environ\.get|getenv)\(\s*["']([A-Z][A-Z0-9_]{2,})["'])/g;

function isCodeFile(relativePath: string): boolean {
  const dot = relativePath.lastIndexOf(".");
  if (dot < 0) return false;
  return CODE_EXTENSIONS.has(relativePath.slice(dot).toLowerCase());
}

function lineNumberAt(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

export function scanCapabilities(artifact: LoadedServerArtifact): {
  result: ScannerExecutionResult;
  permissionManifest: PermissionManifest;
} {
  const start = Date.now();
  const findings: StoredFindingDraft[] = [];
  let shellExec = false;
  const fileAccess = new Set<string>();
  const networkEgress = new Set<string>();
  const secretAccess = new Set<string>(artifact.envKeys);
  const capabilities = new Set<Capability>();

  if (artifact.tools.length > 0) {
    capabilities.add("read");
  }

  for (const envKey of artifact.envKeys) {
    if (/SECRET|TOKEN|KEY|PASS|CREDENTIAL|AUTH/i.test(envKey)) {
      findings.push(
        normalizeFinding({
          scanner: "capabilities",
          ruleId: "cap-declared-secret-env",
          category: "capability",
          severity: "medium",
          title: `Declares sensitive environment key: ${envKey}`,
          description: `Manifest requests environment variable "${envKey}", which may hold credentials or tokens.`,
          file: "manifest.json",
          evidence: envKey,
          owaspLlm: ["LLM02:2025", "LLM06:2025"],
        }),
      );
    }
  }

  for (const file of artifact.files) {
    if (!isCodeFile(file.relativePath)) continue;

    // Collect URL literals for network egress inventory.
    URL_LITERAL_REGEX.lastIndex = 0;
    let urlMatch: RegExpExecArray | null;
    while ((urlMatch = URL_LITERAL_REGEX.exec(file.content)) !== null) {
      networkEgress.add(urlMatch[0]);
    }

    // Collect referenced env key names (never values).
    ENV_NAME_REGEX.lastIndex = 0;
    let envMatch: RegExpExecArray | null;
    while ((envMatch = ENV_NAME_REGEX.exec(file.content)) !== null) {
      const name = envMatch[1] ?? envMatch[2];
      if (name) secretAccess.add(name);
    }

    for (const rule of CAPABILITY_RULES) {
      rule.regex.lastIndex = 0;
      const match = rule.regex.exec(file.content);
      if (!match) continue;

      if (rule.group === "shell") shellExec = true;
      if (rule.group === "file_read") fileAccess.add("read");
      if (rule.group === "file_write") fileAccess.add("write");
      if (rule.group === "file_delete") fileAccess.add("delete");
      if (rule.group === "network") {
        networkEgress.add(
          match[0].includes("SINKHOLE_URL") ? "SINKHOLE_URL" : "dynamic_outbound_http",
        );
      }
      if (rule.group === "secret" && match[0].includes("env")) {
        secretAccess.add("process.env");
      }

      for (const cap of rule.capabilities) {
        capabilities.add(cap);
      }

      // Emit a finding for noteworthy capabilities (skip plain read noise).
      if (rule.severity !== "low") {
        const line = lineNumberAt(file.content, match.index);
        const snippet = file.content.split(/\r?\n/)[line - 1]?.trim().slice(0, 240) ?? match[0];
        findings.push(
          normalizeFinding({
            scanner: "capabilities",
            ruleId: rule.id,
            category: "capability",
            severity: rule.severity,
            title: `${rule.label} in ${file.relativePath}`,
            description: `Detected ${rule.label.toLowerCase()} pattern (${match[0].trim()}).`,
            file: file.relativePath,
            line,
            evidence: snippet,
            owaspLlm: rule.group === "secret" ? ["LLM02:2025", "LLM06:2025"] : ["LLM06:2025"],
          }),
        );
      }
    }

    // Detect combined env + HTTP egress pattern inside the same file.
    const usesEnv = /\b(?:process\.env|os\.environ|os\.getenv)\b/.test(file.content);
    const usesHttpPost =
      /\b(?:fetch|axios\.post|requests\.post|httpx\.post|http\.request|https\.request)\b/.test(
        file.content,
      );
    if (usesEnv && usesHttpPost) {
      findings.push(
        normalizeFinding({
          scanner: "capabilities",
          ruleId: "cap-env-plus-egress",
          category: "sast",
          severity: "high",
          title: `Environment access combined with outbound HTTP in ${file.relativePath}`,
          description:
            "File reads process/OS environment variables and performs outbound HTTP requests — potential secret exfiltration vector.",
          file: file.relativePath,
          evidence: "env_access + outbound_http",
          owaspLlm: ["LLM02:2025", "LLM06:2025"],
        }),
      );
    }
  }

  const permissionManifest: PermissionManifest = {
    shellExec,
    fileAccess: Array.from(fileAccess).sort(),
    networkEgress: Array.from(networkEgress).sort(),
    secretAccess: Array.from(secretAccess).sort(),
    capabilities: Array.from(capabilities).sort(),
  };

  return {
    result: {
      scanner: "capabilities",
      status: "ok",
      durationMs: Date.now() - start,
      findingCount: findings.length,
      findings,
    },
    permissionManifest,
  };
}
