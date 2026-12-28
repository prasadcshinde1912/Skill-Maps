import { test, expect } from "@playwright/test";
const base = process.env.TEST_ORIGIN || "http://127.0.0.1:3000";
test.use({
  launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  reducedMotion: "reduce",
  hasTouch: true,
});
test("unconfigured server keeps coordinates available", async ({ page }) => {
  await page.goto(base);
  const input = page.getByRole("combobox");
  await input.fill("Pune");
  await input.press("Enter");
  await expect(page.getByText(/Geoapify isn’t configured/)).toBeVisible();
  await input.fill("18.52,73.85");
  await input.press("Enter");
  await expect(page.getByText("Selected point")).toBeVisible();
});
for (const width of [1280, 375])
  test("search, directions and route replacement " + width, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width, height: 760 });
    const errors = [],
      requests = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const start = [73.83, 18.51],
      end = [73.87, 18.54];
    await page.route("**/api/navigation", async (handler) => {
      const q = handler.request().postDataJSON();
      requests.push(q);
      if (q.action === "route") {
        if (q.mode === "bicycle") return handler.fulfill({ status: 404, json: { error: "missing" } });
        return handler.fulfill({
          json: {
            time: q.mode === "walk" ? 1200 : 600,
            distance: 5500,
            geometry: { type: "MultiLineString", coordinates: [[q.from, [73.85, 18.53], q.to]] },
          },
        });
      }
      if (q.text === "old") await new Promise((resolve) => setTimeout(resolve, 850));
      return handler.fulfill({
        json: {
          results: [
            { name: q.text + " Station", address: "Pune, India", point: q.text === "East" ? end : start },
          ],
        },
      });
    });
    await page.goto(base);
    await expect(page.locator(".messages")).toBeEmpty({ timeout: 25000 });
    const input = page.getByRole("combobox");
    await input.fill("old");
    await expect.poll(() => requests.length).toBe(1);
    await input.fill("East");
    await expect(page.getByRole("option")).toContainText("East Station");
    await page.waitForTimeout(550);
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(page.getByText("East Station")).toBeVisible();
    await page.locator(".place-info button.accent").click();
    const origin = page.getByLabel("Starting point", { exact: true });
    await origin.fill("West");
    await origin.press("Enter");
    await page.getByRole("option").tap();
    await expect(page.getByText(/10 min · 5.5 km/)).toBeVisible();
    await expect(page.locator(".maplibregl-marker")).toHaveCount(2);
    await page.getByLabel("Walk", { exact: true }).click();
    await expect(page.getByText(/20 min · 5.5 km/)).toBeVisible();
    await page.getByLabel("Swap locations").click();
    await expect.poll(() => requests.at(-1).from).toEqual(end);
    await page.getByLabel("Dark map").click();
    await expect(page.locator(".messages")).toBeEmpty({ timeout: 25000 });
    await expect(page.locator("canvas")).toHaveCount(1);
    await page.screenshot({ path: "test-results/route-" + width + ".png" });
    await page.getByLabel("Cycle", { exact: true }).click();
    await expect(page.getByText(/No route found/)).toBeVisible();
    await expect(page.getByText(/5.5 km/)).toHaveCount(0);
    await page.getByLabel("Close directions").click();
    await expect(page.locator(".maplibregl-marker")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

test("no-match guidance and approximate full addresses survive keyboard selection", async ({ page }) => {
  const address = "19, Example Street, Central District, Pune - 411001, Maharashtra, India";
  await page.setViewportSize({ width: 375, height: 740 });
  await page.route("**/api/navigation", (handler) =>
    handler.fulfill({
      json: {
        results:
          handler.request().postDataJSON().text === "unknown"
            ? []
            : [{ name: "Example College", address, approximate: true, point: [73.85, 18.52] }],
      },
    }),
  );
  await page.goto(base);
  const input = page.getByRole("combobox");
  await input.fill("unknown");
  await expect(page.getByText(/No matching place found. Try a more specific/)).toBeVisible();
  await expect(page.getByRole("option")).toHaveCount(0);
  await input.fill("Example collage");
  const option = page.getByRole("option");
  await expect(option).toContainText("Approximate match");
  await expect(option).toContainText(address);
  expect(await option.locator("small").evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBeTruthy();
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(page.locator(".place-info")).toContainText("Approximate match");
  await expect(page.locator(".place-info")).toContainText(address);
});

for (const width of [1280, 375])
  test("local DIGIPIN and manual confirmation before routing " + width, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width, height: 760 });
    const requests = [];
    await page.route("**/api/navigation", (handler) => {
      const q = handler.request().postDataJSON();
      requests.push(q);
      return handler.fulfill({
        json:
          q.action === "route"
            ? {
                time: 60,
                distance: 500,
                geometry: { type: "MultiLineString", coordinates: [[q.from, q.to]] },
              }
            : {
                results: [
                  {
                    name: "Central area",
                    address: "Synthetic District",
                    point: [77.21, 28.62],
                    precision: "area",
                    approximate: true,
                  },
                ],
              },
      });
    });
    await page.goto(base);
    await expect(page.locator(".messages")).toBeEmpty({ timeout: 25000 });
    const input = page.getByRole("combobox");
    await input.fill("39J49LL8T0");
    await expect(page.getByText(/Invalid DIGIPIN/)).toBeVisible();
    await input.fill("39J 49L L8T4");
    await expect(page.getByRole("option")).toContainText("Grid center");
    await input.press("ArrowDown");
    await input.press("Enter");
    const confirm = page.getByRole("button", { name: "Use this pin" });
    await expect(confirm).toBeVisible();
    await expect(page.getByLabel("Save to Favorites")).toHaveCount(0);
    await page.getByLabel("Cancel pin review").click();
    await expect(page.locator(".maplibregl-marker")).toHaveCount(0);
    await input.fill("39J49LL8T4");
    await input.press("Enter");
    await confirm.tap();
    await expect(page.getByLabel("Save to Favorites")).toBeVisible();
    await page.locator(".place-info .accent").click();
    expect(requests).toEqual([]);
    await page.getByLabel("Starting point", { exact: true }).fill("Plot 99999, Synthetic District");
    await page.getByRole("option", { name: /Approximate locality/ }).tap();
    await expect(page.locator(".review")).toContainText("Tap the map");
    await expect(page.locator(".maplibregl-marker")).toHaveCount(1);
    await expect(confirm).toHaveCount(0);
    await page.screenshot({ path: "test-results/area-" + width + ".png" });
    await page.locator("canvas").tap({ position: { x: Math.round(width * 0.48), y: 480 } });
    await expect(confirm).toBeVisible();
    await page.waitForTimeout(350);
    expect(requests.length).toBe(1);
    await confirm.tap();
    await expect(page.getByText(/1 min · 500 m/)).toBeVisible();
    expect(requests.at(-1).to).toEqual([77.213049, 28.622793]);
    expect(requests.at(-1).from).not.toEqual([77.21, 28.62]);
    await page.getByRole("button", { name: "Start navigation" }).click();
    await expect(page.getByRole("dialog")).toContainText("Geoapify");
    await expect(page.locator("canvas")).toHaveCount(1);
  });
