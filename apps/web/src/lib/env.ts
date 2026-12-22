export const env = {
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:4000/api/v1").replace(/\/+$/, ""),
  wsUrl: import.meta.env.VITE_WS_URL ?? "ws://localhost:4000/ws",
  proxyUrl: import.meta.env.VITE_PROXY_URL ?? "http://localhost:4100/mcp",
  firebase: {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY ?? "",
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? "",
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? "",
    appId: import.meta.env.VITE_FIREBASE_APP_ID ?? "",
  },
  // Strictly opt-in and off by default; never ships fake data in production bundles.
  enableDevMocks: import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEV_MOCKS === "true",
} as const;

export const isFirebaseConfigured = Boolean(
  env.firebase.apiKey && env.firebase.authDomain && env.firebase.projectId && env.firebase.appId,
);
