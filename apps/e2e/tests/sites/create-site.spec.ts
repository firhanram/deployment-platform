import { expect, test } from "@playwright/test";

test("adds a site from the sites page", async ({ page }) => {
  const id = Date.now();
  await page.goto("/");
  await page.getByRole("link", { name: "Add site" }).first().click();
  await expect(page).toHaveURL(/\/sites\/new$/);

  await page.getByLabel("Repository").fill(`example/garden-journal-${id}`);
  await expect(page.getByLabel("Name")).toHaveValue(`Garden journal ${id}`);
  await expect(
    page.getByText(`Address: garden-journal-${id}.localhost`),
  ).toBeVisible();
  await page.getByLabel("Production branch").fill("release");
  await page.getByRole("button", { name: "Add site" }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(
    page
      .getByRole("main")
      .getByRole("listitem")
      .filter({ hasText: `Garden journal ${id}` }),
  ).toContainText(`garden-journal-${id}.localhost`);
});

test("keeps a name the owner typed when the repository changes", async ({
  page,
}) => {
  await page.goto("/sites/new");
  await page.getByLabel("Name").fill("My portfolio");
  await page.getByLabel("Repository").fill("example/portfolio");

  await expect(page.getByLabel("Name")).toHaveValue("My portfolio");
});

test("shows validation errors for an empty form", async ({ page }) => {
  await page.goto("/sites/new");
  await page.getByLabel("Production branch").fill("");
  await page.getByRole("button", { name: "Add site" }).click();

  await expect(page.getByText("Repository must be")).toBeVisible();
  await expect(page.getByText("Name must contain")).toBeVisible();
  await expect(page.getByText("Branch is not")).toBeVisible();
});

test("rejects a reserved name", async ({ page }) => {
  await page.goto("/sites/new");
  await page.getByLabel("Repository").fill("example/dash");
  await page.getByRole("button", { name: "Add site" }).click();

  await expect(page.getByRole("alert")).toHaveText(
    "dash.localhost is reserved. Choose another name.",
  );
});

test("cancel returns to the sites page", async ({ page }) => {
  await page.goto("/sites/new");
  await page.getByRole("link", { name: "Cancel" }).click();

  await expect(page).toHaveURL(/\/$/);
});
