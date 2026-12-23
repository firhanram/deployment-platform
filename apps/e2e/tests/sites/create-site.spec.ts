import { expect, test } from "@playwright/test";

test("adds a site from a repository and deploys it", async ({ page }) => {
  const id = Date.now();
  await page.goto("/");
  await page.getByRole("link", { name: "Add site" }).first().click();
  await expect(page).toHaveURL(/\/sites\/new$/);

  await expect(
    page.getByRole("searchbox", { name: "Search repositories" }),
  ).toBeFocused();
  await page
    .getByRole("button", { name: "Choose example/garden-journal" })
    .click();

  const name = page.getByLabel("Name");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Garden journal");
  await expect(page.getByLabel("Production branch")).toHaveValue("main");
  await name.fill(`Garden journal ${id}`);
  await expect(
    page.getByText(`Address: garden-journal-${id}.localhost`),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add site" }).click();

  await expect(page).toHaveURL(new RegExp(`/sites/garden-journal-${id}$`));
  await expect(page.getByRole("main")).toContainText("Queued");
});

test("Change keeps a name the owner typed and refills the branch", async ({
  page,
}) => {
  await page.goto("/sites/new");
  await page
    .getByRole("button", { name: "Choose example/garden-journal" })
    .click();
  await page.getByLabel("Name").fill("My portfolio");
  await page.getByRole("button", { name: /^Change repository/ }).click();
  await page.getByRole("button", { name: "Choose example/notes" }).click();

  await expect(page.getByLabel("Name")).toHaveValue("My portfolio");
  await expect(page.getByLabel("Production branch")).toHaveValue("trunk");
});

test("searches repositories", async ({ page }) => {
  await page.goto("/sites/new");
  const search = page.getByRole("searchbox", { name: "Search repositories" });
  await search.fill("nothing-like-this");

  await expect(
    page.getByText('No repositories match "nothing-like-this".'),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(
    page.getByRole("button", { name: "Choose example/recipes" }),
  ).toBeVisible();
});

test("rejects a reserved name", async ({ page }) => {
  await page.goto("/sites/new");
  await page.getByRole("button", { name: "Choose example/recipes" }).click();
  await page.getByLabel("Name").fill("dash");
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
