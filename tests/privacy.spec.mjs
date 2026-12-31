import { test, expect } from "@playwright/test";

const base = process.env.TEST_ORIGIN || "http://127.0.0.1:3000";
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] }, reducedMotion: "reduce" });
const btn = (scope, name) => scope.getByRole("button", { name, exact: true });
async function links(scope) {
  for (const path of ["privacy", "terms"]) {
    const anchor = scope.locator('a[href="/' + path + '"]');
    await expect(anchor).toBeVisible();
    await expect(anchor).toHaveAttribute("rel", "noopener noreferrer");
    await expect(anchor).toHaveAccessibleName(/opens in a new tab/);
  }
}

for (const [width, colorScheme] of [
  [1280, "light"],
  [320, "dark"],
]) {
  test("draft pages and keyboard navigation " + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 740 });
    await page.emulateMedia({ colorScheme });
    const unexpected = [];
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.origin !== new URL(base).origin || url.pathname.startsWith("/api/"))
        unexpected.push(url.pathname);
    });
    await page.goto(base + "/privacy");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy Policy");
    await expect(page.getByText(/no self-service account deletion/)).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByText("Skip to content")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    await page.getByRole("link", { name: "Device location" }).click();
    await expect(page.locator("#location")).toBeFocused();
    for (const name of ["Privacy Policy", "Terms of Use"]) {
      await page.getByRole("navigation", { name: "Legal drafts" }).getByRole("link", { name }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
      await expect(page.getByText("Draft for review")).toBeVisible();
      await expect(page.locator("canvas")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.screenshot({ path: info.outputPath(name + ".png") });
    }
    expect(unexpected).toEqual([]);
  });
}

test("permission links preserve the map and never grant access", async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 780 });
  await page.addInitScript(() => {
    window.attempts = 0;
    const deny = () => {
      window.attempts++;
      throw Error("Unexpected location request");
    };
    Object.defineProperty(navigator, "geolocation", {
      value: { getCurrentPosition: deny, watchPosition: deny },
    });
  });
  await page.goto(base);
  const card = page.getByRole("complementary", { name: "Map data notice" });
  await links(card);
  await expect(page.getByRole("combobox")).toHaveAccessibleDescription(/Geoapify/);
  await page.locator("canvas").waitFor();
  await page.screenshot({ path: info.outputPath("notice.png") });
  await btn(page, "Dismiss map notice").click();
  await btn(page, "Locate me").click();
  const dialog = page.getByRole("dialog");
  await links(dialog);
  await expect(dialog).toHaveAccessibleDescription(/revoke access/);
  const pending = page.waitForEvent("popup");
  await dialog.locator('a[href="/privacy"]').click();
  const popup = await pending;
  await expect(popup).toHaveURL(base + "/privacy");
  expect(await popup.evaluate(() => window.opener === null && document.referrer === "")).toBeTruthy();
  await popup.close();
  await btn(dialog, "Cancel").click();
  await expect(btn(page, "Locate me")).toBeFocused();
  for (const name of ["Sign in or view account", "Saved places", "Nearby places", "Find nearby experts"]) {
    await btn(page, name).click();
    await links(dialog);
    if (name === "Sign in or view account") {
      await dialog.getByText("Create an account", { exact: true }).click();
      await expect(dialog).toContainText("password hash");
      await expect(dialog).toContainText("Account deletion");
    }
    if (name === "Nearby places") {
      await dialog.getByLabel("Search around").selectOption("device");
      await expect(btn(dialog, "Use location and search")).toHaveAccessibleDescription(/one-time.*Geoapify/);
    }
    await page.keyboard.press("Escape");
  }
  expect(await page.evaluate(() => window.attempts)).toBe(0);
  await expect(page.locator("canvas")).toHaveCount(1);
});
