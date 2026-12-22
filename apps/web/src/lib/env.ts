interface RuntimeConfig {
  apiBaseUrl?: string;
  wsUrl?: string;
  proxyUrl?: string;
  firebaseApiKey?: string;
  firebaseAuthDomain?: string;
  firebaseProjectId?: string;
  firebaseAppId?: string;
  enableDevMocks?: string;
}

declare global {
  interface Window {
    __MCPHUB_CONFIG__?: RuntimeConfig;
  }
}

function runtimeConfig(): RuntimeConfig {
  if (typeof window === "undefined") return {};
  return window.__MCPHUB_CONFIG__ ?? {};
}

const runtime = runtimeConfig();

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end--;
  return value.slice(0, end);
}

function pick(
  runtimeValue: string | undefined,
  buildValue: string | undefined,
  fallback: string,
): string {
  if (runtimeValue !== undefined && runtimeValue !== "") return runtimeValue;
  if (buildValue !== undefined && buildValue !== "") return buildValue;
  return fallback;
}

export const env = {
  // Runtime config (injected by runtime-server.mjs) wins over Vite build-time
  // values, so the published GHCR image can be configured without rebuilding.
  apiBaseUrl: stripTrailingSlashes(
    pick(runtime.apiBaseUrl, import.meta.env.VITE_API_BASE_URL, "http://localhost:4000/api/v1"),
  ),
  wsUrl: pick(runtime.wsUrl, import.meta.env.VITE_WS_URL, "ws://localhost:4000/ws"),
  proxyUrl: pick(runtime.proxyUrl, import.meta.env.VITE_PROXY_URL, "http://localhost:4100/mcp"),
  firebase: {
    apiKey: pick(runtime.firebaseApiKey, import.meta.env.VITE_FIREBASE_API_KEY, ""),
    authDomain: pick(runtime.firebaseAuthDomain, import.meta.env.VITE_FIREBASE_AUTH_DOMAIN, ""),
    projectId: pick(runtime.firebaseProjectId, import.meta.env.VITE_FIREBASE_PROJECT_ID, ""),
    appId: pick(runtime.firebaseAppId, import.meta.env.VITE_FIREBASE_APP_ID, ""),
  },
  // Strictly opt-in and off by default; never ships fake data in production bundles.
  enableDevMocks:
    import.meta.env.DEV &&
    pick(runtime.enableDevMocks, import.meta.env.VITE_ENABLE_DEV_MOCKS, "false") === "true",
} as const;

export const isFirebaseConfigured = Boolean(
  env.firebase.apiKey && env.firebase.authDomain && env.firebase.projectId && env.firebase.appId,
);
