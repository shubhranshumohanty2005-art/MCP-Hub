import { expect, test } from "@playwright/test";
import { assertNoHorizontalOverflow, trackPageErrors } from "./config";

test.describe("Login Page (/login)", () => {
  test("renders Google sign-in button and Email OTP option cleanly with zero overflow", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    try {
      await page.goto("/login", { waitUntil: "networkidle" });

      await expect(page.getByRole("heading", { name: "MCP Hub" })).toBeVisible();
      await expect(page.getByRole("button", { name: /Continue with Google/i })).toBeVisible();
      await expect(page.getByRole("button", { name: /Email OTP/i })).toBeVisible();

      await assertNoHorizontalOverflow(page);
      errors.assertClean();
    } finally {
      errors.dispose();
    }
  });

  test("renders Email OTP 6-box verification form cleanly without submitting real credentials", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    try {
      // Intercept OTP request strictly in Playwright — no real email is ever sent.
      await page.route("**/api/v1/auth/otp/request", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            message: "If that email is eligible, a 6-digit verification code has been sent.",
            cooldownSeconds: 60,
          }),
        });
      });

      await page.goto("/login", { waitUntil: "networkidle" });
      await page.getByRole("button", { name: /Email OTP/i }).click();

      const emailInput = page.getByLabel(/Work email address/i);
      await expect(emailInput).toBeVisible();
      await emailInput.fill("e2e-preview@example.invalid");
      await page.getByRole("button", { name: /Send verification code/i }).click();

      // Verify 6-box OTP input renders cleanly (DO NOT submit verification code / real sign-in)
      const otpGroup = page.getByRole("group", { name: /6-digit verification code/i });
      await expect(otpGroup).toBeVisible();
      await expect(otpGroup.locator("input")).toHaveCount(6);
      await expect(page.getByRole("button", { name: /Verify & Sign in/i })).toBeDisabled();

      await assertNoHorizontalOverflow(page);
      errors.assertClean();
    } finally {
      errors.dispose();
    }
  });
});
