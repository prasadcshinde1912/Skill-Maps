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

test("production headers and API preflights keep responses same-origin",async({request})=>{
  const origin="https://other.example";
  for(const path of ["/","/api/auth/status","/api/navigation","/api/favorites"]){
    const res=path==="/" || path.endsWith("status")
      ? await request.get(base+path,{headers:{origin}})
      : await request.post(base+path,{headers:{origin},data:{}});
    const h=res.headers();
    expect(h["x-powered-by"]).toBeUndefined();
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("no-referrer");
    expect(h["permissions-policy"]).toContain("geolocation=(self)");
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"]).not.toContain("unsafe-eval");
    expect(h["access-control-allow-origin"]).toBeUndefined();
    if(path!=="/") expect(h["cache-control"]).toContain("no-store");
    if(path==="/api/navigation") expect(res.status()).toBe(403);
  }
  for(const path of ["/api/auth/sign-out","/api/navigation","/api/favorites"]){
    const preflight=await request.fetch(base+path,{method:"OPTIONS",headers:{
      origin,"access-control-request-method":"POST","access-control-request-headers":"content-type",
    }});
    expect(preflight.headers()["access-control-allow-origin"]).toBeUndefined();
    expect(preflight.headers()["access-control-allow-credentials"]).toBeUndefined();
  }
});

test("search displays provider markup as literal text",async({page})=>{
  const name="<b>Sample station</b>";
  await page.route("**/api/navigation",route=>route.fulfill({json:{
    results:[{name,address:"Pune, India",point:[73.85,18.52]}],
  }}));
  await page.goto(base);
  await page.getByRole("combobox").fill("Sample");
  await page.getByRole("combobox").press("Enter");
  await expect(page.getByRole("option")).toContainText(name);
});

test("permanent deletion requires explicit confirmation and offers cancellation",async({page})=>{
  const calls=[];
  await page.route("**/api/auth/**",route=>{
    const path=new URL(route.request().url()).pathname.split("/").at(-1);
    if(path==="status")return route.fulfill({json:{session:true,login:true,verification:true}});
    if(path==="account")return route.fulfill({json:{name:"Fixture",email:"fixture@example.org",expiresAt:new Date(Date.now()+60000).toISOString()}});
    calls.push({path,body:route.request().postDataJSON()});
    return route.fulfill({json:{ok:true}});
  });
  await page.goto(base);
  await page.locator(".account-trigger").click();
  const dialog=page.getByRole("dialog");
  await dialog.getByRole("button",{name:"Delete account",exact:true}).click();
  await expect(dialog.getByText(/You cannot undo this/)).toBeVisible();
  await dialog.getByRole("button",{name:"Send deletion code"}).click();
  await expect(dialog.getByLabel("Email deletion code")).toBeVisible();
  await dialog.getByRole("button",{name:"Cancel deletion"}).click();
  await expect(dialog.getByRole("button",{name:"Delete account",exact:true})).toBeVisible();
  await dialog.getByRole("button",{name:"Delete account",exact:true}).click();
  await dialog.getByRole("button",{name:"Send deletion code"}).click();
  await dialog.getByLabel("Email deletion code").fill("A".repeat(22));
  await dialog.getByLabel("Type DELETE to permanently delete your account").fill("WRONG");
  await dialog.getByRole("button",{name:"Permanently delete account"}).click();
  expect(calls.map(c=>c.path)).toEqual(["request-account-deletion","cancel-account-deletion","request-account-deletion"]);
  await dialog.getByLabel("Type DELETE to permanently delete your account").fill("DELETE");
  await dialog.getByRole("button",{name:"Permanently delete account"}).click();
  await expect(dialog.getByRole("status")).toContainText("Account, saved places and sessions deleted");
  expect(calls.at(-1)).toEqual({path:"confirm-account-deletion",body:{code:"A".repeat(22),confirmation:"DELETE"}});
});
