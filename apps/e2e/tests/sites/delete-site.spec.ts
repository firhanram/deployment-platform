import { expect, test } from "@playwright/test";

test("deletes a site after its name is typed", async ({ page }) => {
  const name = `Notes ${Date.now()}`;
  await page.goto("/sites/new");
  await page.getByLabel("Repository").fill("example/notes");
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Add site" }).click();
  await expect(page).toHaveURL(/\/$/);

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

test("cancelling keeps the site", async ({ page }) => {
  const name = `Recipes ${Date.now()}`;
  await page.goto("/sites/new");
  await page.getByLabel("Repository").fill("example/recipes");
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Add site" }).click();
  await expect(page).toHaveURL(/\/$/);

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
