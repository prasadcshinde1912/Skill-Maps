import test from "node:test";
import assert from "node:assert/strict";
import { validateBeta } from "../scripts/render-beta-preflight.mjs";
import { renderAccountRequest } from "../src/auth/render-origin.ts";
const preview = {PORT:"10000",SKILLMAP_STANDALONE:"1",SKILLMAP_BUDGET_BACKEND:"postgres",
  SKILLMAP_BETA_ALLOW_ACCOUNTS:"0",SKILLMAP_BETA_ALLOW_PROVIDER:"0"};
const database=["postgresql:","//fixture",":placeholder","@example.invalid/db?sslmode=verify-full"].join("");
test("guest Render beta accepts only the explicit free staging configuration",()=>{
  assert.deepEqual(validateBeta(preview),{port:10000,account:false,provider:false});
  for(const change of [{PORT:"0"},{SKILLMAP_STANDALONE:"0"},{SKILLMAP_BUDGET_BACKEND:"sqlite"},
    {SKILLMAP_BUDGET_DIR:"/tmp/budget"},{SKILLMAP_WORKERS_BUILD:"1"},
    {DATABASE_URL:database},{GEOAPIFY_API_KEY:"test"},{DATABASE_URL_UNPOOLED:database},
    {SKILLSWAPS_ORIGIN:"https://example.invalid"},{SKILLMAP_BETA_ALLOW_ACCOUNTS:undefined}])
      assert.throws(()=>validateBeta({...preview,...change}));
});
test("account and provider beta each require separate deliberate configuration",()=>{
  const accounts={...preview,SKILLMAP_BETA_ALLOW_ACCOUNTS:"1",DATABASE_URL:database,
    BETTER_AUTH_SECRET:"a synthetic fixture only; no live credential",BETTER_AUTH_URL:"https://fixture.onrender.com",
    RENDER_EXTERNAL_URL:"https://fixture.onrender.com"};
  assert.equal(validateBeta(accounts).account,true);
  assert.throws(()=>validateBeta({...accounts,BETTER_AUTH_URL:"https://different.onrender.com"}));
  assert.throws(()=>validateBeta({...accounts,RESEND_API_KEY:"fixture"}));
  const oauth={...accounts,GOOGLE_CLIENT_ID:"test.apps.googleusercontent.com",GOOGLE_CLIENT_SECRET:["synthetic","fixture"].join("_")};
  assert.throws(()=>validateBeta(oauth));
  assert.throws(()=>validateBeta({...oauth,SKILLMAP_GOOGLE_TEST_EMAILS:"*"}));
  assert.throws(()=>validateBeta({...accounts,SKILLMAP_GOOGLE_TEST_EMAILS:"tester@example.invalid"}));
  assert.throws(()=>validateBeta({...preview,SKILLMAP_GOOGLE_TEST_EMAILS:"tester@example.invalid"}));
  assert.equal(validateBeta({...oauth,SKILLMAP_GOOGLE_TEST_EMAILS:"tester@example.invalid"}).account,true);
  const provider={...preview,SKILLMAP_BETA_ALLOW_PROVIDER:"1",GEOAPIFY_API_KEY:"fixture",
    SKILLMAP_BUDGET_DATABASE_URL:database};
  assert.equal(validateBeta(provider).provider,true);
  assert.throws(()=>validateBeta({...provider,SKILLMAP_BUDGET_DATABASE_URL:undefined}));
  assert.throws(()=>validateBeta({...provider,SKILLMAP_BUDGET_DATABASE_URL:database.replace("verify-full","disable")}));
});

test("Render account requests canonicalize only the configured proxy listener and preserve CSRF inputs", async()=>{
  const origin="https://fixture.onrender.com";
  const env={...preview,NODE_ENV:"production",SKILLMAP_BETA_ALLOW_ACCOUNTS:"1",BETTER_AUTH_URL:origin,RENDER_EXTERNAL_URL:origin};
  const path="/api/auth/callback/google?state=fixture";
  for(const scheme of ["http","https"]){
    const req=new Request(scheme+"://0.0.0.0:10000"+path,{headers:{host:"fixture.onrender.com","x-forwarded-host":"attacker.invalid"}});
    assert.equal(renderAccountRequest(req,env).url,origin+path);
  }
  const body=JSON.stringify({action:"list"});
  const input=new Request("http://0.0.0.0:10000/api/favorites",{method:"POST",
    headers:{host:"fixture.onrender.com",origin:"https://attacker.invalid","content-type":"application/json"},
    body});
  const mapped=renderAccountRequest(input,env);
  assert.equal(mapped.url,origin+"/api/favorites");
  assert.equal(mapped.headers.get("origin"),"https://attacker.invalid");
  assert.equal(await mapped.text(),body);
  const direct=new Request(origin+"/api/auth/account",{headers:{host:"fixture.onrender.com"}});
  assert.equal(renderAccountRequest(direct,env),direct);
  for(const base of ["http://0.0.0.0:9999","https://attacker.invalid","http://localhost:10000"]){
    assert.equal(renderAccountRequest(new Request(base+"/api/auth/account",{headers:{host:"fixture.onrender.com"}}),env),null);
  }
  for(const host of ["attacker.invalid","fixture.onrender.com.attacker.invalid","fixture.onrender.com, attacker.invalid",""]){
    const req=new Request("http://0.0.0.0:10000/api/auth/account",{headers:{host,"x-forwarded-host":"fixture.onrender.com"}});
    assert.equal(renderAccountRequest(req,env),null);
  }
  for(const change of [{BETTER_AUTH_URL:"https://other.onrender.com"},{RENDER_EXTERNAL_URL:"https://other.onrender.com"},{NODE_ENV:"development"},{SKILLMAP_WORKERS_BUILD:"1"},{PORT:"9999"}]){
    assert.equal(renderAccountRequest(new Request("http://0.0.0.0:10000/api/auth/account",{headers:{host:"fixture.onrender.com"}}),{...env,...change}),null);
  }
  assert.equal(renderAccountRequest(direct,{...env,SKILLMAP_BETA_ALLOW_ACCOUNTS:"0"}),direct);
});
