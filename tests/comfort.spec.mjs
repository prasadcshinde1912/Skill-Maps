import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const base = process.env.TEST_ORIGIN || "http://127.0.0.1:3000";
test.use({
  launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  hasTouch: true,
  reducedMotion: "reduce",
});
test.setTimeout(60000);
const button = (page, name) => page.getByRole("button", { name });
const from = [73.85, 18.52],
  to = [73.86, 18.52];
// Synthetic parallel options with no provider calls. The last case uses the shipped road snapshot.
const paths = [
  [from, to],
  [from, [73.855, 18.522], to],
  [from, [73.855, 18.518], to],
];
const extract = {
  snapshot: "2026-12-30T00:00:00Z",
  ways: paths.map((line, i) => ({
    line,
    id: i + 1,
    name: "Test section " + (i + 1),
    highway: "secondary",
    surface: "asphalt",
    smoothness: ["bad", "excellent", "good"][i],
    edited: "2026-11-01",
  })),
};
const reply = (line, time) => ({
  geometry: { type: "MultiLineString", coordinates: [line] },
  time,
  distance: 1100,
});
async function prepare(page, start = from, end = to) {
  await page.goto(base);
  await expect(page.locator(".messages")).toBeEmpty({ timeout: 25000 });
  const input = page.getByRole("combobox");
  await input.fill(end[1] + "," + end[0]);
  await input.press("Enter");
  await page.locator(".place-info .accent").tap();
  const origin = page.getByLabel("Starting point", { exact: true });
  await origin.fill(start[1] + "," + start[0]);
  await origin.press("Enter");
  await expect(button(page, /Compare comfort routes/)).toBeVisible();
}

for (const width of [1280, 375]) {
  test("Comfort choices, reports and guidance handoff " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    const requests = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      window.watchCount = 0;
      Object.defineProperty(navigator, "geolocation", {
        value: {
          watchPosition(fn) {
            window.watchCount++;
            window.emitFix = fn;
            return 7;
          },
          clearWatch() {
            window.watchCount--;
          },
        },
      });
    });
    await page.route("**/comfort/*.json", (r) => r.fulfill({ json: extract }));
    await page.route("**/api/navigation", async (r) => {
      const q = r.request().postDataJSON();
      requests.push(q);
      const i = [undefined, "short", "less_maneuvers"].indexOf(q.optimization);
      await r.fulfill({ json: reply(paths[i], [300, 450, 330][i]) });
    });
    await prepare(page);
    if (width === 375) await button(page, "Dark map").tap();
    expect(requests).toHaveLength(1);
    await button(page, /Compare comfort routes/).tap();
    await expect(button(page, /Smoothest/)).toBeEnabled();
    expect(requests.map((q) => q.optimization)).toEqual([undefined, "short", "less_maneuvers"]);
    await button(page, /Balanced/).tap();
    await expect(page.locator(".comfort")).toContainText("+30 s vs fastest");
    await button(page, /Smoothest/).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".comfort")).toContainText("+2 min 30 s vs fastest");
    await expect(page.locator(".comfort")).toContainText("excellent");
    await expect(page.locator(".comfort")).toContainText("snapshot 2026-12-30");
    await expect(page.locator("canvas")).toHaveCount(1);
    expect(await page.locator(".planner").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
    await expect(page.locator(".messages")).toBeEmpty({ timeout: 25000 });
    await page.screenshot({ path: "test-results/comfort-" + width + ".png" });
    await button(page, "Map view").tap();
    await expect(page.getByLabel("Starting point", { exact: true })).toBeHidden();
    await expect(button(page, "Start navigation")).toBeInViewport();
    expect(await page.locator(".planner").evaluate((el) => el.clientHeight)).toBeLessThan(350);
    await button(page, /Fastest/).tap();
    await expect(page.locator(".comfort")).toContainText("Lowest ETA returned");
    await button(page, /Smoothest/).tap();
    await page.screenshot({ path: "test-results/comfort-map-" + width + ".png" });
    await button(page, "Road details").tap();
    await page.getByText(/Road report · simulation/).tap();
    await button(page, "Pothole").tap();
    await expect(page.locator(".comfort")).toContainText("Unverified · Pothole");
    await page.getByLabel("Simulated account").selectOption("B");
    await expect(page.locator(".comfort")).not.toContainText("Unverified");
    await button(page, "Rough road").tap();
    const reports = await page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith("skillmap.demo.road."))
        .map((k) => JSON.parse(localStorage[k])[0]),
    );
    expect(reports).toHaveLength(2);
    for (const report of reports) expect(Object.keys(report).sort()).toEqual(["at", "issue", "way"]);
    await button(page, "Remove").tap();
    await page.getByLabel("Simulated account").selectOption("A");
    await expect(page.locator(".comfort")).toContainText("Unverified · Pothole");
    await button(page, "Clear Demo A reports").tap();
    await expect(page.locator(".comfort")).not.toContainText("Unverified");
    expect(requests).toHaveLength(3);
    await button(page, "Start navigation").tap();
    await expect(page.getByRole("dialog")).toContainText("Geoapify");
    expect(await page.evaluate(() => window.watchCount)).toBe(0);
    await button(page, "Start guidance").tap();
    await expect.poll(() => page.evaluate(() => window.watchCount)).toBe(1);
    await page.evaluate(() =>
      window.emitFix({
        timestamp: Date.now(),
        coords: { longitude: 73.85, latitude: 18.52, accuracy: 5, heading: null, speed: null },
      }),
    );
    await expect.poll(() => requests.length).toBe(4);
    expect(requests.at(-1).optimization).toBe("short");
    await button(page, "End navigation").tap();
    await expect.poll(() => page.evaluate(() => window.watchCount)).toBe(0);
    expect(errors).toEqual([]);
  });
}

test("Shipped ITI Road tags, duplicate geometry and cancellation", async ({ page }) => {
  const data = JSON.parse(readFileSync("public/comfort/pune-20261230.json", "utf8"));
  const line = data.ways.find((w) => w.id === 22841893).line;
  const requests = [];
  let release;
  const paused = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/api/navigation", async (r) => {
    const q = r.request().postDataJSON();
    requests.push(q);
    if (requests.length === 2) await paused;
    await r.fulfill({ json: reply(line, 300) });
  });
  await prepare(page, line[0], line.at(-1));
  await button(page, /Compare comfort routes/).click();
  await expect.poll(() => requests.length).toBe(2);
  await button(page, /Cancel comparison/).click();
  release();
  await button(page, "Cycle").click();
  await expect(button(page, /Compare comfort routes/)).toBeVisible();
  await button(page, /Compare comfort routes/).click();
  await expect(page.locator(".comfort")).toContainText("Only one distinct route");
  await expect(page.locator(".comfort")).toContainText("intermediate");
  await expect(page.locator(".comfort")).toContainText("asphalt");
  await expect(button(page, /Smoothest/)).toBeDisabled();
  expect(requests.map((q) => q.optimization)).toEqual([undefined, "short", undefined, "short"]);
});

test("Missing data and throttling retain the route with no quality claims", async ({ page }) => {
  let calls = 0;
  await page.route("**/comfort/*.json", (r) => r.fulfill({ json: {} }));
  await page.route("**/api/navigation", (r) => {
    calls++;
    return calls === 1 ? r.fulfill({ json: reply(paths[0], 300) }) : r.fulfill({ status: 429, json: {} });
  });
  await prepare(page);
  await button(page, /Compare comfort routes/).click();
  await expect(page.locator(".comfort")).toContainText("Request limit reached");
  await expect(page.locator(".comfort")).toContainText("Road quality unknown");
  await expect(button(page, /Balanced/)).toBeDisabled();
  await expect(button(page, "Start navigation")).toBeEnabled();
  expect(calls).toBe(2);
});

test("Worldwide walking previews retain ETA differences without a road sample", async ({ page }) => {
  const downloads = [];
  page.on("request", (request) => {
    if (request.url().includes("/comfort/")) downloads.push(request.url());
  });
  await page.route("**/api/navigation", (r) => {
    const { from, to, optimization } = r.request().postDataJSON();
    return r.fulfill({
      json: optimization ? reply([from, [2.325, 48.802], to], 340) : reply([from, to], 300),
    });
  });
  await prepare(page, [2.32, 48.8], [2.33, 48.8]);
  await button(page, "Walk").tap();
  await button(page, /Compare comfort routes/).tap();
  await expect(page.locator(".comfort")).toContainText("Outside sample. Road quality unknown.");
  await expect(button(page, /Smoothest/)).toBeDisabled();
  await page.getByLabel("Preview route").selectOption("1");
  await expect(page.locator(".comfort")).toContainText("+40 s vs fastest");
  expect(downloads).toEqual([]);
});
