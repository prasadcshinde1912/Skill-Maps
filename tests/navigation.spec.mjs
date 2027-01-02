import { test, expect } from "@playwright/test";
const base = process.env.TEST_ORIGIN || "http://127.0.0.1:3000";
test.use({
  launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  reducedMotion: "reduce",
  hasTouch: true,
});
async function enableSuggestions(page) {
  await page.getByRole("button",{name:"Map privacy controls",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"Map privacy controls"});
  await dialog.getByRole("checkbox",{name:/Automatic search suggestions/}).check();
  await dialog.getByRole("button",{name:"Done",exact:true}).click();
}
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
    await enableSuggestions(page);
    const input = page.getByRole("combobox");
    await input.fill("old");
    await expect.poll(() => requests.length).toBe(1);
    await input.fill("East");
    await expect(page.getByRole("option").first()).toContainText("East Station");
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
  await input.press("Enter");
  await expect(page.getByText(/No matching place found. Try a more specific/)).toBeVisible();
  await expect(page.getByRole("option")).toHaveCount(0);
  await input.fill("Example collage");
  await input.press("Enter");
  const option = page.getByRole("option");
  await expect(option).toContainText("Approximate match");
  await expect(option).toContainText(address);
  expect(await option.locator("small").evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBeTruthy();
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(page.locator(".place-info")).toContainText("Approximate match");
  await expect(page.locator(".place-info")).toContainText(address);
  await expect(page.getByRole("button", { name: "Use this pin" })).toBeVisible();
  await expect(page.getByLabel("Save to Favorites")).toHaveCount(0);
  await page.getByRole("button", { name: "Use this pin" }).click();
  await expect(page.getByLabel("Save to Favorites")).toBeVisible();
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
    await page.getByLabel("Starting point", { exact: true }).press("Enter");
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

for (const width of [1280, 375])
  test(
    "nearby explicit search, pin, actions, one-shot location and cancellation " + width,
    async ({ page, context }) => {
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: 760 });
      await context.grantPermissions(["geolocation"]);
      await context.setGeolocation({ longitude: 73.8553, latitude: 18.5195, accuracy: 25 });
      const requests = [];
      const place = {
        name: "Sample Library",
        point: [73.854, 18.521],
        address: "Example Street, Pune",
        distance: 220,
      };
      await page.route("**/api/navigation", async (r) => {
        const q = r.request().postDataJSON();
        requests.push(q);
        if (q.radius === 5000) await new Promise((resolve) => setTimeout(resolve, 800));
        if (q.radius === 2000) return r.fulfill({ status: 429, json: {} });
        return r.fulfill({ json: { results: q.radius === 500 ? [] : [place] } });
      });
      await page.goto(base);
      await expect(page.locator(".messages")).toBeEmpty({ timeout: 25000 });
      const button = (name) => page.getByRole("button", { name, exact: true });
      const trigger = button("Nearby places"),
        search = button("Search nearby");
      await trigger.tap();
      const dialog = page.getByRole("dialog");
      const radius = dialog.getByLabel("Radius"),
        source = dialog.getByLabel("Search around");
      await expect(source.locator('option[value="pin"]')).toBeDisabled();
      await button("Libraries").tap();
      await radius.selectOption("500");
      expect(requests).toHaveLength(0);
      await search.tap();
      await expect(dialog).toContainText("No named places");
      expect(requests[0]).toEqual({
        action: "nearby",
        category: "Libraries",
        center: [expect.closeTo(73.8567, 4), expect.closeTo(18.5204, 4)],
        radius: 500,
      });
      await radius.selectOption("2000");
      await search.tap();
      await expect(dialog).toContainText("Request limit reached");
      await radius.selectOption("5000");
      await search.tap();
      await expect.poll(() => requests.length).toBe(3);
      await button("Cancel search").tap();
      await page.waitForTimeout(900);
      await expect(dialog).toContainText("Search cancelled");
      await expect(dialog).not.toContainText(place.name);
      await radius.selectOption("1000");
      await search.tap();
      await expect(dialog).toContainText("220 m");
      await expect(dialog).toContainText(place.address);
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
      await page.screenshot({ path: "test-results/nearby-" + width + ".png" });
      await button("Show Sample Library on map").tap();
      await expect(page.locator(".place-info")).toContainText(place.name);
      await expect(page.locator(".maplibregl-marker")).toHaveCount(1);
      await button("Zoom in").click();
      await trigger.click();
      await source.selectOption("pin");
      expect(requests.length).toBe(4);
      await search.click();
      await button("Directions to Sample Library").click();
      expect(requests.at(-1).center).toEqual(place.point);
      await expect(page.getByLabel("Destination", { exact: true })).toHaveValue(place.name);
      await button("Close directions").click();
      await trigger.tap();
      await source.selectOption("device");
      await expect(dialog).toContainText("Geoapify");
      expect(requests.length).toBe(5);
      await button("Use location and search").tap();
      await expect(dialog).toContainText("±25 m");
      expect(requests.at(-1).center).toEqual([73.8553, 18.5195]);
      await button("Save Sample Library to Favorites").tap();
      await expect(dialog).toContainText("Accounts aren’t configured");
      await page.keyboard.press("Escape");
      await trigger.click();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      expect(requests.length).toBe(6);
      await expect(page.locator("canvas")).toHaveCount(1);
    },
  );
test("nearby unconfigured and denied location do not invent results", async ({ page }) => {
  await page.goto(base);
  await expect(page.locator("canvas")).toHaveCount(1);
  await page.getByLabel("Nearby places", { exact: true }).click();
  await page.getByRole("button", { name: "Search nearby" }).click();
  await expect(page.getByRole("dialog")).toContainText("Geoapify isn’t configured");
  await page.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (_, fail) => fail({ code: 1 });
  });
  await page.getByLabel("Search around").selectOption("device");
  await page.getByText("Use location and search").click();
  await expect(page.getByRole("dialog")).toContainText("Location blocked");
});

test("nearby discards a late location fix after cancellation", async ({ page }) => {
  let sent = 0;
  await page.route("**/api/navigation", (route) => {
    sent++;
    return route.fulfill({ json: { results: [] } });
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(base);
  await expect(page.locator("canvas")).toHaveCount(1);
  await page.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (success) => {
      window.finishLocation = () =>
        success({ timestamp: Date.now(), coords: { longitude: 73.85, latitude: 18.52, accuracy: 5 } });
    };
  });
  await page.getByRole("button", { name: "Nearby places" }).tap();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".near-grid button")).toHaveCount(10);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
  await page.screenshot({ path: "test-results/nearby-categories.png" });
  await dialog.getByLabel("Search around").selectOption("device");
  await dialog.getByText("Use location and search").tap();
  await dialog.getByText("Cancel search").tap();
  await page.evaluate(() => window.finishLocation());
  await expect(dialog).toContainText("Search cancelled");
  await page.waitForTimeout(250);
  expect(sent).toBe(0);
});

for (const width of [1280, 375]) {
  test("debounced typing, multiline paste and changing route fields " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    const requests = [];
    await page.route("https://tiles.openfreemap.org/**", r => r.fulfill({
      json: { version: 8, sources: {}, layers: [{ id: "background", type: "background" }] },
    }));
    await page.route("**/api/navigation", async r => {
      const body = r.request().postDataJSON();
      requests.push(body);
      if (body.text === "Pune Rai") await page.waitForTimeout(1100);
      await r.fulfill({ json: { results: [
        { name: body.text, address: "Synthetic fixture", point: [0, 0] },
      ] } }).catch(() => {});
    });
    await page.goto(base);
    await page.locator("canvas").waitFor();
    const input = page.getByRole("combobox");
    const options = page.getByRole("option");
    await input.pressSequentially("Wadia Col", { delay: 35 });
    await expect(options.first()).toContainText("Wadia Col");
    await page.getByRole("button", { name: "Directions", exact: true }).click();
    const from = page.getByLabel("Starting point", { exact: true });
    const to = page.getByLabel("Destination", { exact: true });
    await from.fill("Pune Rai");
    await expect.poll(() => requests.length).toBe(2);
    await to.focus();
    await to.evaluate(el => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "350 Fifth Avenue,\r\nNew York");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    });
    await expect(to).toHaveValue("350 Fifth Avenue, New York");
    await expect(options).toContainText("350 Fifth Avenue, New York");
    await page.waitForTimeout(700);
    await expect(options).toContainText("350 Fifth Avenue, New York");
    await from.focus();
    await from.dispatchEvent("compositionstart");
    await from.evaluate(el => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      set.call(el, "とうきょう");
      el.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    });
    await page.waitForTimeout(550);
    expect(requests.length).toBe(3);
    await from.dispatchEvent("compositionend");
    await expect(options).toContainText("とうきょう");
    expect(requests).toEqual(["Wadia Col", "Pune Rai", "350 Fifth Avenue, New York", "とうきょう"]
      .map(text => ({ action: "autocomplete", text })));
    await from.press("ArrowDown");
    await from.press("Enter");
    await expect(from).toHaveValue("とうきょう");
    await expect(options).toHaveCount(0);
    await expect(page.locator("canvas")).toHaveCount(1);
  });
}

for (const width of [1280, 375]) {
  test("real local index merges with worldwide suggestions, survives provider failure " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    const calls = [], downloads = [];
    await page.addInitScript(() => {
      window.gpsCalls = 0;
      const unexpected = () => { window.gpsCalls++; };
      Object.defineProperty(navigator, "geolocation", { value: { getCurrentPosition: unexpected, watchPosition: unexpected } });
    });
    page.on("request", req => {
      if (new URL(req.url()).pathname.startsWith("/places/")) downloads.push(req.url());
    });
    await page.route("https://tiles.openfreemap.org/**", r => r.fulfill({
      json: { version: 8, sources: {}, layers: [{ id: "blank", type: "background" }] },
    }));
    let deliver;
    const wait = new Promise(resolve => { deliver = resolve; });
    await page.route("**/api/navigation", async route => {
      const body = route.request().postDataJSON();
      calls.push(body);
      if (body.text === "Pune Rai") {
        await wait;
        return route.fulfill({ json: { results: [
          { name: "Pune Railway fixture", address: "Provider fixture", point: [73.8,18.5] },
        ] } });
      }
      return route.fulfill({ status: 503, json: {} });
    });
    await page.goto(base);
    await page.locator("canvas").waitFor();
    const input = page.getByRole("combobox");
    await input.fill("Landge Wasti, Bhosari Pune");
    const area = page.getByRole("option", { name: /Bhosari.*Broader area only/ });
    await expect(area).toBeVisible();
    await expect(page.getByText(/temporarily unavailable/)).toBeVisible();
    await area.click();
    await expect(page.getByRole("button", { name: "Use this pin" })).toHaveCount(0);
    const source = page.getByRole("link", { name: /suggest a correction/ });
    await expect(source).toHaveAttribute("href", "https://www.openstreetmap.org/node/1226551292");
    await expect(source).toHaveAttribute("rel", "noopener noreferrer");
    await page.getByRole("button", { name: "Cancel pin review" }).click();
    await page.getByRole("button", { name: "Directions", exact: true }).click();
    const from = page.getByLabel("Starting point", { exact: true });
    const to = page.getByLabel("Destination", { exact: true });
    await from.fill("Pune Rai");
    await expect(page.getByRole("option").first()).toContainText("Pune Railway Station");
    await from.press("ArrowDown");
    deliver();
    await expect(page.getByRole("option", { name: /Provider fixture/ })).toBeVisible();
    await expect(page.getByRole("option", { selected: true })).toContainText("Pune Railway Station");
    await from.press("Enter");
    await page.getByRole("button", { name: "Use this pin" }).click();
    await expect(from).toHaveValue("Pune Railway Station");
    await to.fill("कस्पटे वस्ती");
    await to.press("Enter");
    await expect(page.getByRole("option").first()).toContainText("Kaspate Vasti");
    await expect.poll(() => calls.length).toBe(3);
    expect(calls).toEqual([
      { action: "autocomplete", text: "Landge Wasti, Bhosari Pune" },
      { action: "autocomplete", text: "Pune Rai" },
      { action: "search", text: "कस्पटे वस्ती" },
    ]);
    expect(downloads).toHaveLength(1);
    expect(new URL(downloads[0]).search).toBe("");
    expect(await page.evaluate(() => window.gpsCalls)).toBe(0);
    await expect(page.locator("canvas")).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test("an unreviewed region update fails integrity while worldwide search stays available", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", r => r.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: "blank", type: "background" }] },
  }));
  await page.route("**/places/*.json", async r => {
    const original = await r.fetch();
    await r.fulfill({ response: original, body: (await original.text()).replace("Bhosari", "Unreviewed") });
  });
  await page.route("**/api/navigation", r => r.fulfill({ json: { results: [
    { name: "Worldwide fixture", address: "Synthetic", point: [0, 0] },
  ] } }));
  await page.goto(base);
  await page.locator("canvas").waitFor();
  await page.getByRole("combobox").fill("Bhosari");
  await expect(page.getByText("Local index unavailable.")).toBeVisible();
  await expect(page.getByRole("option")).toContainText("Worldwide fixture");
});
