import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";

export const AGENT_API_KEY_PREFIX = "mcphub_ak_";

export interface AgentApiKeyRecord {
  keyId: string;
  label: string;
  keyPrefix: string;
  keyHash: string;
  revoked: boolean;
  revokedAt?: Date;
  lastUsedAt?: Date;
  createdAt: Date;
  expiresAt?: Date;
}

export interface AgentRecord {
  id: string;
  name: string;
  tags: string[];
  enabled: boolean;
  rateLimitPerMin: number;
  allowedServerIds: string[];
  apiKeys: AgentApiKeyRecord[];
}

export interface AuthenticatedAgent {
  id: string;
  name: string;
  tags: string[];
  rateLimitPerMin: number;
  allowedServerIds: string[];
  keyId: string;
  keyPrefix: string;
}

export interface AgentAuthStore {
  findAgentByKeyHash(keyHash: string): Promise<AgentRecord | null>;
  touchApiKeyLastUsed(agentId: string, keyId: string, usedAt: Date): Promise<void>;
}

export type AuthFailureCode =
  | "MISSING_API_KEY"
  | "INVALID_API_KEY_FORMAT"
  | "INVALID_API_KEY"
  | "AGENT_DISABLED"
  | "KEY_REVOKED"
  | "KEY_EXPIRED"
  | "AUTH_CONFIG_ERROR"
  | "AUTH_BACKEND_ERROR";

export type AgentAuthResult =
  | { ok: true; agent: AuthenticatedAgent }
  | { ok: false; code: AuthFailureCode; httpStatus: 401 | 403 | 503; message: string };

export function extractRawApiKey(headers: IncomingHttpHeaders): string | null {
  const authHeader = headers.authorization;
  if (typeof authHeader === "string" && authHeader.trim().length > 0) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      return match[1];
    }
  }

  const xApiKey = headers["x-mcp-api-key"];
  if (typeof xApiKey === "string" && xApiKey.trim().length > 0) {
    return xApiKey.trim();
  }
  if (Array.isArray(xApiKey) && typeof xApiKey[0] === "string" && xApiKey[0].trim().length > 0) {
    return xApiKey[0].trim();
  }

  return null;
}

export function hashAgentApiKey(rawKey: string, pepper: string): string {
  if (!pepper) {
    throw new Error("AGENT_KEY_PEPPER is not configured");
  }
  return createHmac("sha256", pepper).update(rawKey, "utf8").digest("hex");
}

function constantTimeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Authenticates an incoming MCP request against MongoDB agents collection.
 * Strictly fails closed on missing pepper, malformed key, disabled agent,
 * revoked/expired key, or database error.
 */
export async function authenticateAgentRequest(
  headers: IncomingHttpHeaders,
  store: AgentAuthStore,
  pepper: string,
  now: Date = new Date(),
): Promise<AgentAuthResult> {
  if (!pepper) {
    return {
      ok: false,
      code: "AUTH_CONFIG_ERROR",
      httpStatus: 503,
      message: "Agent authentication is misconfigured; failing closed.",
    };
  }

  const rawKey = extractRawApiKey(headers);
  if (!rawKey) {
    return {
      ok: false,
      code: "MISSING_API_KEY",
      httpStatus: 401,
      message:
        "Missing agent API key (provide Authorization: Bearer mcphub_ak_... or X-MCP-API-Key).",
    };
  }

  if (!rawKey.startsWith(AGENT_API_KEY_PREFIX) || rawKey.length < AGENT_API_KEY_PREFIX.length + 8) {
    return {
      ok: false,
      code: "INVALID_API_KEY_FORMAT",
      httpStatus: 401,
      message: "Malformed agent API key.",
    };
  }

  let keyHash: string;
  try {
    keyHash = hashAgentApiKey(rawKey, pepper);
  } catch {
    return {
      ok: false,
      code: "AUTH_CONFIG_ERROR",
      httpStatus: 503,
      message: "Failed to verify agent API key hash; failing closed.",
    };
  }

  let agent: AgentRecord | null;
  try {
    agent = await store.findAgentByKeyHash(keyHash);
  } catch {
    return {
      ok: false,
      code: "AUTH_BACKEND_ERROR",
      httpStatus: 503,
      message: "Authentication store unavailable; failing closed.",
    };
  }

  if (!agent) {
    return {
      ok: false,
      code: "INVALID_API_KEY",
      httpStatus: 401,
      message: "Invalid agent API key.",
    };
  }

  const matchedKey = agent.apiKeys.find((k) => constantTimeHexEqual(k.keyHash, keyHash));
  if (!matchedKey) {
    return {
      ok: false,
      code: "INVALID_API_KEY",
      httpStatus: 401,
      message: "Invalid agent API key.",
    };
  }

  if (!agent.enabled) {
    return {
      ok: false,
      code: "AGENT_DISABLED",
      httpStatus: 403,
      message: "Agent account is disabled.",
    };
  }

  if (matchedKey.revoked) {
    return {
      ok: false,
      code: "KEY_REVOKED",
      httpStatus: 401,
      message: "Agent API key has been revoked.",
    };
  }

  if (matchedKey.expiresAt && matchedKey.expiresAt.getTime() <= now.getTime()) {
    return {
      ok: false,
      code: "KEY_EXPIRED",
      httpStatus: 401,
      message: "Agent API key has expired.",
    };
  }

  // Record lastUsedAt without blocking or exposing internal errors if the write fails.
  void store.touchApiKeyLastUsed(agent.id, matchedKey.keyId, now).catch(() => {});

  return {
    ok: true,
    agent: {
      id: agent.id,
      name: agent.name,
      tags: agent.tags,
      rateLimitPerMin: agent.rateLimitPerMin,
      allowedServerIds: agent.allowedServerIds,
      keyId: matchedKey.keyId,
      keyPrefix: matchedKey.keyPrefix,
    },
  };
}
