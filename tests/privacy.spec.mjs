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
    await expect(page.getByText(/Self-service account deletion requires/)).toBeVisible();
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


for (const width of [1280,375]) {
  test("automatic suggestions default on and withdrawal cancels late results " + width, async ({page}) => {
    await page.setViewportSize({width,height:780});
    const requests=[];
    await page.route("https://tiles.openfreemap.org/**",route=>route.fulfill({json:{version:8,sources:{},layers:[{id:"background",type:"background",paint:{"background-color":"#dddddd"}}]}}));
    await page.addInitScript(()=>{
      const fetchOriginal=window.fetch.bind(window);
      window.suggestionAborts=0;
      window.fetch=(url,init)=>{
        if(url==="/api/navigation" && JSON.parse(init.body).action==="autocomplete")
          init.signal.addEventListener("abort",()=>window.suggestionAborts++);
        return fetchOriginal(url,init);
      };
    });
    await page.route("**/api/navigation",async route=>{
      const body=route.request().postDataJSON();requests.push(body);
      if(body.text==="Slow fixture") await new Promise(r=>setTimeout(r,1200));
      await route.fulfill({json:{results:[{name:body.text,address:"Synthetic City",point:[73.85,18.52]}]}}).catch(()=>{});
    });
    await page.goto(base);
    const input=page.getByRole("combobox");
    await expect(page.getByText(/Automatic suggestions send partial searches to Geoapify as you type/)).toBeVisible();
    await expect(btn(page,"Enable suggestions")).toHaveCount(0);
    expect(requests).toEqual([]);
    await input.fill("Public landmark");
    await expect(page.getByRole("option")).toContainText("Public landmark");
    expect(requests.map(r=>r.action)).toEqual(["autocomplete"]);
    await page.reload();
    await btn(page,"Map privacy controls").click();
    const dialog=page.getByRole("dialog",{name:"Map privacy controls"});
    const toggle=dialog.getByRole("checkbox",{name:/Automatic search suggestions/});
    await expect(toggle).toBeChecked();
    await btn(dialog,"Done").click();
    await input.fill("Slow fixture");
    await expect.poll(()=>requests.at(-1)?.text).toBe("Slow fixture");
    expect(requests.at(-1)?.action).toBe("autocomplete");
    await btn(page,"Map privacy controls").click();
    await toggle.uncheck();
    await btn(dialog,"Done").click();
    await expect.poll(()=>page.evaluate(()=>window.suggestionAborts)).toBeGreaterThan(0);
    await page.waitForTimeout(1300);
    await expect(page.getByRole("option")).toHaveCount(0);
    const count=requests.length;
    await input.fill("Another private draft");
    await page.waitForTimeout(700);
    expect(requests.length).toBe(count);
    await input.fill("39J49LL8T4");
    await expect(page.getByRole("option")).toContainText("DIGIPIN");
    expect(requests.length).toBe(count);
    await page.reload();
    await btn(page,"Map privacy controls").click();
    await expect(toggle).not.toBeChecked();
    await btn(dialog,"Done").click();
    await input.fill("Private draft");
    await expect(page.getByText(/Automatic suggestions are off. Press Enter to search./).last()).toBeVisible();
    await page.waitForTimeout(700);
    expect(requests.length).toBe(count);
    await input.press("Enter");
    await expect(page.getByRole("option")).toContainText("Private draft");
    expect(requests.at(-1)?.action).toBe("search");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  });
}

test("clear location invalidates a late fix and stops live watch",async({page})=>{
  await page.addInitScript(()=>{
    window.locationWatch={started:0,cleared:0};
    Object.defineProperty(navigator,"geolocation",{value:{
      getCurrentPosition(fn){window.deliverPosition=fn},
      watchPosition(fn){window.locationWatch.started++;window.deliverWatch=fn;return 31},
      clearWatch(){window.locationWatch.cleared++}
    }});
  });
  await page.goto(base);
  await expect(page.locator("canvas")).toHaveCount(1);
  await btn(page,"Locate me").click();
  await btn(page.getByRole("dialog"),"Locate me").click();
  await expect.poll(()=>page.evaluate(()=>typeof window.deliverPosition)).toBe("function");
  await btn(page,"Map privacy controls").click();
  await btn(page.getByRole("dialog",{name:"Map privacy controls"}),"Stop and clear location").click();
  await page.evaluate(()=>window.deliverPosition({coords:{latitude:18.52,longitude:73.85,accuracy:10},timestamp:Date.now()}));
  await expect(page.locator(".position")).toHaveCount(0);
  await btn(page,"Locate me").click();
  await btn(page,"Start live location").click();
  await expect.poll(()=>page.evaluate(()=>window.locationWatch.started)).toBe(1);
  await btn(page,"Map privacy controls").click();
  await btn(page.getByRole("dialog",{name:"Map privacy controls"}),"Stop and clear location").click();
  await expect.poll(()=>page.evaluate(()=>window.locationWatch.cleared)).toBe(1);
  await expect(page.locator(".live-panel")).toHaveCount(0);
  await expect(page.locator(".position")).toHaveCount(0);
});
