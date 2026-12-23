import { expect, test } from "@playwright/test";

test("creates a site and shows it in the list", async ({ page }) => {
  const id = Date.now();
  await page.goto("/");
  await page.getByLabel("Site name").fill(`My Portfolio ${id}`);
  await page.getByLabel("Repository").fill("example/portfolio");
  await page.getByLabel("Production branch").fill("release");
  await page.getByRole("button", { name: "Create site" }).click();

  const site = page
    .getByRole("listitem")
    .filter({ hasText: `my-portfolio-${id}` });
  await expect(site).toContainText("example/portfolio");
  await expect(site).toContainText("release");
});

test("shows validation errors for an empty form", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Production branch").fill("");
  await page.getByRole("button", { name: "Create site" }).click();

  await expect(page.getByText("Name must contain")).toBeVisible();
  await expect(page.getByText("Repository must be")).toBeVisible();
  await expect(page.getByText("Branch is not")).toBeVisible();
});

test("rejects a reserved name", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Site name").fill("dash");
  await page.getByLabel("Repository").fill("example/dash");
  await page.getByRole("button", { name: "Create site" }).click();

  await expect(page.getByRole("alert")).toContainText('"dash" is reserved');
});
