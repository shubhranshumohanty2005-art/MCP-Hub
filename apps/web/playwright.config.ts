import { defineConfig, devices } from "@playwright/test";

const baseURL =
  process.env.E2E_BASE_URL ?? process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:35173";
const serverPort = process.env.E2E_SERVER_PORT ?? "35173";
const startLocalServer = process.env.E2E_START_SERVER === "1";

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results/artifacts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [["list"], ["html", { outputFolder: "./test-results/report", open: "never" }]],
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  webServer: startLocalServer
    ? {
        command: `pnpm exec vite --host 127.0.0.1 --port ${serverPort} --strictPort`,
        url: `http://127.0.0.1:${serverPort}`,
        reuseExistingServer: false,
        timeout: 60_000,
        env: {
          VITE_API_BASE_URL: "http://127.0.0.1:4000/api/v1",
          VITE_WS_URL: "ws://127.0.0.1:4000/ws",
          VITE_PROXY_URL: "http://127.0.0.1:4100/mcp",
          VITE_FIREBASE_API_KEY: process.env.E2E_FIREBASE_API_KEY ?? "e2e-test-firebase-api-key",
          VITE_FIREBASE_AUTH_DOMAIN:
            process.env.E2E_FIREBASE_AUTH_DOMAIN ?? "e2e-test.firebaseapp.com",
          VITE_FIREBASE_PROJECT_ID: process.env.E2E_FIREBASE_PROJECT_ID ?? "e2e-test-mcphub",
          VITE_FIREBASE_APP_ID:
            process.env.E2E_FIREBASE_APP_ID ?? "1:000000000000:web:e2e0000000000000",
          VITE_ENABLE_DEV_MOCKS: "false",
        },
      }
    : undefined,
  projects: [
    {
      name: "desktop-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        colorScheme: "dark",
      },
    },
    {
      name: "mobile-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 360, height: 780 },
        colorScheme: "dark",
      },
    },
  ],
});
