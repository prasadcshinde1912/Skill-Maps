import { test, expect } from "@playwright/test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema.ts";
import { createService } from "../src/auth/service.ts";
import { postgresLimiter } from "../src/auth/limits.ts";
import { gateway } from "../src/auth/gateway.ts";
import { favorites } from "../src/saved/gateway.ts";

const origin = process.env.TEST_ORIGIN || "http://127.0.0.1:3000";
test.use({
  launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  hasTouch: true,
  reducedMotion: "reduce",
});

test("guest preview and failure recovery preserve the map", async ({ page }) => {
  await page.goto(origin);
  const trigger = page.getByLabel("Saved places", { exact: true }).first();
  await trigger.click();
  await expect(page.getByText(/Accounts aren’t configured here/)).toBeVisible();
  await page.route("**/api/favorites", (route) => route.fulfill({ status: 401, json: {} }));
  await page.getByText("Retry").click();
  await expect(page.getByRole("dialog").getByText("Sign in", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("real local session and Favorites handlers across desktop, touch and logout", async ({ page }) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(9000);
  const client = new PGlite();
  try {
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: "./drizzle" });
    const config = {
      core: { origin, secret: crypto.randomUUID() + crypto.randomUUID() },
      mail: {},
      google: null,
    };
    const messages = [];
    const service = createService(db, config, async (m) => {
      messages.push(m);
    });
    const auth = gateway(
      config,
      () => service,
      postgresLimiter(client.query.bind(client), config.core.secret),
    );
    const saved = favorites(
      config,
      () => service,
      () => db,
    );
    const post = (path, body) =>
      auth(
        new Request(origin + "/api/auth/" + path, {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    const email = "favorites@example.org",
      password = "test in memory only";
    expect((await post("sign-up/email", { email, password, name: "Fixture" })).status).toBe(202);
    expect((await post("verify-email", { token: messages.at(-1).token })).status).toBe(200);
    // Pace this long fixture once it approaches the real 15-request burst.
    // The local gateway still enforces its original two-second refill.
    let favoriteRequests = 0;
    // Route to the real handlers in this process. Nothing touches the hosted database.
    await page.route(/\/api\/(auth\/.*|favorites)$/, async (route) => {
      const request = route.request();
      const handler = request.url().endsWith("/favorites") ? saved : auth;
      if (handler === saved && ++favoriteRequests > 14) {
        await new Promise((resolve) => setTimeout(resolve, 2050));
      }
      const response = await handler(
        new Request(request.url(), {
          headers: await request.allHeaders(),
          method: request.method(),
          body: request.postData(),
        }),
      );
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: await response.text(),
      });
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.name));
    await page.goto(origin);
    const canvas = await page.locator("canvas").elementHandle();
    const button = (name) => page.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog");
    await button("Saved places").click();
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
    await dialog.getByLabel("Email address").fill(email);
    await dialog.getByLabel("Password", { exact: true }).fill(password);
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading",{name:"Your account",exact:true})).toBeVisible();
    await page.keyboard.press("Escape");
    await button("Saved places").click();
    await expect(page.getByText("Your first favorite")).toBeVisible();
    await button("Explore map").click();
    await page.locator(".readout").click();
    await button("Save to Favorites").click();
    await expect(dialog).toContainText("Saving stores this name, address and coordinates");
    await expect(dialog.locator('a[href="/privacy"]')).toBeVisible();
    await dialog.getByLabel("Place name").fill("Morning walk");
    await button("Save favorite").click();
    await expect(button("Open Morning walk on map")).toBeVisible();
    await page.screenshot({ path: "test-results/saved-desktop.png" });
    await button("Open Morning walk on map").click();
    await expect(page.locator(".place-info")).toContainText("Morning walk");
    await button("View in Favorites").click();
    await expect(dialog).toContainText("Already in Favorites.");
    await button("Rename Morning walk").click();
    await dialog.getByLabel("Place name").fill("Riverside");
    await button("Save name").click();
    await expect(button("Open Riverside on map")).toBeVisible();
    for (const width of [375, 320, 640]) {
      await page.setViewportSize({ width, height: width === 640 ? 320 : 740 });
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
      if (width === 375) await page.screenshot({ path: "test-results/saved-mobile.png" });
    }
    await page.setViewportSize({ width: 375, height: 740 });
    await dialog.getByText("Directions").tap();
    await expect(page.getByLabel("Destination", { exact: true })).toHaveValue("Riverside");
    await button("Close directions").tap();
    await button("Saved places").tap();
    await expect(button("Open Riverside on map")).toBeVisible();
    await button("Close saved places").tap();
    await page.route("**/api/navigation", (r) =>
      r.request().postDataJSON().action === "route"
        ? r.fulfill({ status: 404, json: { error: "missing" } })
        : r.fulfill({
            json: {
              results: [
                {
                  name: "Fixture landmark",
                  address: "Pune, India",
                  point: [73.85, 18.51],
                  approximate: true,
                },
              ],
            },
          }),
    );
    const input = page.getByRole("combobox");
    await input.fill("Fixture landmark");
    await input.press("Enter");
    await page.getByRole("option").tap();
    await button("Use this pin").tap();
    await button("Save to Favorites").tap();
    await button("Save favorite").tap();
    await dialog.getByText("Directions", { exact: true }).first().tap();
    await expect(page.getByLabel("Destination", { exact: true })).toHaveValue("Fixture landmark");
    await button("Saved places").tap();
    const routing = page.waitForRequest(
      (r) => r.url().endsWith("/api/navigation") && r.postDataJSON().action === "route",
    );
    await dialog.locator("li").filter({ hasText: "Riverside" }).getByText("Use as start").tap();
    const payload = (await routing).postDataJSON();
    expect(payload.from).toEqual([73.8567, 18.5204]);
    expect(payload.to).toEqual([73.85, 18.51]);
    await button("Close directions").tap();
    await button("Saved places").tap();
    await button("Remove Riverside").tap();
    await button("Remove").tap();
    await expect(button("Open Riverside on map")).toHaveCount(0);
    await button("Open Fixture landmark on map").tap();
    await expect(page.locator(".place-info")).toContainText("Approximate match");
    await button("Saved places").tap();
    await expect(button("Open Fixture landmark on map")).toBeVisible();
    await button("Close saved places").tap();
    await page.route("**/api/navigation", (r) =>
      r.request().postDataJSON().action === "nearby"
        ? r.fulfill({
            json: {
              results: [
                { name: "Example College", address: "Test Road, Pune", point: [73.851, 18.511], distance: 153 },
              ],
            },
          })
        : r.fallback(),
    );
    await button("Nearby places").tap();
    await dialog.getByLabel("Search around").selectOption("pin");
    await button("Search nearby").tap();
    await button("Save Example College to Favorites").tap();
    await expect(dialog.getByLabel("Place name")).toHaveValue("Example College");
    await button("Save favorite").tap();
    await button("Open Example College on map").tap();
    await expect(page.locator(".place-info")).toContainText("Test Road, Pune");
    await input.fill("39J49LL8T4");
    await input.press("Enter");
    await button("Use this pin").tap();
    await button("Save to Favorites").tap();
    await button("Save favorite").tap();
    await button("Open DIGIPIN 39J49LL8T4 on map").tap();
    await expect(page.locator(".place-info")).toContainText("Grid center · 28.62279, 77.21305");
    await button("Saved places").tap();
    // Signal the same event another tab sends after signing into a different account.
    await page.evaluate(() => {
      const channel = new BroadcastChannel("skillmap-session");
      channel.postMessage("changed");
      channel.close();
    });
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".place-info")).toHaveCount(0);
    await button("Saved places").tap();
    await button("Open Fixture landmark on map").tap();
    await page.locator(".account-trigger").tap();
    await button("Sign out").tap();
    await expect(dialog).toContainText("Signed out.");
    await page.keyboard.press("Escape");
    await expect(page.locator(".place-info")).toHaveCount(0);
    await expect(page.locator(".maplibregl-marker")).toHaveCount(0);
    await button("Saved places").tap();
    await expect(dialog).toContainText("Sign in to save");
    await expect(dialog).not.toContainText("Fixture landmark");
    expect(await canvas.evaluate((el) => el.isConnected)).toBeTruthy();
    expect(errors).toEqual([]);
  } finally {
    await client.close();
  }
});
