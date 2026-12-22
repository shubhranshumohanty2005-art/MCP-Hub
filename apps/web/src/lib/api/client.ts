import { env } from "../env";
import { getFreshIdToken } from "../firebase";
import type { ErrorResponse } from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string;
  readonly details?: Record<string, unknown>;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    requestId: string;
    details?: Record<string, unknown>;
  }) {
    super(params.message);
    this.name = "ApiError";
    this.status = params.status;
    this.code = params.code;
    this.requestId = params.requestId;
    this.details = params.details;
  }
}

export type TokenProvider = () => Promise<string | null>;

let customTokenProvider: TokenProvider | null = null;
let customBaseUrl: string | null = null;

/**
 * Injectable hooks used strictly by unit tests; production uses Firebase ID tokens and env.apiBaseUrl.
 */
export function configureApiClient(opts: {
  baseUrl?: string | null;
  tokenProvider?: TokenProvider | null;
}): void {
  if ("baseUrl" in opts) customBaseUrl = opts.baseUrl ?? null;
  if ("tokenProvider" in opts) customTokenProvider = opts.tokenProvider ?? null;
}

function getBaseUrl(): string {
  return (customBaseUrl ?? env.apiBaseUrl).replace(/\/+$/, "");
}

async function resolveToken(): Promise<string | null> {
  if (customTokenProvider) return customTokenProvider();
  return getFreshIdToken(false);
}

export function buildQueryString(
  params?: Record<string, string | number | boolean | undefined | null>,
): string {
  if (!params) return "";
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  const headerReqId = res.headers.get("x-request-id") ?? "unavailable";
  let payload: Partial<ErrorResponse> | null = null;
  try {
    payload = (await res.json()) as Partial<ErrorResponse>;
  } catch {
    payload = null;
  }

  if (payload?.error) {
    return new ApiError({
      status: res.status,
      code: payload.error.code || `HTTP_${res.status}`,
      message: payload.error.message || res.statusText || "Request failed",
      requestId: payload.error.requestId || headerReqId,
      details: payload.error.details,
    });
  }

  return new ApiError({
    status: res.status,
    code:
      res.status === 401 ? "UNAUTHORIZED" : res.status === 403 ? "FORBIDDEN" : `HTTP_${res.status}`,
    message: res.statusText || `Request failed with status ${res.status}`,
    requestId: headerReqId,
  });
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  auth?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function apiRequest<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, query, auth = true, signal, timeoutMs = 20_000 } = opts;
  const headers = new Headers();
  headers.set("Accept", "application/json");

  if (body !== undefined) {
    headers.set("Content-Type", "application/json");
  }

  if (auth) {
    const token = await resolveToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${getBaseUrl()}${normalizedPath}${buildQueryString(query)}`;

  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    if (!res.ok) {
      throw await parseErrorResponse(res);
    }

    if (res.status === 204) {
      return undefined as T;
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      return (await res.json()) as T;
    }
    return (await res.text()) as T;
  } catch (err: unknown) {
    if (err instanceof ApiError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiError({
        status: 0,
        code: signal?.aborted ? "CANCELLED" : "TIMEOUT",
        message: signal?.aborted
          ? "Request was cancelled."
          : "Request timed out. Verify API availability and retry.",
        requestId: "client-timeout",
      });
    }
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: err instanceof Error ? err.message : "Unable to reach the MCP Hub API.",
      requestId: "client-network",
    });
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function apiDownload(
  path: string,
  query?: Record<string, string | number | boolean | undefined | null>,
): Promise<{ blob: Blob; filename: string }> {
  const headers = new Headers();
  const token = await resolveToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${getBaseUrl()}${normalizedPath}${buildQueryString(query)}`;
  const res = await fetch(url, { method: "GET", headers });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const blob = await res.blob();
  const disposition = res.headers.get("content-disposition") ?? "";
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const ext = query?.format === "csv" ? "csv" : "json";
  const filename = match?.[1] ?? `mcphub-audit-export.${ext}`;
  return { blob, filename };
}
