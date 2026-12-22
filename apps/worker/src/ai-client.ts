import type { Capability } from "@mcphub/shared";
import { normalizeFinding, type StoredFindingDraft } from "./normalize.js";

export interface ClassifyItemInput {
  id: string;
  name: string;
  description: string;
}

export interface ClassifyItemResult {
  id: string;
  score: number;
  label: "benign" | "suspicious" | "malicious";
  signals: string[];
}

export interface TagCapabilityToolInput {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

export interface TagCapabilityResult {
  name: string;
  capabilities: Capability[];
  confidence: number;
  reasons: string[];
}

export interface EmbedItemInput {
  id: string;
  text: string;
  payload?: Record<string, unknown>;
}

export interface AiClientResult<T> {
  degraded: boolean;
  data: T | null;
  warningFinding?: StoredFindingDraft;
}

export interface WorkerAiClientOptions {
  baseUrl: string;
  token: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function buildUnavailableWarning(endpoint: string, errorMessage: string): StoredFindingDraft {
  return normalizeFinding({
    scanner: "classifier",
    ruleId: "classifier_unavailable",
    category: "poisoning",
    severity: "info",
    title: "AI classifier unavailable (degraded mode)",
    description: `AI service call to ${endpoint} failed; static and deterministic rule scanners completed normally. Error: ${errorMessage.slice(0, 300)}`,
    owaspLlm: ["LLM01:2025"],
  });
}

export class WorkerAiClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: WorkerAiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async postJson<T>(endpoint: string, body: unknown): Promise<AiClientResult<T>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (this.token) {
        headers["Authorization"] = `Bearer ${this.token}`;
      }
      const res = await this.fetchImpl(`${this.baseUrl}${endpoint}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          degraded: true,
          data: null,
          warningFinding: buildUnavailableWarning(
            endpoint,
            `HTTP ${res.status} ${text.slice(0, 120)}`,
          ),
        };
      }
      const data = (await res.json()) as T;
      return { degraded: false, data };
    } catch (err) {
      return {
        degraded: true,
        data: null,
        warningFinding: buildUnavailableWarning(
          endpoint,
          err instanceof Error ? err.message : String(err),
        ),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async classifyDescriptions(
    items: ClassifyItemInput[],
  ): Promise<AiClientResult<{ modelUsed: string; results: ClassifyItemResult[] }>> {
    if (items.length === 0) {
      return { degraded: false, data: { modelUsed: "none", results: [] } };
    }
    return this.postJson("/classify-description", { items: items.slice(0, 64) });
  }

  public async tagCapabilities(
    tools: TagCapabilityToolInput[],
  ): Promise<AiClientResult<{ results: TagCapabilityResult[] }>> {
    if (tools.length === 0) {
      return { degraded: false, data: { results: [] } };
    }
    return this.postJson("/tag-capabilities", { tools: tools.slice(0, 64) });
  }

  public async embed(
    items: EmbedItemInput[],
    options?: { collection?: string; upsert?: boolean },
  ): Promise<
    AiClientResult<{
      model: string;
      dimension: number;
      upsertedCount: number;
      vectors: Array<{ id: string; embedding: number[] }>;
    }>
  > {
    if (items.length === 0) {
      return {
        degraded: false,
        data: { model: "none", dimension: 0, upsertedCount: 0, vectors: [] },
      };
    }
    return this.postJson("/embed", {
      collection: options?.collection ?? "mcp_servers",
      upsert: options?.upsert ?? false,
      items: items.slice(0, 128),
    });
  }
}
