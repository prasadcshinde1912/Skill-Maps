import { test, expect } from "@playwright/test";
import { experts } from "../src/experts/gateway.ts";
import { origin, input, fixture, venue, row } from "./expert-fixture.mjs";
const base = process.env.TEST_ORIGIN || "http://127.0.0.1:3000";
test.use({
  actionTimeout: 10000,
  launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  hasTouch: true,
  reducedMotion: "reduce",
});
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function open(page) {
  await page.goto(base);
  await expect(page.locator(".messages")).toBeEmpty({ timeout: 25000 });
  await button(page, "Find nearby experts").tap();
  await page.getByLabel("Skill or subject").fill("Design");
}
async function mock(page, requests) {
  await page.route("**/api/experts", async (route) => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: { origin } });
    const q = req.postDataJSON();
    requests.push(q);
    if (q.skill === "Slow") await new Promise((resolve) => setTimeout(resolve, 700));
    if (q.skill === "Unsafe")
      return route.fulfill({ json: { results: [{ profile: "http://example.invalid" }] } });
    const response = await experts(
      new Request(base + "/api/experts", {
        method: "POST",
        headers: { origin: base, host: new URL(base).host, "content-type": "application/json" },
        body: JSON.stringify(q),
      }),
      {
        origin,
        lookup: async () => {
          if (q.skill === "Failed") return new Response(null, { status: 503 });
          if (q.skill === "Malformed")
            return Response.json({ listings: [{ ...row, email: "private" }], venues: [venue] });
          if (q.skill === "Outside")
            return Response.json({
              listings: [{ ...row, subject_names: ["Outside"] }],
              venues: [{ ...venue, point: [0, 0] }],
            });
          return Response.json({
            ...fixture,
            listings: [{ ...row, distance_m: q.center[0] === venue.point[0] ? 0 : 200 }],
          });
        },
      },
      () => q.skill !== "Limit",
    );
    return route.fulfill({ json: await response.json(), status: response.status });
  });
}
test("production has no synthetic directory, location prompts, or search on open", async ({
  page,
  request,
}) => {
  const calls = [];
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = () => {
      window.requested = true;
    };
  });
  page.on("request", (r) => {
    if (r.url().includes("/api/experts")) calls.push(r.method());
  });
  await open(page);
  await expect(page.getByRole("status").filter({ hasText: "Nearby experts are unavailable" })).toBeVisible();
  await page.getByLabel("Search around").selectOption("device");
  await expect(button(page, "Use location and search")).toBeDisabled();
  expect(await page.evaluate(() => !!window.requested)).toBe(false);
  expect(calls).toEqual(["GET"]);
  const res = await request.post(base + "/api/experts", { headers: { origin: base }, data: input });
  expect(res.status()).toBe(503);
  expect(res.headers()["cache-control"]).toContain("no-store");
  await page.keyboard.press("Escape");
  await expect(page.locator(".experts")).toHaveCount(0);
});
for (const width of [1280, 375]) {
  test(
    "synthetic opted-in directory, map, profile, routing and coarse GPS " + width,
    async ({ page, context }) => {
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: 760 });
      await context.grantPermissions(["geolocation"]);
      await context.setGeolocation({ longitude: 73.85673, latitude: 18.52012, accuracy: 15 });
      const queries = [];
      await mock(page, queries);
      await open(page);
      const panel = page.locator(".experts");
      const source = page.getByLabel("Search around");
      expect(queries).toEqual([]);
      await page.getByLabel("Radius").selectOption("1000");
      await button(page, "Search experts").tap();
      await expect(panel).toContainText("Synthetic expert");
      expect(queries[0]).toEqual({ ...input, radius: 1000 });
      await expect(panel).toContainText("~200 m");
      expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: "test-results/experts-" + width + ".png" });
      await button(page, "Show meeting points").tap();
      await expect(page.locator("canvas")).toHaveCount(1);
      await button(page, "Experts at Synthetic library").tap();
      await expect(page.locator(".meeting-marker")).toHaveCount(0);
      await expect(panel).toContainText("Design");
      const link = page.getByRole("link", { name: "View on SkillSwaps" });
      await expect(link).toHaveAttribute("href", origin + "/expert/" + row.expert_id);
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      await button(page, "Directions to venue").tap();
      await expect(page.getByLabel("Destination", { exact: true })).toHaveValue(venue.name);
      await button(page, "Find nearby experts").tap();
      await source.selectOption("pin");
      await page.getByLabel("Skill or subject").fill("Design");
      await button(page, "Search experts").tap();
      await expect(panel).toContainText("Under 100 m");
      expect(queries[1].center).toEqual(venue.point);
      await source.selectOption("device");
      expect(queries.length).toBe(2);
      await button(page, "Use location and search").tap();
      await expect(panel).toContainText("Synthetic expert");
      expect(queries[2]).toEqual(input);
      await panel.getByText("Synthetic expert", { exact: true }).click();
      await expect(link).toBeVisible();
      await page.keyboard.press("Escape");
      expect(
        await page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)].join("")),
      ).not.toMatch(/Synthetic expert|73\.85673/);
    },
  );
}
test("expert search handles denial, cancellation, empty, out of range and malformed data", async ({
  page,
}) => {
  test.setTimeout(55000);
  const queries = [];
  await mock(page, queries);
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_, deny) => deny({ code: 1 });
  });
  await open(page);
  const panel = page.locator(".experts");
  await page.getByLabel("Search around").selectOption("device");
  await button(page, "Use location and search").click();
  await expect(panel).toContainText("Location blocked");
  expect(queries).toEqual([]);
  await page.getByLabel("Search around").selectOption("center");
  for (const [skill, status] of [
    ["Astronomy", "No matching"],
    ["Outside", "No matching"],
    ["Malformed", "unavailable"],
    ["Unsafe", "unavailable"],
    ["Failed", "unavailable"],
    ["Limit", "limit reached"],
    ["Slow", "Search cancelled"],
  ]) {
    await page.getByLabel("Skill or subject").fill(skill);
    await button(page, "Search experts").click();
    if (skill === "Slow") {
      await expect.poll(() => queries.at(-1)?.skill).toBe(skill);
      await button(page, "Cancel search").click();
      await page.waitForTimeout(800);
    }
    await expect(panel).toContainText(status);
    await expect(panel.locator("li")).toHaveCount(0);
  }
});
