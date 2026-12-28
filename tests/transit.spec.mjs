import { test, expect } from "@playwright/test";
const base = process.env.TEST_ORIGIN || "http://127.0.0.1:3000";
test.use({
  launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  hasTouch: true,
  reducedMotion: "reduce",
});
for (const width of [1280, 375])
  test("Pune coverage, auto fares and route comparison " + width, async ({ page }) => {
    test.setTimeout(80000);
    await page.setViewportSize({ width, height: 760 });
    await page.clock.setFixedTime(new Date("2026-12-28T02:30:00Z"));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const schedules = [];
    page.on("request", (req) => {
      if (req.url().includes("/transit/")) schedules.push(req.url());
    });
    const requests = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/navigation", (r) => {
      const q = r.request().postDataJSON();
      requests.push(q);
      return r.fulfill({
        json: {
          time: 1800,
          distance: 18000,
          geometry: { type: "MultiLineString", coordinates: [[q.from, q.to]] },
        },
      });
    });
    await page.goto(base);
    await expect(page.locator(".messages")).toBeEmpty({ timeout: 25000 });
    await button("Directions").tap();
    await button("Bus").tap();
    const fill = async (label, value) => {
      const input = page.getByLabel(label, { exact: true });
      await input.fill(value);
      await input.press("Enter");
    };
    await fill("Starting point", "18.624249,73.851646");
    await fill("Destination", "18.52647,73.872667");
    const panel = page.locator(".transit");
    await expect(panel).toContainText("Bus schedule unavailable pending redistribution review");
    await expect(panel.locator(".journey")).toHaveCount(0);
    await button("Metro").tap();
    await expect(panel).toContainText("Metro schedule unavailable pending redistribution review");
    await expect(panel.locator(".journey")).toHaveCount(0);
    expect(requests.length).toBe(0);
    await button("Compare").tap();
    await expect(panel).toContainText("Auto Rickshaw");
    await expect(panel.locator(".journey").first()).toContainText("Auto Rickshaw");
    await button("Cheapest").tap();
    await expect(panel.locator(".journey").first()).toContainText("Auto Rickshaw");
    expect(schedules).toEqual([]);
    await button("Auto Rickshaw").tap();
    await expect(panel).toContainText("~₹360");
    await page.getByLabel("Local departure").fill("2026-12-28T01:00");
    await button("Plan").tap();
    await expect(panel).toContainText("~₹450");
    expect(requests.map((q) => q.mode)).toEqual(["drive"]);
    await button("Dark map").tap();
    await expect(page.locator("canvas")).toHaveCount(1);
    expect(
      await page.locator(".planner").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBeTruthy();
    await button("Walk").click();
    await expect(button("Start navigation")).toBeVisible();
    expect(errors).toEqual([]);
  });

test("restricted schedules and unavailable auto stay honest", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2028-01-02T09:00:00Z"));
  await page.goto(base);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Directions").click();
  await button("Compare").click();
  for (const [label, point] of [
    ["Starting point", "18.624249,73.851646"],
    ["Destination", "18.52976,73.87241"],
  ]) {
    const input = page.getByLabel(label, { exact: true });
    await input.fill(point);
    await input.press("Enter");
  }
  const panel = page.locator(".transit");
  await expect(panel).toContainText("Bus schedule unavailable pending redistribution review");
  await expect(panel).toContainText("Metro schedule unavailable pending redistribution review");
  await expect(panel).toContainText("Auto Rickshaw unavailable");
  await expect(panel.locator(".journey")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Railway enquiry/ })).toHaveAttribute(
    "href",
    /^https:\/\/www.indianrail.gov.in\//,
  );
});

test("Helsinki selects only the HSL ferry shard and never pretends to be live", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.clock.setFixedTime(new Date("2026-12-28T06:00:00Z"));
  const urls = [];
  page.on("request", (req) => {
    if (/\/transit\/.*json|api\/navigation|realtime.hsl/.test(req.url())) urls.push(req.url());
  });
  await page.goto(base);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Directions").tap();
  await button("Ferry").tap();
  const set = async (label, value) => {
    const input = page.getByLabel(label, { exact: true });
    await input.fill(value);
    await input.press("Enter");
  };
  await set("Starting point", "60.167248,24.955786");
  await set("Destination", "60.149269,24.98389");
  const panel = page.locator(".transit");
  await expect(panel).toContainText("Ferry 19");
  await expect(panel).toContainText("Europe/Helsinki");
  await expect(panel).toContainText("No live arrivals");
  await expect(panel).toContainText("08:20");
  await expect(panel).toContainText("€");
  await expect(button("Auto Rickshaw")).toHaveCount(0);
  await expect(page.getByLabel("Local departure")).toHaveValue("2026-12-28T08:00");
  await page.screenshot({ path: "test-results/transit-finland.png" });
  await panel.locator(".ride summary").first().click();
  await expect(panel.locator(".ride li").first()).toContainText("Kauppatori");
  await button("View on map").tap();
  await page.getByText(/Show trip/).tap();
  await page.getByLabel("Local departure").fill("2028-01-02T09:00");
  await button("Plan").tap();
  await expect(panel).toContainText("Ferry schedule unavailable for this date");
  await set("Destination", "18.52,73.85");
  await expect(page.getByText(/No registered transit coverage/)).toBeVisible();
  expect(urls).toHaveLength(1);
  expect(urls[0]).toContain("hsl-ferry");
});

test("local transit snapshots are inaccessible over HTTP", async ({ request }) => {
  for (const mode of ["bus", "metro"]) {
    for (const path of [
      "/transit/" + mode + "-47d5d201.json",
      "/.private/transit/" + mode + "-47d5d201.json",
      "/.private/transit/" + mode + ".zip",
    ]) {
      expect((await request.get(base + path)).status(), path).toBe(404);
    }
  }
});
