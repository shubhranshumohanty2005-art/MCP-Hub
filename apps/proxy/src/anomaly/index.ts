import { z } from "zod";
import type { Capability } from "@mcphub/shared";

const AnomalyResponseSchema = z.object({
  score: z.number().min(0).max(1),
  isAnomalous: z.boolean(),
  reasons: z.array(z.string()),
  modelUsed: z.string(),
});

export interface AnomalyScoreRequest {
  agentId: string;
  serverSlug: string;
  toolName: string;
  argumentsSummary?: Record<string, unknown>;
  recentTools?: string[];
  timestamp?: string;
}

export interface AnomalyCheckResult {
  score?: number;
  isAnomalous: boolean;
  reasons: string[];
  modelUsed?: string;
  degraded: boolean;
}

export interface AnomalyScorerOptions {
  aiServiceUrl?: string;
  internalServiceToken?: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/**
 * Returns true if safe degradation when AI anomaly scoring is down requires
 * escalating the call to human approval. Read-only calls remain allowed if policy permits.
 */
export function requiresApprovalWhenAnomalyDegraded(capabilities: Capability[]): boolean {
  return capabilities.some(
    (cap) => cap === "write" || cap === "network" || cap === "destructive",
  );
}

export async function scoreToolCallAnomaly(
  request: AnomalyScoreRequest,
  options: AnomalyScorerOptions,
): Promise<AnomalyCheckResult> {
  if (!options.aiServiceUrl) {
    return {
      isAnomalous: false,
      reasons: ["AI anomaly scoring service URL is not configured."],
      degraded: true,
    };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  // Strip trailing slashes in linear time (an anchored /\/+$/ can backtrack polynomially).
  let aiServiceBase = options.aiServiceUrl;
  while (aiServiceBase.endsWith("/")) {
    aiServiceBase = aiServiceBase.slice(0, -1);
  }
  const endpoint = `${aiServiceBase}/anomaly/score`;

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (options.internalServiceToken) {
    headers.authorization = `Bearer ${options.internalServiceToken}`;
  }

  try {
    const response = await fetchFn(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        agentId: request.agentId,
        serverSlug: request.serverSlug,
        toolName: request.toolName,
        argumentsSummary: request.argumentsSummary ?? {},
        recentTools: request.recentTools ?? [],
        timestamp: request.timestamp ?? new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(options.timeoutMs),
    });

    if (!response.ok) {
      return {
        isAnomalous: false,
        reasons: [`Anomaly service returned HTTP ${response.status}.`],
        degraded: true,
      };
    }

    const json = await response.json();
    const parsed = AnomalyResponseSchema.safeParse(json);
    if (!parsed.success) {
      return {
        isAnomalous: false,
        reasons: ["Anomaly service response failed schema validation."],
        degraded: true,
      };
    }

    return {
      score: parsed.data.score,
      isAnomalous: parsed.data.isAnomalous,
      reasons: parsed.data.reasons,
      modelUsed: parsed.data.modelUsed,
      degraded: false,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Anomaly service unreachable";
    return {
      isAnomalous: false,
      reasons: [`Anomaly scoring unavailable (${msg}).`],
      degraded: true,
    };
  }
}
