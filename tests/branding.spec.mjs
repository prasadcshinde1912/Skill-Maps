import { test, expect } from "@playwright/test";

const base = process.env.TEST_ORIGIN || "http://127.0.0.1:3000";
const shape = [
  "M25 23 104 54 72 65 58 105 44 62Z",
  "M25 23 104 54 44 62Z",
];
const light = ["rgb(32, 79, 229)", "rgb(20, 33, 59)"];
const dark = ["rgb(118, 156, 255)", "rgb(227, 235, 255)"];
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"], executablePath: process.env.TEST_CHROMIUM_PATH || undefined }, reducedMotion: "reduce" });

async function assertMark(scope, colors) {
  const mark = scope.locator("svg.skillmap-brand-mark");
  await expect(mark).toBeVisible();
  await expect(mark).toHaveAttribute("aria-hidden", "true");
  await expect(mark).toHaveAttribute("focusable", "false");
  expect(await mark.locator("path").evaluateAll(paths => paths.map(p => p.getAttribute("d")))).toEqual(shape);
  expect(await mark.locator("path").evaluateAll(paths => paths.map(p => getComputedStyle(p).fill))).toEqual(colors);
  const box = await mark.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(22);
  expect(box.height).toBeGreaterThanOrEqual(22);
}

for (const [width, height] of [[1280, 780], [375, 740]]) {
  test("Northbound brand works across map, guest auth and legal pages at " + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: "light" });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === new URL(base).origin) return route.continue();
      if (url.origin === "https://tiles.openfreemap.org" && url.pathname.startsWith("/styles/")) {
        return route.fulfill({ json: { version: 8, sources: {}, layers: [
          { id: "background", type: "background", paint: { "background-color": url.pathname.endsWith("dark") ? "#191d24" : "#e6edf4" } },
        ] } });
      }
      return route.abort(); // Never request live map tiles, geocoding or other provider services.
    });
    await page.goto(base);
    const brand = page.getByRole("button", { name: /SkillMap.*Return to starting region/ });
    await assertMark(brand, light);
    await expect(page.locator("canvas")).toBeVisible();
    const notice = page.getByRole("button", { name: "Dismiss map notice", exact: true });
    if (await notice.isVisible()) await notice.click();
    await page.screenshot({ path: info.outputPath("light.png") });
    await page.getByRole("button", { name: "Dark map", exact: true }).click();
    await expect(page.locator("main[data-theme=dark]")).toBeVisible();
    await assertMark(brand, dark);
    await page.screenshot({ path: info.outputPath("dark.png") });
    await page.getByRole("button", { name: "Sign in or view account" }).click();
    const dialog = page.getByRole("dialog");
    await assertMark(dialog, dark);
    await expect(dialog.getByText(/aren’t configured/)).toBeVisible();
    await expect(dialog.getByLabel("Email address")).toBeDisabled();
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const path of ["privacy", "terms"]) {
        await page.goto(base + "/" + path);
        await assertMark(page.getByRole("link", { name: "SkillMap", exact: true }), scheme === "light" ? light : dark);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      }
    }
    const favicon = page.locator('link[rel="icon"]');
    const href = await favicon.getAttribute("href");
    expect(href).toContain("/icon.svg");
    const response = await page.request.get(new URL(href, base).href);
    expect(response.ok()).toBeTruthy();
    const icon = await response.text();
    for (const p of shape) expect(icon).toContain(p);
  });
}
