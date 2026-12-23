import { expect, test } from "@playwright/test";

test("deploys a site that has not been deployed", async ({ page, request }) => {
  const name = `Deploy me ${Date.now()}`;
  const created = await request.post("/api/sites", {
    data: {
      name,
      repository: "example/garden-journal",
      productionBranch: "release",
    },
  });
  expect(created.status()).toBe(201);

  await page.goto("/");
  const card = page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: name });
  await expect(card).toContainText("Not deployed yet.");

  await card.getByRole("button", { name: `Deploy ${name}` }).click();

  await expect(card).toContainText("Queued");
  await expect(card).toContainText("Deployment queued");
  await expect(card).toContainText("release");
  await expect(card.getByRole("button", { name: /Deploy/ })).toHaveCount(0);
});
