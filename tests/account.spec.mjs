import {test,expect} from "@playwright/test";

test.use({launchOptions:{args:["--enable-unsafe-swiftshader"]},reducedMotion:"reduce"});
const base=process.env.TEST_ORIGIN || "http://127.0.0.1:3000";
test("announces server retry guidance and temporary failure",async({page})=>{
  let status=429;
  await page.route("**/api/auth/**",route=>route.fulfill(route.request().url().endsWith("/status")?
    {json:{session:true,login:true}}:{status:route.request().method()==="POST"?status:401,
      headers:{"retry-after":"300"},json:{}}));
  await page.goto(base);
  await page.locator(".account-trigger").click();
  const dialog=page.getByRole("dialog");
  await dialog.getByLabel("Email address").fill("guest@example.org");
  for(const [code,message] of [[429,"300 seconds"],[503,"temporarily unavailable"]]){
    status=code;
    await dialog.getByLabel("Password",{exact:true}).fill("synthetic input");
    await dialog.getByRole("button",{name:"Sign in",exact:true}).click();
    await expect(dialog.getByRole("status")).toContainText(message);
  }
});
test("account dialog preserves selection, camera, focus and guest access",async({page})=>{
  const problems=[];
  page.on("pageerror",()=>problems.push("runtime"));
  await page.goto(base);
  const trigger=page.getByRole("button",{name:"Sign in or view account"});
  await page.locator("canvas").waitFor();
  await page.locator(".readout").click();
  const canvas=await page.locator("canvas").elementHandle();
  const camera=await page.locator(".readout").textContent();
  const dialog=page.getByRole("dialog");
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByText(/aren’t configured/)).toBeVisible();
  await expect(dialog.getByLabel("Email address")).toBeDisabled();
  await expect(dialog.getByRole("button",{name:"Sign in",exact:true})).toBeDisabled();
  for(const [width,height] of [[1280,720],[768,600],[320,568],[640,320]]) {
    await page.setViewportSize({width,height});
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBeTruthy();
  }
  await dialog.getByText("Create an account").click();
  await expect(dialog.getByLabel("Display name")).toBeVisible();
  await dialog.getByText("Back to sign in").click();
  await dialog.getByText("Forgot password?").click();
  await expect(dialog.getByText("Request reset link")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(page.getByText("Selected point")).toBeVisible();
  await expect(page.locator(".readout")).toHaveText(camera);
  expect(await canvas.evaluate(el=>el.isConnected)).toBeTruthy();
  const result=await page.request.post(base+"/api/auth/sign-up/email",{data:{}});
  expect(result.status()).toBe(503);
  expect(result.headers()["cache-control"]).toContain("no-store");
  expect((await page.request.get(base+"/api/auth/account")).status()).toBe(503);
  expect(problems).toEqual([]);
});

test("isolated configured UI handles delayed rejection and clears password",async({page})=>{
  // Browser fixtures for failure paths only. No requests reach an auth service.
  let calls=0;
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/auth/**",async route=>{
    if(route.request().url().endsWith("/status")) return route.fulfill({json:{session:true,login:true}});
    if(route.request().method()==="POST") {calls++;await pending;}
    return route.fulfill({status:401,json:{}});
  });
  await page.goto(base);
  await page.locator(".account-trigger").click();
  const dialog=page.getByRole("dialog");
  await dialog.getByLabel("Email address").fill("test@example.org");
  const password=dialog.getByLabel("Password",{exact:true});
  await password.fill("synthetic form input");
  await dialog.getByLabel("Show password").click();
  await expect(password).toHaveAttribute("type","text");
  const submit=dialog.getByRole("button",{name:"Sign in",exact:true});
  await submit.dblclick();
  await expect(dialog.getByText("Please wait…")).toBeDisabled();
  release();
  await expect(dialog.getByRole("status")).toContainText("Sign-in failed");
  await expect(password).toHaveValue("");
  expect(calls).toBe(1);
});
