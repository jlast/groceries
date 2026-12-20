import { test, expect } from "@playwright/test";

test("weekly groceries save a fruit group and rotate the choices", async ({ page }) => {
  const origin = "http://127.0.0.1:3100";
  const registered = await page.request.post("/api/auth", {
    headers: { Origin: origin },
    data: { mode: "register", name: "Fruit Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" },
  });
  expect(registered.ok()).toBe(true);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/?tab=shopping");
  await page.getByText("Altijd op de lijst", { exact: true }).click();
  await page.getByRole("button", { name: "Wisselgroep toevoegen", exact: true }).click();
  await page.getByRole("group", { name: "Wisselgroep 1" }).getByLabel("Naam", { exact: true }).fill("Fruit");
  const group = page.getByRole("group", { name: "Fruit", exact: true });
  for (const [index, fruit] of ["Appels", "Peren", "Bananen", "Druiven"].entries()) {
    await group.getByRole("button", { name: "Productoptie toevoegen", exact: true }).click();
    await group.getByLabel(`Ingrediënt ${index + 1}`, { exact: true }).fill(fruit);
  }
  await group.getByLabel("Aantal per week", { exact: true }).fill("2");
  expect(await group.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "Vaste boodschappen opslaan", exact: true }).click();

  const fruits = page.locator(".shopping-item").filter({ hasText: "Wisselgroep · Fruit" }).locator("strong");
  await expect(fruits).toHaveCount(2);
  const first = await fruits.allTextContents();
  await page.getByRole("button", { name: "Volgende week", exact: true }).click();
  await expect(fruits).not.toHaveText(first);
  const second = await fruits.allTextContents();
  expect(new Set([...first, ...second])).toEqual(new Set(["Appels", "Peren", "Bananen", "Druiven"]));
  await page.getByRole("button", { name: "Deze bezorgweek", exact: true }).click();
  await expect(fruits).toHaveText(first);
  await page.reload();
  await expect(fruits).toHaveText(first);

  await page.getByText("Altijd op de lijst", { exact: true }).click();
  await group.getByRole("button", { name: "Fruit verwijderen", exact: true }).click();
  await page.getByRole("button", { name: "Vaste boodschappen opslaan", exact: true }).click();
  await expect(fruits).toHaveCount(0);
});
