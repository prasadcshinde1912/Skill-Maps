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
