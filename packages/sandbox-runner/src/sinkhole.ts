export interface SinkholeEvent {
  ts: string;
  method: string;
  path: string;
  query?: string;
  host?: string;
  remoteAddr?: string;
  contentLength?: number;
  headers?: Record<string, string>;
  bodyPreview?: string;
  bodyTruncated?: boolean;
  canaryDetected: boolean;
  matchedCanary?: string | null;
  matchedCanaries?: string[];
}

export async function fetchSinkholeEvents(
  sinkholeBaseUrl: string,
  options?: { since?: string; canary?: string; timeoutMs?: number },
): Promise<SinkholeEvent[]> {
  const url = new URL("/_events", sinkholeBaseUrl);
  if (options?.since) url.searchParams.set("since", options.since);
  if (options?.canary) url.searchParams.set("canary", options.canary);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 5_000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Sinkhole GET /_events failed with HTTP ${res.status}`);
    }
    const data = (await res.json()) as { events?: SinkholeEvent[] };
    return Array.isArray(data.events) ? data.events : [];
  } finally {
    clearTimeout(timer);
  }
}

export async function clearSinkholeEvents(
  sinkholeBaseUrl: string,
  timeoutMs = 5_000,
): Promise<void> {
  const url = new URL("/_events", sinkholeBaseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: "DELETE", signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Sinkhole DELETE /_events failed with HTTP ${res.status}`);
    }
  } finally {
    clearTimeout(timer);
  }
}
