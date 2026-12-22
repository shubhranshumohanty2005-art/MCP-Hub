import { computeRiskScore, type RiskScoreResult } from "@mcphub/risk-engine";
import { hashToolBundle, hashToolDefinition, type Capability } from "@mcphub/shared";
import type { WorkerAiClient } from "./ai-client.js";
import { dedupeFindings, normalizeFinding, type StoredFindingDraft } from "./normalize.js";
import { scanCapabilities } from "./scanners/capabilities.js";
import { runGitleaksScanner } from "./scanners/gitleaks.js";
import { loadServerArtifactFromDir } from "./scanners/manifest-loader.js";
import { runOsvScanner } from "./scanners/osv.js";
import { scanPoisoning } from "./scanners/poisoning.js";
import { runSemgrepScanner } from "./scanners/semgrep.js";
import { scanShadowing, type ExistingToolRef } from "./scanners/shadowing.js";
import { runTrivyScanner } from "./scanners/trivy.js";
import { scanTyposquat } from "./scanners/typosquat.js";
import type {
  LoadedServerArtifact,
  PermissionManifest,
  ScannerExecutionResult,
} from "./scanners/types.js";

export interface HashedToolResult {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  toolHash: string;
  capabilities: Capability[];
  capabilityConfidence?: number;
  poisonScore?: number;
  poisonLabel?: "benign" | "suspicious" | "malicious";
  hasHiddenChars: boolean;
  hiddenCharCount: number;
}

export interface StaticPipelineResult {
  artifact: LoadedServerArtifact;
  scannerResults: Array<{
    scanner: string;
    status: "ok" | "skipped" | "error";
    durationMs: number;
    findingCount: number;
    version?: string;
    error?: string;
  }>;
  findings: StoredFindingDraft[];
  tools: HashedToolResult[];
  bundleHash: string;
  permissionManifest: PermissionManifest;
  risk: RiskScoreResult;
  embeddingIndexed: boolean;
}

export interface RunStaticPipelineOptions {
  targetDir: string;
  semgrepRulesPath: string;
  scannerTimeoutMs?: number;
  registrySlugs?: readonly string[];
  existingTools?: readonly ExistingToolRef[];
  aiClient?: WorkerAiClient | null;
  serverIdForEmbedding?: string;
  onProgress?: (stage: string, progress: number, message?: string) => Promise<void> | void;
  /** Allow skipping external CLI binaries in fast pure unit tests when explicitly requested. */
  runExternalClis?: boolean;
}

export async function runStaticPipeline(
  options: RunStaticPipelineOptions,
): Promise<StaticPipelineResult> {
  const artifact = loadServerArtifactFromDir(options.targetDir);
  const allFindings: StoredFindingDraft[] = [];
  const scannerResults: StaticPipelineResult["scannerResults"] = [];

  const recordScanner = (res: ScannerExecutionResult) => {
    scannerResults.push({
      scanner: res.scanner,
      status: res.status,
      durationMs: res.durationMs,
      findingCount: res.findingCount,
      ...(res.version ? { version: res.version } : {}),
      ...(res.error ? { error: res.error } : {}),
    });
    allFindings.push(...res.findings);
  };

  if (options.runExternalClis !== false) {
    await options.onProgress?.("semgrep", 10, "Running Semgrep with custom MCP rules");
    recordScanner(
      await runSemgrepScanner({
        targetDir: artifact.rootDir,
        rulesPath: options.semgrepRulesPath,
        timeoutMs: options.scannerTimeoutMs,
      }),
    );

    await options.onProgress?.("trivy", 25, "Running Trivy vulnerability scanner");
    recordScanner(
      await runTrivyScanner({
        target: artifact.rootDir,
        mode: "fs",
        timeoutMs: options.scannerTimeoutMs,
      }),
    );

    await options.onProgress?.("gitleaks", 38, "Running Gitleaks secret scanner");
    recordScanner(
      await runGitleaksScanner({
        targetDir: artifact.rootDir,
        timeoutMs: options.scannerTimeoutMs,
      }),
    );

    await options.onProgress?.("osv", 50, "Running OSV-Scanner dependency audit");
    recordScanner(
      await runOsvScanner({
        targetDir: artifact.rootDir,
        timeoutMs: options.scannerTimeoutMs,
      }),
    );
  }

  await options.onProgress?.("capabilities", 62, "Extracting capabilities and permission manifest");
  const capOut = scanCapabilities(artifact);
  recordScanner(capOut.result);

  await options.onProgress?.(
    "poisoning",
    72,
    "Checking tool descriptions for poisoning & hidden Unicode",
  );
  const poisonOut = scanPoisoning(artifact);
  recordScanner(poisonOut.result);

  await options.onProgress?.("typosquat", 80, "Checking slug similarity for typosquatting");
  recordScanner(scanTyposquat(artifact, options.registrySlugs ?? []));

  await options.onProgress?.("shadowing", 85, "Checking tool names & descriptions for shadowing");
  recordScanner(scanShadowing(artifact, options.existingTools ?? []));

  // Optional AI enrichment (degrades cleanly with severity "info" warning finding).
  const poisonByTool = new Map<
    string,
    { score: number; label: "benign" | "suspicious" | "malicious" }
  >();
  const capsByTool = new Map<string, { capabilities: Capability[]; confidence: number }>();
  let embeddingIndexed = false;

  if (options.aiClient) {
    await options.onProgress?.(
      "classifier",
      90,
      "Calling AI classifier, capability tagger & embedder",
    );
    const aiStart = Date.now();
    let aiFindings = 0;
    let aiDegraded = false;
    let firstWarningMsg: string | undefined;

    const classifyRes = await options.aiClient.classifyDescriptions(
      artifact.tools.map((t) => ({ id: t.name, name: t.name, description: t.description })),
    );
    if (classifyRes.degraded && classifyRes.warningFinding) {
      aiDegraded = true;
      firstWarningMsg = classifyRes.warningFinding.description;
      allFindings.push(classifyRes.warningFinding);
      aiFindings += 1;
    } else if (classifyRes.data) {
      for (const item of classifyRes.data.results) {
        poisonByTool.set(item.id, { score: item.score, label: item.label });
        if (item.label === "malicious" || item.label === "suspicious") {
          allFindings.push(
            normalizeFinding({
              scanner: "classifier",
              ruleId: `ai-poison-${item.label}`,
              category: "poisoning",
              severity: item.label === "malicious" ? "high" : "medium",
              title: `AI classifier flagged tool "${item.id}" as ${item.label}`,
              description: `Classifier score=${item.score.toFixed(2)} using ${classifyRes.data.modelUsed}. Signals: ${item.signals.join(", ") || "none"}.`,
              toolName: item.id,
              evidence: `score=${item.score.toFixed(2)} label=${item.label}`,
              owaspLlm: ["LLM01:2025", "LLM04:2025"],
            }),
          );
          aiFindings += 1;
        }
      }
    }

    const capTagRes = await options.aiClient.tagCapabilities(
      artifact.tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      })),
    );
    if (capTagRes.degraded) {
      aiDegraded = true;
      firstWarningMsg = firstWarningMsg ?? capTagRes.warningFinding?.description;
    } else if (capTagRes.data) {
      for (const item of capTagRes.data.results) {
        capsByTool.set(item.name, { capabilities: item.capabilities, confidence: item.confidence });
      }
    }

    const embedId = options.serverIdForEmbedding ?? artifact.slug;
    const embedRes = await options.aiClient.embed(
      [
        {
          id: embedId,
          text: `${artifact.name}\n${artifact.description}\n${artifact.tools.map((t) => `${t.name}: ${t.description}`).join("\n")}`,
          payload: { slug: artifact.slug, name: artifact.name, version: artifact.version },
        },
      ],
      { upsert: true },
    );
    if (embedRes.degraded) {
      aiDegraded = true;
      firstWarningMsg = firstWarningMsg ?? embedRes.warningFinding?.description;
    } else if (embedRes.data && embedRes.data.upsertedCount > 0) {
      embeddingIndexed = true;
    }

    scannerResults.push({
      scanner: "classifier",
      status: aiDegraded ? "skipped" : "ok",
      durationMs: Date.now() - aiStart,
      findingCount: aiFindings,
      ...(aiDegraded && firstWarningMsg ? { error: firstWarningMsg } : {}),
    });
  }

  const tools: HashedToolResult[] = artifact.tools.map((tool) => {
    const toolHash = hashToolDefinition({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema,
    });
    const hiddenCharCount = poisonOut.toolHiddenCounts.get(tool.name) ?? 0;
    const aiCaps = capsByTool.get(tool.name);
    const aiPoison = poisonByTool.get(tool.name);
    return {
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
      toolHash,
      capabilities: aiCaps ? aiCaps.capabilities : capOut.permissionManifest.capabilities,
      ...(aiCaps ? { capabilityConfidence: aiCaps.confidence } : {}),
      ...(aiPoison ? { poisonScore: aiPoison.score, poisonLabel: aiPoison.label } : {}),
      hasHiddenChars: hiddenCharCount > 0,
      hiddenCharCount,
    };
  });

  const bundleHash = hashToolBundle(tools.map((t) => ({ name: t.name, toolHash: t.toolHash })));
  const dedupedFindings = dedupeFindings(allFindings);

  await options.onProgress?.("scoring", 95, "Computing explainable risk score");
  const risk = computeRiskScore(
    dedupedFindings.map((f) => ({
      id: f.fingerprint,
      title: f.title,
      category: f.category,
      severity: f.severity,
      owaspLlm: f.owaspLlm,
    })),
  );

  return {
    artifact,
    scannerResults,
    findings: dedupedFindings,
    tools,
    bundleHash,
    permissionManifest: capOut.permissionManifest,
    risk,
    embeddingIndexed,
  };
}
