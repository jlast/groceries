import { expect, test } from "@playwright/test";

test("a household member can share a single-use link without exposing the invite code", async ({ page, browser, request }) => {
  const origin = "http://127.0.0.1:3100";
  const headers = { Origin: origin };
  expect((await request.post("/api/invitations", { headers })).status()).toBe(401);
  expect((await page.request.post("/api/auth", { headers, data: {
    mode: "register", name: "Invite Owner", password: "a-good-long-test-password", invite: "e2e-household-invite",
  } })).ok()).toBe(true);
  await page.goto("/?tab=household");
  await page.getByRole("button", { name: "Iemand uitnodigen" }).click();
  const linkField = page.getByLabel("Uitnodigingslink");
  await expect(linkField).toHaveValue(/#join=link_/);
  const link = await linkField.inputValue();
  expect(link).not.toContain("e2e-household-invite");
  const guest = await browser.newContext();
  try {
    const guestPage = await guest.newPage();
    await guestPage.goto(link);
    const join = guestPage.getByRole("button", { name: "Aansluiten bij huishouden", exact: true });
    await expect(join).toBeVisible();
    await expect(guestPage.getByLabel("Uitnodigingscode")).toHaveCount(0);
    await guestPage.getByLabel("Je naam").fill("Invite Guest");
    await guestPage.getByLabel("Wachtwoord", { exact: true }).fill("a-good-long-test-password");
    await join.click();
    await expect(guestPage.getByRole("heading", { name: "Hier begint een fijne week." })).toBeVisible();
    expect(new URL(guestPage.url()).hash).toBe("");
    const inviteLink = new URLSearchParams(new URL(link).hash.slice(1)).get("join");
    const reuse = await request.post("/api/auth", { headers, data: {
      mode: "register", name: "Invite Replay", password: "a-good-long-test-password", inviteLink,
    } });
    expect(reuse.ok()).toBe(false);
    expect((await reuse.json()).error).toMatch(/al gebruikt/);
  } finally { await guest.close(); }
});
