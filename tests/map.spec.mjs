import {test,expect} from "@playwright/test";

test.use({
  launchOptions:{args:["--enable-unsafe-swiftshader"]},
  hasTouch:true, reducedMotion:"reduce",
  // Synthetic test position in the public fallback area.
  geolocation:{latitude:18.52,longitude:73.85,accuracy:55},
  permissions:["geolocation"],
});

test("live OpenFreeMap, camera, location and responsive controls",async({page})=>{
  test.setTimeout(90000);
  const errors=[];
  page.on("pageerror",()=>errors.push("runtime error"));
  page.on("console",m=>{if(m.type()==="error") errors.push("browser error")});
  const tile=page.waitForResponse(r=>r.ok()&&r.url().includes("tiles.openfreemap.org/planet/")&&r.url().endsWith(".pbf"),{timeout:30000});
  await page.goto(process.env.TEST_ORIGIN || "http://127.0.0.1:3000");
  const button=name=>page.getByRole("button",{name,exact:true});
  await expect(page.locator(".messages")).toBeEmpty({timeout:25000});
  await tile;
  const canvas=await page.locator("canvas").elementHandle();
  await expect(page.locator(".position")).toHaveCount(0);
  await page.screenshot({path:"test-results/desktop.png"});
  const scale=page.locator(".maplibregl-ctrl-scale");
  const before=await scale.innerText();
  await button("Zoom in").click();
  await expect(scale).not.toHaveText(before);
  const center=page.locator(".readout");
  const original=await center.innerText();
  await page.mouse.move(600,350);
  await page.mouse.down();
  await page.mouse.move(680,390,{steps:8});
  await page.mouse.up();
  await expect(center).not.toHaveText(original);
  await page.locator("canvas").tap();
  await expect(page.getByText("Selected point")).toBeVisible();
  for(const width of [1920,1440,1280,1024,768,430,390,375,320]){
    await page.setViewportSize({width,height:width===768?375:740});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    for(const item of await page.locator(".tool,.mode,.go,.readout,footer").all()){
      const box=await item.boundingBox();
      expect(box.x>=0&&box.x+box.width<=width&&box.y>=0&&box.y+box.height<=page.viewportSize().height).toBeTruthy();
    }
  }
  await button("Dark map").tap();
  await expect(page.getByText("Selected point")).toBeVisible();
  await expect(page.locator(".maplibregl-marker")).toHaveCount(1);
  await button("Dismiss").click();
  await button("Locate me").tap();
  await page.keyboard.press("Escape");
  await expect(button("Locate me")).toBeFocused();
  await button("Locate me").click();
  await page.getByRole("dialog").getByText("Locate me").click();
  await expect(page.locator(".position")).toBeVisible();
  await expect(center).toContainText("18.52000");
  await expect(page.locator(".messages")).not.toContainText("Loading map",{timeout:25000});
  await expect(page.locator(".messages")).not.toContainText("Reload");
  await page.screenshot({path:"test-results/mobile.png"});
  await page.getByRole("combobox").fill("18.5204, 73.8567");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Selected point")).toBeVisible();
  await page.evaluate(()=>{
    // Explicit test double for the denied browser permission branch.
    navigator.geolocation.getCurrentPosition=(_,fail)=>fail({code:1});
  });
  await button("Locate me").click();
  await page.getByRole("dialog").getByText("Locate me").click();
  await expect(page.getByText(/Location blocked/)).toBeVisible();
  expect(await canvas.evaluate(el=>el.isConnected)).toBeTruthy();
  expect(errors.slice(0,3)).toEqual([]);
});
