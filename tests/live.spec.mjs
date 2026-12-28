import { test, expect } from "@playwright/test";
const origin = process.env.TEST_ORIGIN || "http://127.0.0.1:3000";
test.use({
  launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  hasTouch: true,
  reducedMotion: "reduce",
  viewport: { width: 375, height: 760 },
});
const start = Date.UTC(2026, 1, 1, 10);
const button = (page, name) => page.getByRole("button", { name, exact: true });
const position = (page, x = 0, y = 0, accuracy = 6, heading = null, age = 0) =>
  page.evaluate(
    ([x, y, accuracy, heading, age]) => {
      window.gps.success({
        timestamp: Date.now() - age,
        coords: {
          longitude: 73.85 + x / 1000,
          latitude: 18.52 + y / 1000,
          accuracy,
          heading,
          speed: heading === null ? null : 2,
        },
      });
    },
    [x, y, accuracy, heading, age],
  );
const tick = (page, sec) => page.clock.setFixedTime(start + sec * 1000);
const route = {
  distance: 216,
  time: 110,
  geometry: {
    type: "MultiLineString",
    coordinates: [
      [
        [73.85, 18.52],
        [73.851, 18.52],
        [73.851, 18.521],
      ],
    ],
  },
  steps: [
    {
      from_index: 0,
      to_index: 1,
      distance: 105,
      time: 50,
      instruction: { type: "StartAt", text: "Head east." },
    },
    {
      from_index: 1,
      to_index: 2,
      distance: 111,
      time: 60,
      instruction: { type: "Left", text: "Turn left." },
    },
    {
      from_index: 2,
      to_index: 2,
      distance: 0,
      time: 0,
      instruction: { type: "DestinationReached", text: "Destination reached." },
    },
  ],
};
test.beforeEach(async ({ page }) => {
  await tick(page, 0);
  await page.addInitScript(() => {
    window.gps = { started: 0, cleared: 0 };
    Object.defineProperty(navigator, "geolocation", {
      value: {
        watchPosition(success, fail) {
          Object.assign(window.gps, { success, fail });
          window.gps.started++;
          return 0;
        },
        clearWatch(id) {
          if (id === 0) window.gps.cleared++;
        },
      },
    });
  });
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.aborts = 0;
    window.fetch = (path, init) => {
      if (path === "/api/navigation") init?.signal?.addEventListener("abort", () => window.aborts++);
      return original(path, init);
    };
  });
  await page.goto(origin);
  await expect(page.locator("canvas")).toHaveCount(1);
});
async function begin(page, mode = "Walk") {
  const input = page.getByRole("combobox");
  await input.fill("18.521, 73.851");
  await input.press("Enter");
  await page.locator(".place-info .accent").click();
  await button(page, mode).click();
  await button(page, "Start navigation").click();
  await expect(page.getByRole("dialog")).toContainText("Geoapify");
  expect(await page.evaluate(() => window.gps.started)).toBe(0);
  await button(page, "Start guidance").click();
  await expect.poll(() => page.evaluate(() => window.gps.started)).toBe(1);
}
async function locate(page) {
  await button(page, "Locate me").click();
  await button(page, "Start live location").click();
  await expect(page.locator(".live-panel")).toBeVisible();
}
test("foreground location, genuine heading, weak and stale fixes, explicit stop and permission denial", async ({
  page,
}) => {
  let requests = 0;
  await page.route("**/api/navigation", (r) => {
    requests++;
    return r.abort();
  });
  await locate(page);
  await position(page, 0, 0, 8, null, 20000);
  await expect(page.getByText(/Stale location/)).toBeVisible();
  await position(page, 0, 0, 95);
  await expect(page.getByText(/Weak accuracy/)).toBeVisible();
  await tick(page, 1);
  await position(page, 0, 0, 5, 90);
  await expect(page.locator(".position.heading")).toBeVisible();
  await button(page, "Pause follow").click();
  await tick(page, 2);
  await position(page, 0.4);
  await expect(page.locator(".position.heading")).toHaveCount(0);
  await button(page, "Recenter").click();
  await button(page, "Stop").click();
  await tick(page, 3);
  await position(page, 0.5);
  await expect(page.locator(".position")).toHaveCount(0);
  expect(await page.evaluate(() => window.gps.cleared)).toBe(1);
  await locate(page);
  await page.evaluate(() => window.gps.fail({ code: 1 }));
  await expect(page.getByText(/Location blocked/)).toBeVisible();
  expect(await page.evaluate(() => window.gps.cleared)).toBe(2);
  expect(requests).toBe(0);
});
test("mobile walking guidance tracks steps and confirms arrival without polling", async ({ page }) => {
  const calls = [];
  await page.route("**/api/navigation", (r) => {
    calls.push(r.request().postDataJSON());
    return r.fulfill({ json: route });
  });
  await begin(page);
  await position(page, 0, 0, 80);
  await expect(page.getByText(/Weak accuracy/)).toBeVisible();
  expect(calls.length).toBe(0);
  await tick(page, 1);
  await position(page);
  await expect(page.locator(".maneuver")).toContainText("Head east.");
  await expect(page.locator(".live-stats")).toContainText("ETA");
  await tick(page, 3);
  await position(page, 0.5);
  expect(await page.locator("progress").evaluate((e) => e.value)).toBeGreaterThan(0.2);
  await expect(page.locator(".messages")).toBeEmpty({ timeout: 25000 });
  await page.screenshot({ path: "test-results/gps-mobile.png" });
  await page.setViewportSize({ width: 320, height: 568 });
  const control = await button(page, "End navigation").boundingBox();
  expect(control.x + control.width).toBeLessThanOrEqual(320);
  expect(await page.locator(".live-panel").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
  await tick(page, 5);
  await position(page, 1, 0.35);
  await expect(page.locator(".maneuver")).toContainText("Turn left.");
  await tick(page, 8);
  await position(page, 1, 1);
  expect(await page.evaluate(() => window.gps.cleared)).toBe(0);
  await tick(page, 11);
  await position(page, 1, 1);
  await expect(page.getByText(/Reached the route end/)).toBeVisible();
  expect(await page.evaluate(() => window.gps.cleared)).toBe(1);
  expect(calls).toEqual([{ action: "route", mode: "walk", from: [73.85, 18.52], to: [73.851, 18.521] }]);
  await button(page, "End navigation").click();
  await expect(page.locator(".maplibregl-marker")).toHaveCount(0);
});
test("sustained off-route samples, cooldown and hard session budget", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/navigation", (r) => {
    calls++;
    return r.fulfill({ json: route });
  });
  await begin(page, "Cycle");
  await position(page);
  await expect(page.locator(".maneuver")).toBeVisible();
  for (const sec of [1, 6, 12, 17, 28, 40, 50]) {
    await tick(page, sec);
    await position(page, 0, sec === 12 ? 0 : 1);
  }
  expect(calls).toBe(1);
  for (const sec of [61, 121, 181, 241]) {
    for (const t of [sec - 10, sec - 5, sec]) {
      await tick(page, t);
      await position(page, 0, 1);
    }
    if (sec <= 181) await expect.poll(() => calls).toBe(1 + Math.floor(sec / 60));
  }
  await expect(page.getByText(/request limit reached/)).toBeVisible();
  expect(calls).toBe(4);
  await button(page, "End navigation").click();
});
test("failed route pauses automatic requests, page hide cancels retry and ignores late fixes", async ({
  page,
}) => {
  let attempts = 0,
    release;
  const delayed = new Promise((r) => {
    release = r;
  });
  await page.route("**/api/navigation", async (r) => {
    if (++attempts === 1) return r.abort();
    await delayed;
    return r.fulfill({ json: route });
  });
  await begin(page, "Drive");
  await position(page);
  await expect(button(page, "Retry route")).toBeVisible();
  await tick(page, 2);
  await position(page, 0.2);
  expect(attempts).toBe(1);
  await button(page, "Retry route").click();
  await expect.poll(() => attempts).toBe(2);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect.poll(() => page.evaluate(() => window.aborts)).toBeGreaterThan(0);
  release();
  await expect(page.locator(".live-panel")).toHaveCount(0);
  await tick(page, 4);
  await position(page, 1);
  await expect(page.locator(".position")).toHaveCount(0);
  expect(await page.evaluate(() => window.gps.cleared)).toBe(1);
});
test("desktop live location stops on session invalidation and hidden tabs", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const event of ["skillmap-session", "visibilitychange"]) {
    await locate(page);
    await position(page);
    await page.evaluate((event) => {
      if (event === "visibilitychange") {
        Object.defineProperty(document, "hidden", { value: true, configurable: true });
        document.dispatchEvent(new Event(event));
      } else window.dispatchEvent(new Event(event));
    }, event);
    await expect(page.locator(".position")).toHaveCount(0);
    await expect(page.locator(".live-panel")).toHaveCount(0);
  }
  expect(await page.evaluate(() => window.gps.cleared)).toBe(2);
});
test("Favorite destination requires explicit consent and cancels an in-flight route on End", async ({
  page,
}) => {
  let calls = 0,
    release;
  const delayed = new Promise((r) => {
    release = r;
  });
  await page.route("**/api/favorites", (r) =>
    r.fulfill({
      json: {
        stamp: "test",
        expiresAt: new Date(start + 600000).toISOString(),
        places: [{ id: "fixture", point: [73.851, 18.521], name: "Test pin", address: "Synthetic" }],
      },
    }),
  );
  await page.route("**/api/navigation", async (r) => {
    calls++;
    await delayed;
    return r.fulfill({ json: route });
  });
  await button(page, "Saved places").click();
  await page.getByRole("dialog").getByText("Directions").click();
  await button(page, "Start navigation").click();
  await expect(page.getByRole("dialog")).toContainText("Test pin");
  expect(calls).toBe(0);
  await button(page, "Start guidance").click();
  await position(page);
  await expect.poll(() => calls).toBe(1);
  await button(page, "End navigation").click();
  await expect.poll(() => page.evaluate(() => window.aborts)).toBe(1);
  release();
  await expect(page.locator(".live-panel")).toHaveCount(0);
  await expect(page.locator(".maplibregl-marker")).toHaveCount(0);
  expect(await page.evaluate(() => window.gps.cleared)).toBe(1);
});
