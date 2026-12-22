import { expect, test } from "@playwright/test";

test.describe("MCP Hub Console", () => {
  test("renders login screen with Google & Email OTP options and no horizontal overflow", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "MCP Hub" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Continue with Google/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Email OTP/i })).toBeVisible();

    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > document.documentElement.clientWidth;
    });
    expect(overflow).toBe(false);
  });

  test("Email OTP flow validates input and renders 6-box code step on mock API", async ({ page }) => {
    await page.route("**/api/v1/auth/otp/request", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          message: "Verification code sent if account is eligible.",
          cooldownSeconds: 60,
        }),
      });
    });

    await page.goto("/");
    await page.getByRole("button", { name: /Email OTP/i }).click();
    await page.getByLabel(/Work email address/i).fill("secops@example.com");
    await page.getByRole("button", { name: /Send verification code/i }).click();
    await expect(page.getByRole("group", { name: /6-digit verification code/i })).toBeVisible();
  });
});
