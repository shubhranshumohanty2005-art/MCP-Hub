import type { ApiConfig } from "../config/env.js";
import type { Logger } from "../config/logger.js";
import { ApiError } from "../middleware/errorHandler.js";

export interface SemanticSearchResult {
  model: string;
  results: Array<{
    id: string;
    score: number;
    payload: Record<string, unknown>;
  }>;
}

export interface ExplainFindingInput {
  findingId: string;
  title: string;
  category: string;
  severity: string;
  description: string;
  evidence?: string;
  owaspLlm?: string[];
  cveIds?: string[];
}

export interface ExplainFindingResult {
  findingId: string;
  explanation: string;
  remediation: string;
  citations: string[];
  modelUsed: string;
}

export interface AssistantChatInput {
  question: string;
  serverId?: string;
  serverContext?: {
    name?: string;
    status?: string;
    riskScore?: number;
    riskTier?: string;
    capabilities?: string[];
  };
  findings?: Array<{
    id: string;
    title: string;
    severity: string;
    category: string;
    description?: string;
    owaspLlm?: string[];
    cveIds?: string[];
  }>;
}

export interface AssistantChatResult {
  answer: string;
  citations: Array<{
    id: string;
    type: "finding" | "cve" | "server" | "doc";
    label: string;
    url?: string | null;
  }>;
  evidenceComplete: boolean;
  missingEvidenceNote?: string | null;
  modelUsed: string;
}

export interface AiServiceClient {
  search(query: string, limit: number): Promise<SemanticSearchResult>;
  explainFinding(input: ExplainFindingInput): Promise<ExplainFindingResult>;
  chat(input: AssistantChatInput): Promise<AssistantChatResult>;
}

export function createAiServiceClient(
  config: ApiConfig,
  logger: Logger,
  fetchImpl: typeof fetch = fetch,
): AiServiceClient {
  const postJson = async <T>(path: string, body: unknown, timeoutMs = 20_000): Promise<T> => {
    if (!config.internalServiceToken) {
      throw new ApiError(
        503,
        "AI_SERVICE_UNAVAILABLE",
        "AI service authentication token (INTERNAL_SERVICE_TOKEN) is not configured",
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(`${config.aiServiceUrl}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.internalServiceToken}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        logger.warn("ai_service_error_response", {
          path,
          status: response.status,
          bodyPreview: text.slice(0, 300),
        });
        throw new ApiError(
          503,
          "AI_SERVICE_UNAVAILABLE",
          `AI service request to ${path} failed with status ${response.status}`,
        );
      }

      return (await response.json()) as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      logger.warn("ai_service_unreachable", { path, error: err });
      throw new ApiError(503, "AI_SERVICE_UNAVAILABLE", "AI service is currently unavailable");
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    search(query: string, limit: number) {
      return postJson<SemanticSearchResult>("/search", {
        collection: "mcp_servers",
        query,
        limit,
      });
    },
    explainFinding(input: ExplainFindingInput) {
      return postJson<ExplainFindingResult>("/explain", input);
    },
    chat(input: AssistantChatInput) {
      return postJson<AssistantChatResult>("/assistant", input);
    },
  };
}
