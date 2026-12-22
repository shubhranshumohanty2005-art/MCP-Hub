import { expect, type Page, type TestInfo } from "@playwright/test";
import path from "node:path";

export const E2E_BASE_URL =
  process.env.E2E_BASE_URL ?? process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:35173";

const rawPrefix = process.env.E2E_CONSOLE_PREFIX ?? "/app";
export const CONSOLE_PREFIX =
  rawPrefix === "/" ? "" : `/${rawPrefix.replace(/^\/+|\/+$/g, "")}`;

/**
 * Builds a console route relative to E2E_CONSOLE_PREFIX (defaults to `/app`).
 * Examples:
 * - consoleRoute() -> "/app"
 * - consoleRoute("/registry") -> "/app/registry"
 * - consoleRoute("/servers/srv-poisoned-demo") -> "/app/servers/srv-poisoned-demo"
 * When E2E_CONSOLE_PREFIX="/" (pre-landing builds), returns "/", "/registry", etc.
 */
export function consoleRoute(subpath = ""): string {
  const normalized = subpath ? (subpath.startsWith("/") ? subpath : `/${subpath}`) : "";
  const joined = `${CONSOLE_PREFIX}${normalized}`;
  return joined || "/";
}

export const SCREENSHOT_DIR = path.resolve(process.cwd(), "test-results", "screenshots");

export const FIREBASE_TEST_CONFIG = {
  apiKey: process.env.E2E_FIREBASE_API_KEY ?? "e2e-test-firebase-api-key",
  authDomain: process.env.E2E_FIREBASE_AUTH_DOMAIN ?? "e2e-test.firebaseapp.com",
  projectId: process.env.E2E_FIREBASE_PROJECT_ID ?? "e2e-test-mcphub",
  appId: process.env.E2E_FIREBASE_APP_ID ?? "1:000000000000:web:e2e0000000000000",
} as const;

export function isDesktopProject(testInfo: TestInfo): boolean {
  return testInfo.project.name === "desktop-chromium";
}

export function isMobileProject(testInfo: TestInfo): boolean {
  return testInfo.project.name === "mobile-chromium";
}

export function screenshotPath(filename: string): string {
  return path.join(SCREENSHOT_DIR, filename);
}

export async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow detected: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`,
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

export interface PageErrorTracker {
  consoleErrors: string[];
  pageErrors: string[];
  assertClean: () => void;
  dispose: () => void;
}

/**
 * Records all `console.error` messages and uncaught `pageerror` exceptions.
 */
export function trackPageErrors(page: Page): PageErrorTracker {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  const onConsole = (msg: { type: () => string; text: () => string }) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  };
  const onPageError = (err: Error) => {
    pageErrors.push(err.message || String(err));
  };

  page.on("console", onConsole);
  page.on("pageerror", onPageError);

  return {
    consoleErrors,
    pageErrors,
    assertClean: () => {
      expect(pageErrors, `Uncaught page errors: ${pageErrors.join(" | ")}`).toEqual([]);
      expect(consoleErrors, `Console errors: ${consoleErrors.join(" | ")}`).toEqual([]);
    },
    dispose: () => {
      page.off("console", onConsole);
      page.off("pageerror", onPageError);
    },
  };
}
