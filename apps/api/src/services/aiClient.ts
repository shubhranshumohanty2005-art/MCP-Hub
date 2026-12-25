import type {
  LlmPinRequest,
  LlmRegistryState,
  LlmRollbackRequest,
  LlmSettingsUpdateRequest,
  LlmTestRequest,
  LlmTestResponse,
} from "@mcphub/shared";
import type { ApiConfig } from "../config/env.js";
import type { Logger } from "../config/logger.js";
import { redactMetadata, redactValue } from "../config/logger.js";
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

export interface LlmTestInput extends LlmTestRequest {
  actorLabel?: string;
}

export interface LlmPinInput extends LlmPinRequest {
  actorLabel?: string;
}

export interface LlmRollbackInput extends LlmRollbackRequest {
  actorLabel?: string;
}

export interface LlmSettingsUpdateInput extends LlmSettingsUpdateRequest {
  actorLabel?: string;
}

export interface AiServiceClient {
  search(query: string, limit: number): Promise<SemanticSearchResult>;
  explainFinding(input: ExplainFindingInput): Promise<ExplainFindingResult>;
  chat(input: AssistantChatInput): Promise<AssistantChatResult>;
  getLlmRegistry(): Promise<LlmRegistryState>;
  testLlmModels(input: LlmTestInput): Promise<LlmTestResponse>;
  pinLlmModel(input: LlmPinInput): Promise<LlmRegistryState>;
  rollbackLlmModel(input: LlmRollbackInput): Promise<LlmRegistryState>;
  updateLlmSettings(input: LlmSettingsUpdateInput): Promise<LlmRegistryState>;
}

const PRESERVED_UPSTREAM_STATUSES = new Set([400, 409, 422, 503]);
const SAFE_ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{1,80}$/;
const PROVIDER_SECRET_PATTERNS: RegExp[] = [
  /gsk_[A-Za-z0-9_-]+/g,
  /nvapi-[A-Za-z0-9_-]+/g,
  /sk-[A-Za-z0-9_-]{12,}/g,
];

function sanitizeUpstreamText(raw: string, maxLen = 500): string {
  let text = String(redactValue(raw));
  for (const pattern of PROVIDER_SECRET_PATTERNS) {
    text = text.replace(pattern, "[REDACTED]");
  }
  const firstLine = text.split(/\r?\n/)[0] ?? text;
  const trimmed = firstLine.trim();
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen)}…` : trimmed;
}

function sanitizeDetails(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (/^(stack|traceback|trace|authorization|token|secret|api_?key|internal_?service_?token)$/i.test(key)) {
      continue;
    }
    if (typeof value === "string") {
      cleaned[key] = sanitizeUpstreamText(value, 300);
    } else {
      cleaned[key] = value;
    }
  }
  const redacted = redactMetadata(cleaned);
  return Object.keys(redacted).length > 0 ? redacted : undefined;
}

function parseUpstreamError(
  text: string,
  status: number,
  path: string,
): ApiError {
  if (PRESERVED_UPSTREAM_STATUSES.has(status) && text) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const errorObj =
        parsed.error && typeof parsed.error === "object" && !Array.isArray(parsed.error)
          ? (parsed.error as Record<string, unknown>)
          : parsed.detail && typeof parsed.detail === "object" && !Array.isArray(parsed.detail)
            ? (parsed.detail as Record<string, unknown>)
            : null;

      const rawCode = errorObj?.code ?? parsed.code;
      const rawMessage =
        errorObj?.message ??
        (typeof parsed.detail === "string" ? parsed.detail : undefined) ??
        parsed.message;
      const rawDetails = errorObj?.details ?? parsed.details;

      const code =
        typeof rawCode === "string" && SAFE_ERROR_CODE_RE.test(rawCode)
          ? rawCode
          : status === 503
            ? "AI_SERVICE_UNAVAILABLE"
            : status === 409
              ? "LLM_CONFLICT"
              : "AI_REQUEST_REJECTED";

      if (typeof rawMessage === "string" && rawMessage.trim().length > 0) {
        return new ApiError(
          status,
          code,
          sanitizeUpstreamText(rawMessage),
          sanitizeDetails(rawDetails),
        );
      }

      if (typeof rawCode === "string" && SAFE_ERROR_CODE_RE.test(rawCode)) {
        return new ApiError(
          status,
          code,
          `AI service request to ${path} failed with status ${status}`,
          sanitizeDetails(rawDetails),
        );
      }
    } catch {
      // Non-JSON upstream error body; fall through to generic safe error.
    }
  }

  return new ApiError(
    503,
    "AI_SERVICE_UNAVAILABLE",
    `AI service request to ${path} failed with status ${status}`,
  );
}

export function createAiServiceClient(
  config: ApiConfig,
  logger: Logger,
  fetchImpl: typeof fetch = fetch,
): AiServiceClient {
  const requestJson = async <T>(
    method: "GET" | "POST" | "PATCH",
    path: string,
    body?: unknown,
    timeoutMs = 20_000,
  ): Promise<T> => {
    if (!config.internalServiceToken) {
      throw new ApiError(
        503,
        "AI_SERVICE_UNAVAILABLE",
        "AI service authentication token (INTERNAL_SERVICE_TOKEN) is not configured",
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers: Record<string, string> = {
      authorization: `Bearer ${config.internalServiceToken}`,
    };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
    }

    try {
      const response = await fetchImpl(`${config.aiServiceUrl}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        logger.warn("ai_service_error_response", {
          method,
          path,
          status: response.status,
          bodyPreview: sanitizeUpstreamText(text, 300),
        });
        throw parseUpstreamError(text, response.status, path);
      }

      return (await response.json()) as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      logger.warn("ai_service_unreachable", { method, path, error: err });
      throw new ApiError(503, "AI_SERVICE_UNAVAILABLE", "AI service is currently unavailable");
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    search(query: string, limit: number) {
      return requestJson<SemanticSearchResult>("POST", "/search", {
        collection: "mcp_servers",
        query,
        limit,
      });
    },
    explainFinding(input: ExplainFindingInput) {
      return requestJson<ExplainFindingResult>("POST", "/explain", input);
    },
    chat(input: AssistantChatInput) {
      return requestJson<AssistantChatResult>("POST", "/assistant", input);
    },
    getLlmRegistry() {
      return requestJson<LlmRegistryState>("GET", "/llm/registry", undefined, 15_000);
    },
    testLlmModels(input: LlmTestInput) {
      return requestJson<LlmTestResponse>("POST", "/llm/test", input, 60_000);
    },
    pinLlmModel(input: LlmPinInput) {
      return requestJson<LlmRegistryState>("POST", "/llm/pin", input, 45_000);
    },
    rollbackLlmModel(input: LlmRollbackInput) {
      return requestJson<LlmRegistryState>("POST", "/llm/rollback", input, 45_000);
    },
    updateLlmSettings(input: LlmSettingsUpdateInput) {
      return requestJson<LlmRegistryState>("PATCH", "/llm/settings", input, 20_000);
    },
  };
}
