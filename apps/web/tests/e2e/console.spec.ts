import { expect, test } from "./auth-fixture";
import {
  assertNoHorizontalOverflow,
  consoleRoute,
  isDesktopProject,
  screenshotPath,
  trackPageErrors,
} from "./config";
import { POISONED_SERVER_ID, XSS_IMG_PAYLOAD, XSS_SCRIPT_PAYLOAD } from "./fixtures";

interface ConsoleRouteCase {
  name: string;
  subpath: string;
  screenshot: string;
  expectedHeading: RegExp;
}

const CONSOLE_ROUTES: ReadonlyArray<ConsoleRouteCase> = [
  {
    name: "Dashboard",
    subpath: "",
    screenshot: "dashboard.png",
    expectedHeading: /Security Overview/i,
  },
  {
    name: "Registry",
    subpath: "/registry",
    screenshot: "registry.png",
    expectedHeading: /Server Registry/i,
  },
  {
    name: "Server Detail",
    subpath: `/servers/${POISONED_SERVER_ID}`,
    screenshot: "server-detail.png",
    expectedHeading: /Poisoned PR Helper/i,
  },
  {
    name: "Permission Graph",
    subpath: "/graph",
    screenshot: "graph.png",
    expectedHeading: /Permission Graph/i,
  },
  {
    name: "Policies",
    subpath: "/policies",
    screenshot: "policies.png",
    expectedHeading: /Policy Engine/i,
  },
  {
    name: "Approvals",
    subpath: "/approvals",
    screenshot: "approvals.png",
    expectedHeading: /Approval Queue/i,
  },
  {
    name: "Traces & Audit",
    subpath: "/traces",
    screenshot: "traces.png",
    expectedHeading: /Traces & Audit Log/i,
  },
  {
    name: "Assistant",
    subpath: "/assistant",
    screenshot: "assistant.png",
    expectedHeading: /Security RAG Assistant/i,
  },
  {
    name: "Settings",
    subpath: "/settings",
    screenshot: "settings.png",
    expectedHeading: /Settings/i,
  },
];

test.describe("Authenticated Console (/app/*)", () => {
  for (const routeCase of CONSOLE_ROUTES) {
    test(`${routeCase.name} renders cleanly with zero console errors, zero overflow, and dark screenshot`, async ({
      page,
    }, testInfo) => {
      const errors = trackPageErrors(page);
      try {
        const target = consoleRoute(routeCase.subpath);
        await page.goto(target, { waitUntil: "networkidle" });

        await expect(page.getByRole("heading", { name: routeCase.expectedHeading })).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

        // Ensure no unexpected redirect away from the authenticated console
        expect(new URL(page.url()).pathname).not.toBe("/login");

        await assertNoHorizontalOverflow(page);

        if (isDesktopProject(testInfo)) {
          await page.screenshot({
            path: screenshotPath(routeCase.screenshot),
            fullPage: true,
          });
        }

        errors.assertClean();
      } finally {
        errors.dispose();
      }
    });
  }

  test("server detail renders XSS payloads as literal text and highlights hidden Unicode pills", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    try {
      await page.goto(consoleRoute(`/servers/${POISONED_SERVER_ID}`), {
        waitUntil: "networkidle",
      });
      await expect(page.getByRole("heading", { name: /Poisoned PR Helper/i })).toBeVisible();

      // Switch to Tools tab where POISONED_TOOL_DESCRIPTION is rendered via HiddenCharRenderer
      await page.getByRole("tab", { name: /Tools/i }).click();

      // Verify XSS payload NEVER executed
      const xssExecuted = await page.evaluate(
        () => (window as unknown as { __xssExecuted?: boolean }).__xssExecuted === true,
      );
      expect(xssExecuted).toBe(false);

      // Verify raw script/img tags are rendered strictly as visible literal text
      const mainText = await page.locator("main").innerText();
      expect(mainText).toContain(XSS_SCRIPT_PAYLOAD);
      expect(mainText).toContain(XSS_IMG_PAYLOAD);

      // Verify no injected <img> or <script> elements exist inside the tool description renderer
      await expect(page.locator(".hidden-char-text img, .hidden-char-text script")).toHaveCount(0);

      // Verify hidden Unicode pill tokens and homoglyph tokens render explicitly
      await expect(page.getByTestId("hidden-char-summary").first()).toBeVisible();
      await expect(page.getByTestId("homoglyph-summary").first()).toBeVisible();
      await expect(
        page.locator('.hidden-char-token[data-codepoint="U+202E"]').first(),
      ).toBeVisible();
      await expect(
        page.locator('.hidden-char-token[data-codepoint="U+200B"]').first(),
      ).toBeVisible();
      await expect(
        page.locator('.hidden-char-token.homoglyph[data-codepoint="U+0430"]').first(),
      ).toBeVisible();

      // Also verify Findings evidence tab escapes XSS safely and renders hidden Unicode pills
      await page.getByRole("tab", { name: /Findings/i }).click();
      await expect(
        page.locator('.hidden-char-token[data-codepoint="U+202E"]').first(),
      ).toBeVisible();
      expect(await page.locator("main").innerText()).toContain(XSS_SCRIPT_PAYLOAD);
      const xssAfterFindings = await page.evaluate(
        () => (window as unknown as { __xssExecuted?: boolean }).__xssExecuted === true,
      );
      expect(xssAfterFindings).toBe(false);

      await assertNoHorizontalOverflow(page);
      errors.assertClean();
    } finally {
      errors.dispose();
    }
  });
});
