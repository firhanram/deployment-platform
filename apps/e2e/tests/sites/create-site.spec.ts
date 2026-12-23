import { expect, test } from "@playwright/test";

test("creates a site and shows it in the list", async ({ page }) => {
  const id = Date.now();
  await page.goto("/");
  await page.getByLabel("Site name").fill(`My Portfolio ${id}`);
  await page.getByRole("button", { name: "Create site" }).click();

  await expect(
    page.getByRole("listitem").filter({ hasText: `my-portfolio-${id}` }),
  ).toBeVisible();
});

test("shows a validation error for an empty name", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Create site" }).click();

  await expect(page.getByRole("alert")).toContainText("Name must contain");
});
