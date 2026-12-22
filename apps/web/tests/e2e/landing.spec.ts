import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  isDesktopProject,
  isMobileProject,
  screenshotPath,
  trackPageErrors,
} from "./config";

test.describe("Public Landing Page (/)", () => {
  test("renders hero, animated flow, problem cards, features, how it works, architecture, FAQ keyboard accordion, and footer GitHub link", async ({
    page,
  }, testInfo) => {
    const errors = trackPageErrors(page);
    try {
      await page.goto("/", { waitUntil: "networkidle" });

      // Hero & primary CTAs
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(
        page
          .getByRole("link", { name: /get started/i })
          .or(page.getByRole("button", { name: /get started/i }))
          .first(),
      ).toBeVisible();
      await expect(
        page
          .getByRole("link", { name: /view demo/i })
          .or(page.getByRole("button", { name: /view demo/i }))
          .first(),
      ).toBeVisible();

      // Core narrative sections
      await expect(page.locator("main")).toBeVisible();
      const bodyText = await page.locator("body").innerText();

      // Animated flow / proxy pipeline indicator
      expect(bodyText).toMatch(/agent|proxy|policy|mcp/i);

      // Problem cards section
      expect(bodyText).toMatch(/poison|drift|excessive|shadow|injection|problem|threat/i);

      // Features section
      expect(bodyText).toMatch(/feature|scanner|sandbox|policy|audit|graph/i);

      // How it works section
      expect(bodyText).toMatch(/how it works|step|import|scan|approve|enforce/i);

      // Architecture section
      expect(bodyText).toMatch(/architecture|registry|worker|control plane|proxy/i);

      // FAQ keyboard accordion: target visible FAQ trigger (ignore mobile nav menu button)
      const accordionTrigger = page
        .locator(
          '#faq button[aria-expanded], section:has-text("FAQ") button[aria-expanded], [aria-label*="FAQ" i] button[aria-expanded]',
        )
        .first();
      const detailsSummary = page
        .locator('section:has-text("FAQ") summary, details summary')
        .first();

      if ((await accordionTrigger.count()) > 0) {
        await accordionTrigger.scrollIntoViewIfNeeded();
        const before = await accordionTrigger.getAttribute("aria-expanded");
        await accordionTrigger.focus();
        await page.keyboard.press("Enter");
        await expect(accordionTrigger).toHaveAttribute(
          "aria-expanded",
          before === "true" ? "false" : "true",
        );
        await page.keyboard.press("Space");
        await expect(accordionTrigger).toHaveAttribute("aria-expanded", before ?? "false");
      } else {
        await expect(detailsSummary).toBeVisible();
        await detailsSummary.scrollIntoViewIfNeeded();
        const detailsEl = detailsSummary.locator("xpath=ancestor::details[1]");
        const wasOpen = await detailsEl.getAttribute("open");
        await detailsSummary.focus();
        await page.keyboard.press("Enter");
        if (wasOpen === null) {
          await expect(detailsEl).toHaveAttribute("open", "");
        } else {
          await expect(detailsEl).not.toHaveAttribute("open", "");
        }
      }

      // Footer GitHub link
      const githubLink = page.locator('footer a[href*="github.com"]').first();
      await githubLink.scrollIntoViewIfNeeded();
      await expect(githubLink).toBeVisible();
      await expect(githubLink).toHaveAttribute("href", /^https:\/\/github\.com\//);

      // Responsive overflow check (both 1440×900 and 360×780 projects)
      await page.evaluate(() => window.scrollTo(0, 0));
      await assertNoHorizontalOverflow(page);

      if (isDesktopProject(testInfo)) {
        await page.screenshot({
          path: screenshotPath("landing-desktop.png"),
          fullPage: true,
        });
      } else if (isMobileProject(testInfo)) {
        await page.screenshot({
          path: screenshotPath("landing-mobile.png"),
          fullPage: true,
        });
      }

      errors.assertClean();
    } finally {
      errors.dispose();
    }
  });
});
