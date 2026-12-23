import { type APIRequestContext, expect, test } from "@playwright/test";

// Through the API, so the site has no deployment that would hold up deleting.
const addSite = async (
  request: APIRequestContext,
  name: string,
  repository: string,
) => {
  const created = await request.post("/api/sites", {
    data: { name, repository, productionBranch: "main" },
  });
  expect(created.status()).toBe(201);
};

test("deletes a site after its name is typed", async ({ page, request }) => {
  const name = `Notes ${Date.now()}`;
  await addSite(request, name, "example/notes");
  await page.goto("/");

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name })
    .click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Delete site" }).click();

  const dialog = page.getByRole("alertdialog", { name: `Delete ${name}?` });
  const confirm = dialog.getByRole("button", { name: "Delete site" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(`Type ${name} to confirm`).fill(name);
  await confirm.click();

  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("main").getByRole("listitem").filter({ hasText: name }),
  ).toContainText("Deleting.");
});

test("cancelling keeps the site", async ({ page, request }) => {
  const name = `Recipes ${Date.now()}`;
  await addSite(request, name, "example/recipes");
  await page.goto("/");

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name })
    .click();
  await page.getByRole("button", { name: "Delete site" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();

  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(page.getByRole("button", { name: "Delete site" })).toBeFocused();
  await expect(page.getByText("This cannot be undone.")).toBeVisible();
});
