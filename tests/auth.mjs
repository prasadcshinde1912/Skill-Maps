import test from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {drizzle} from "drizzle-orm/pglite";
import {migrate} from "drizzle-orm/pglite/migrator";
import {getAuthTables} from "@better-auth/core/db";
import {eq,getTableColumns} from "drizzle-orm";
import * as schema from "../src/db/schema.ts";
import {configuration,readiness} from "../src/auth/config.ts";
import {createService} from "../src/auth/service.ts";
import {gateway} from "../src/auth/gateway.ts";
import {accountDeletion} from "../src/auth/deletion.ts";
import {postgresLimiter} from "../src/auth/limits.ts";
import {favorites} from "../src/saved/gateway.ts";
import {deliver} from "../src/auth/mail.ts";
import {verifyGoogleIdentity,googleTestEmails} from "../src/auth/google-beta.ts";

// In-memory fixtures only. No TCP connection, OAuth exchange or email delivery.
const origin="http://localhost:3000";
const env={BETTER_AUTH_URL:origin,BETTER_AUTH_SECRET:["test-only", "abcdefghijklmnopqrstuvwxyz","012345"].join("-"),
  DATABASE_URL:["postgres:","//test",":fixture","@localhost/test"].join(""),
  GOOGLE_CLIENT_ID:"test.apps.googleusercontent.com",GOOGLE_CLIENT_SECRET:"x".repeat(24),
  RESEND_API_KEY:["re","x".repeat(20)].join("_"),EMAIL_FROM:"test@example.org"};
const config=configuration(env);
function call(handle,path,body,cookie="",from=origin) {
  return handle(new Request(`${origin}/api/auth/${path}`,{
    method:body?"POST":"GET",headers:{origin:from,"content-type":"application/json",cookie},
    body:body?JSON.stringify(body):undefined,
  }));
}
const cookies=res=>res.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");

test("configuration isolation and endpoint policy",async()=>{
  assert.equal(readiness(configuration({})).session,false);
  for(const extra of [{NODE_ENV:"production"},{BETTER_AUTH_URL:origin+"/redirect"},{DATABASE_URL:"bad"},{BETTER_AUTH_SECRET:"short"}])
    assert.equal(readiness(configuration({...env,...extra})).session,false);
  const production={...env,NODE_ENV:"production",BETTER_AUTH_URL:"https://accounts.example.org"};
  assert.ok(configuration(production).core);
  for(const suffix of ["?sslmode=disable","?options=invalid","#fragment"])
    assert.equal(configuration({...production,DATABASE_URL:env.DATABASE_URL+suffix}).core,null);
  const partial=configuration({...env,EMAIL_FROM:""});
  assert.deepEqual(readiness(partial),{session:true,login:true,google:true,signup:false,recovery:false,verification:false});
  assert.equal(readiness(configuration({...env,GOOGLE_CLIENT_SECRET:""})).google,false);
  const handle=gateway(partial,()=>{throw Error("isolated failure");});
  assert.equal((await call(handle,"account")).status,503);
  assert.equal((await call(handle,"sign-up/email",{})).status,503);
  assert.equal((await call(handle,"delete-user",{})).status,404);
  assert.equal((await call(handle,"sign-in/social",{callbackURL:"https://example.org"})).status,400);
  assert.equal((await call(handle,"sign-out",{},"","https://example.org")).status,403);
  assert.equal((await call(handle,"sign-in/email",{email:"invalid",password:""})).status,400);
  const unverified=gateway(config,()=>({handler:async()=>Response.json({
    user:{id:"a",emailVerified:false},session:{userId:"a",expiresAt:new Date(Date.now()+60000)}})}));
  assert.equal((await call(unverified,"update-user",{name:"Test"})).status,403);
});

test("Google beta only admits verified exact allowlisted identities", async t=>{
  const beta={...env,SKILLMAP_BETA_ALLOW_ACCOUNTS:"1",EMAIL_FROM:""};
  for(const input of [undefined,"","*","@example.invalid","tester@example.invalid,","not-an-email",
    Array.from({length:21},(_,i)=>`test${i}@example.invalid`).join(",")]){
    assert.equal(googleTestEmails(input),null);
    assert.equal(readiness(configuration({...beta,SKILLMAP_GOOGLE_TEST_EMAILS:input})).google,false);
  }
  const fixture=configuration({...beta,SKILLMAP_GOOGLE_TEST_EMAILS:" Tester@example.invalid , TESTER@example.invalid "});
  assert.equal(readiness(fixture).google,true);
  assert.equal(readiness(fixture).signup,false);
  assert.deepEqual(fixture.google.allowedEmails,["tester@example.invalid"]);
  const allowed={email:"TESTER@example.invalid",email_verified:true};
  assert.deepEqual(verifyGoogleIdentity(allowed,fixture.google.allowedEmails),{emailVerified:true});
  for(const profile of [{...allowed,email_verified:false},{...allowed,email_verified:"true"},
    {...allowed,email:"other@example.invalid"},{...allowed,email:"tester+alias@example.invalid"},
    {...allowed,email:"tester@example.invalid.attacker.invalid"},{email_verified:true}])
    assert.throws(()=>verifyGoogleIdentity(profile,fixture.google.allowedEmails));
  const client=new PGlite();
  t.after(()=>client.close());
  const db=drizzle(client,{schema});
  await migrate(db,{migrationsFolder:"./drizzle"});
  const service=createService(db,fixture,async()=>{throw Error("No email allowed");});
  // Exercise the exact mapping callback registered on the real Better Auth provider.
  const mapper=service.options.socialProviders.google.mapProfileToUser;
  assert.deepEqual(mapper(allowed),{emailVerified:true});
  assert.throws(()=>mapper({...allowed,email:"other@example.invalid"}));
  assert.equal((await db.select().from(schema.user)).length,0);
});

test("Resend outcomes are distinguished without network",async t=>{
  const mock=t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:429}));
  const send=()=>deliver(config.mail,origin,{kind:"changed",email:"test@example.org"});
  assert.equal(await send(),"limited");
  mock.mock.mockImplementation(async()=>new Response(null,{status:403}));
  assert.equal(await send(),"rejected");
  mock.mock.mockImplementation(async()=>{throw Error();});
  assert.equal(await send(),"unavailable");
});

test("Better Auth + PostgreSQL: migration, verification, isolation, recovery and sessions",async t=>{
  const client=new PGlite();
  t.after(()=>client.close());
  const db=drizzle(client,{schema});
  await migrate(db,{migrationsFolder:"./drizzle"});
  for(const [model,table] of Object.entries(getAuthTables({}))) {
    assert.deepEqual(Object.keys(getTableColumns(schema[model])).sort(),["id",...Object.keys(table.fields)].sort());
    await db.select().from(schema[model]);
  }
  await t.test("local runtime grants restrict schema, ownership and budget changes",async()=>{
    await client.exec(`CREATE ROLE fixture_runtime;
      REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      GRANT SELECT, INSERT, UPDATE, DELETE ON "user", session, account, verification TO fixture_runtime;
      GRANT SELECT, INSERT, UPDATE ON auth_budget TO fixture_runtime;
      GRANT EXECUTE ON FUNCTION public.admit_auth(integer,integer,integer,integer,integer,integer) TO fixture_runtime;
      GRANT SELECT, INSERT, DELETE, UPDATE(name, updated_at) ON favorite TO fixture_runtime;
      GRANT SELECT, INSERT, UPDATE(full_at) ON favorite_budget TO fixture_runtime;
      SET ROLE fixture_runtime`);
    for(const sql of [
      "CREATE TABLE public.forbidden (id int)", "SELECT * FROM drizzle.__drizzle_migrations",
      "UPDATE favorite SET user_id=user_id", "UPDATE favorite SET lng_e6=0",
      "DELETE FROM favorite_budget", "DELETE FROM auth_budget","TRUNCATE favorite"
    ]) await assert.rejects(client.exec(sql), /permission denied/);
  });
  // Exercise the actual gateways below under the restricted role.
  const messages=[];
  const service=createService(db,config,async message=>{messages.push(message);});
  const instance=()=>gateway(config,()=>service,postgresLimiter(client.query.bind(client),config.core.secret));
  const handle=instance();
  const run=(path,body,cookie)=>call(handle,path,body,cookie);
  const password="synthetic test passphrase";
  const a={email:"alice@example.org",password},b={email:"bob@example.org",password};
  const signup="sign-up/email", login="sign-in/email";
  assert.equal((await run("account")).status,401);
  assert.equal((await run("update-user",{name:"X"})).status,401);
  assert.equal((await run(signup,{...a,name:"A"})).status,202);
  assert.equal((await run(login,a)).status,401);
  assert.equal((await run("send-verification-email",{email:a.email})).status,202);
  assert.equal(messages.length,2);
  assert.equal((await run("verify-email",{token:messages.at(-1).token})).status,200);
  const again=await run("verify-email",{token:messages.at(-1).token});
  assert.equal(cookies(again),"");
  assert.equal((await run("verify-email",{token:"invalid-link"})).status,400);
  const duplicate=instance();
  assert.equal((await call(duplicate,signup,{...a,name:"Duplicate"})).status,202);
  assert.equal((await db.select().from(schema.user)).length,1);
  assert.equal((await run(signup,{...b,name:"B"})).status,202);
  assert.equal((await run("verify-email",{token:messages.at(-1).token})).status,200);
  const res=await run(login,a);
  assert.equal(res.status,200);
  assert.ok(res.headers.get("set-cookie")?.includes("HttpOnly"));
  assert.deepEqual(await res.json(),{ok:true});
  const alice=cookies(res),bob=cookies(await run(login,b));
  const saved=favorites(config,()=>service,()=>db);
  const request=(cookie,body={action:"list"},source=origin)=>saved(new Request(origin+"/api/favorites",{
    method:"POST",headers:{cookie,origin:source,"content-type":"application/json"},body:JSON.stringify(body)
  }));
  await t.test("favorites verify session, scope every operation and reject stale account writes",async()=>{
    assert.equal((await request("")).status,401);
    assert.equal((await request(alice,{},"https://other.test")).status,403);
    const first=await request(alice);
    assert.match(first.headers.get("cache-control"),/no-store/);
    const {stamp,places}=await first.json();
    assert.deepEqual(places,[]);
    const save={action:"save",stamp,name:" Test pin ",address:"",approximate:false,point:[73.85,18.52]};
    for(const invalid of [{userId:"bob"},{point:[0,90]},{point:[181,0]},{name:"  "},{name:"a".repeat(101)},{address:"x".repeat(601)},{address:"x".repeat(8500)},{name:"a\u0000b"},{point:["0",0]}]){
      assert.equal((await request(alice,{...save,...invalid})).status,400);
    }
    const added=await request(alice,save);
    assert.equal(added.status,200);
    const [pin]=(await added.json()).places;
    assert.equal(pin.name,"Test pin");
    assert.deepEqual(pin.point,save.point);
    assert.equal(Object.hasOwn(pin,"userId"),false);
    assert.equal((await request(alice,{...save,point:[73.8500001,18.52]})).status,409);
    const other=await (await request(bob)).json();
    assert.deepEqual(other.places,[]);
    assert.equal((await request(bob,save)).status,401);
    for(const change of [{action:"rename",name:"Mine"},{action:"remove"}]){
      assert.equal((await request(bob,{...change,stamp:other.stamp,id:pin.id})).status,404);
    }
    assert.equal((await request(bob,{...save,stamp:other.stamp})).status,200);
    assert.equal((await request(alice,{action:"rename",stamp,id:pin.id,name:"Office"})).status,200);
    assert.equal((await (await request(alice)).json()).places[0].name,"Office");
    assert.equal((await (await request(bob)).json()).places[0].name,"Test pin");
    assert.deepEqual((await (await request(alice,{action:"remove",stamp,id:pin.id})).json()).places,[]);
    const [{id:userId}]=await db.select().from(schema.user).where(eq(schema.user.email,a.email));
    const rows=Array.from({length:50},(_,i)=>({id:crypto.randomUUID(),userId,slot:i+1,name:"Fixture",address:"",approximate:false,lng:i,lat:0}));
    await db.insert(schema.favorite).values(rows);
    assert.equal((await (await request(alice,save)).json()).error,"full");
    await assert.rejects(db.insert(schema.favorite).values({...rows[0],slot:51,id:crypto.randomUUID(),lng:51}));
    await request(alice,{action:"remove",stamp,id:rows[7].id});
    assert.equal((await (await request(alice,save)).json()).places.length,50);
    let limited;
    for(let i=0;i<18;i++){
      limited=await request(alice);
      if(limited.status===429)break;
    }
    assert.equal(limited.status,429);
    assert.equal(limited.headers.get("Retry-After"),"2");
    assert.equal((await request(bob)).status,200);
  });
  const profile=await run("account",undefined,alice);
  assert.match(profile.headers.get("cache-control"),/no-store/);
  assert.equal((await profile.json()).name,"A");
  assert.equal((await run("update-user",{name:"Other",userId:"b"},alice)).status,400);
  assert.equal((await run("update-user",{name:"New"},alice)).status,200);
  assert.equal((await (await run("account",undefined,alice)).json()).name,"New");
  assert.equal((await (await run("account",undefined,bob)).json()).name,"B");
  await assert.rejects(client.exec(`INSERT INTO account (id,user_id,provider_id,account_id)
    SELECT 'duplicate', user_id,provider_id,account_id FROM account LIMIT 1`));
  await assert.rejects(client.exec(`UPDATE account SET user_id='missing'`));
  const another=cookies(await run(login,a));
  assert.equal((await run("revoke-other-sessions",{},alice)).status,200);
  assert.equal((await run("account",undefined,another)).status,401);
  assert.equal((await run("sign-out",{},bob)).status,200);
  assert.equal((await run("account",undefined,bob)).status,401);
  assert.equal((await request(bob)).status,401);
  const recovery=instance();
  const unknown=await call(recovery,"request-password-reset",{email:"absent@example.org"});
  assert.equal(unknown.status,202);
  assert.deepEqual(await unknown.json(),{ok:true});
  assert.equal((await call(recovery,"request-password-reset",{email:a.email})).status,202);
  assert.equal(messages.at(-1).kind,"reset");
  const expired=messages.at(-1).token;
  await client.exec("UPDATE verification SET expires_at=now()-interval '1 day'");
  assert.equal((await run("reset-password",{token:expired,newPassword:password})).status,400);
  assert.equal((await call(recovery,"request-password-reset",{email:a.email})).status,202);
  const reset={token:messages.at(-1).token,newPassword:password+" changed"};
  assert.equal((await run("reset-password",reset)).status,200);
  assert.equal((await run("reset-password",reset)).status,400);
  assert.equal((await run("account",undefined,alice)).status,401);
  assert.equal((await run(login,a)).status,401);
  const fresh=cookies(await run(login,{...a,password:reset.newPassword}));
  assert.equal((await run("account",undefined,fresh)).status,200);
  await client.exec("UPDATE session SET expires_at=now()-interval '1 day'");
  assert.equal((await run("account",undefined,fresh)).status,401);
  assert.equal((await request(fresh)).status,401);
  assert.equal(service.options.account.accountLinking.enabled,false);
  const social=await run("sign-in/social",{});
  assert.equal(social.status,200);
  const url=new URL((await social.json()).url);
  assert.ok(url.searchParams.has("code_challenge")&&url.searchParams.has("state"));
  assert.equal(url.searchParams.get("redirect_uri"),origin+"/api/auth/callback/google");
  assert.equal((await run("request-password-reset",{email:a.email})).status,429);
  // Keep the limit check independent of elapsed password hashing time on CI.
  const limited=instance();
  await client.exec("UPDATE auth_budget SET full_at=now()+interval '80 seconds' WHERE slot BETWEEN 10 AND 65545");
  assert.equal((await call(limited,login,a)).status,429);
});

test("account deletion requires same-session fresh email proof and removes only the confirmed account",async t=>{
  const client=new PGlite();
  t.after(()=>client.close());
  const db=drizzle(client,{schema});
  await migrate(db,{migrationsFolder:"./drizzle"});
  await client.exec(`CREATE ROLE deletion_runtime;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "user", session, account, verification TO deletion_runtime;
    GRANT SELECT, INSERT, UPDATE ON auth_budget TO deletion_runtime;
    GRANT EXECUTE ON FUNCTION public.admit_auth(integer,integer,integer,integer,integer,integer) TO deletion_runtime;
    GRANT SELECT, INSERT, DELETE, UPDATE(name, updated_at) ON favorite TO deletion_runtime;
    GRANT SELECT, INSERT, UPDATE(full_at) ON favorite_budget TO deletion_runtime;
    SET ROLE deletion_runtime`);
  const messages=[];
  let failDelivery=false;
  const send=async message=>{messages.push(message);if(failDelivery&&message.kind==="delete-account")throw Error("fixture failure");};
  const service=createService(db,config,send);
  const admit=postgresLimiter(client.query.bind(client),config.core.secret);
  const create=(cfg=config)=>gateway(cfg,()=>service,admit,()=>true,accountDeletion(cfg,()=>service,()=>db,admit,send,()=>true));
  const handle=create();
  const run=(path,body,cookie,from)=>call(handle,path,body,cookie,from);
  const password="synthetic deletion fixture";
  async function signup(email) {
    assert.equal((await run("sign-up/email",{email,name:"Fixture",password})).status,202);
    assert.equal((await run("verify-email",{token:messages.at(-1).token})).status,200);
    return cookies(await run("sign-in/email",{email,password}));
  }
  const email="delete@example.org", otherEmail="retain@example.org";
  const first=await signup(email),second=await signup(otherEmail);
  const otherSession=cookies(await run("sign-in/email",{email,password}));
  const [{id}]=await db.select().from(schema.user).where(eq(schema.user.email,email));
  const [{id:otherId}]=await db.select().from(schema.user).where(eq(schema.user.email,otherEmail));
  // Model a Google-only account using synthetic linked DB records, no provider call.
  await db.delete(schema.account).where(eq(schema.account.userId,id));
  await db.insert(schema.account).values({id:"mock-google",userId:id,accountId:"mock-provider-id",providerId:"google"});
  await db.insert(schema.favorite).values([{id:"delete-pin",userId:id,slot:1,name:"Fixture",address:"",approximate:false,lng:0,lat:0},
    {id:"retain-pin",userId:otherId,slot:1,name:"Fixture",address:"",approximate:false,lng:0,lat:0}]);
  await db.insert(schema.favoriteBudget).values({userId:id,fullAt:new Date()});
  await db.insert(schema.verification).values({id:"reset-fixture",identifier:"synthetic-reset",value:id,expiresAt:new Date(Date.now()+60000)});
  const ask="request-account-deletion",cancel="cancel-account-deletion",finish="confirm-account-deletion";
  const proof=code=>({code,confirmation:"DELETE"});
  assert.equal((await run("delete-user",{},first)).status,404);
  assert.equal((await run(ask,{})).status,401);
  assert.equal((await run(ask,{},first,"https://other.invalid")).status,403);
  assert.equal((await run(ask,{email:otherEmail},first)).status,400);
  const noMail=create(configuration({...env,EMAIL_FROM:""}));
  assert.equal((await call(noMail,ask,{},first)).status,503);
  failDelivery=true;
  assert.equal((await run(ask,{},first)).status,503);
  const failedCode=messages.at(-1).token;
  failDelivery=false;
  assert.equal((await run(finish,proof(failedCode),first)).status,400);
  await client.exec("UPDATE auth_budget SET full_at=now()-interval '1 day'");
  const response=await run(ask,{},first);
  assert.equal(response.status,202);
  assert.deepEqual(await response.json(),{ok:true});
  assert.equal(messages.at(-1).email,email);
  assert.equal(messages.at(-1).kind,"delete-account");
  const code=messages.at(-1).token;
  const rows=await db.select().from(schema.verification);
  assert.ok(rows.every(row=>!row.value.includes(code)&&!row.identifier.includes(code)));
  assert.equal((await run(finish,{code,confirmation:"no"},first)).status,400);
  assert.equal((await run(finish,proof(code),otherSession)).status,400);
  assert.equal((await run(finish,proof(code),second)).status,400);
  assert.equal((await run(cancel,{},first)).status,200);
  assert.equal((await run(finish,proof(code),first)).status,400);
  // Reset fixture budget between independent scenarios, never production.
  await client.exec("UPDATE auth_budget SET full_at=now()-interval '1 day'");
  assert.equal((await run(ask,{},first)).status,202);
  const expired=messages.at(-1).token;
  assert.notEqual(expired,code);
  await client.exec("UPDATE verification SET expires_at=now()-interval '1 day' WHERE identifier LIKE 'skillmap-delete:%'");
  assert.equal((await run(finish,proof(expired),first)).status,400);
  assert.equal((await run(ask,{},first)).status,202);
  const finalCode=messages.at(-1).token;
  assert.equal((await run(ask,{},first)).status,429);
  const done=await run(finish,proof(finalCode),first);
  assert.equal(done.status,200);
  assert.match(done.headers.get("set-cookie"),/Max-Age=0/);
  assert.equal((await run(finish,proof(finalCode),first)).status,401);
  for(const table of [schema.account,schema.session,schema.favorite,schema.favoriteBudget]) {
    assert.equal((await db.select().from(table).where(eq(table.userId,id))).length,0);
  }
  assert.equal((await db.select().from(schema.user).where(eq(schema.user.id,id))).length,0);
  assert.equal((await db.select().from(schema.verification)).filter(row=>row.value===id||row.identifier.startsWith("skillmap-delete:")).length,0);
  assert.equal((await run("account",undefined,otherSession)).status,401);
  assert.equal((await run("account",undefined,second)).status,200);
  assert.equal((await db.select().from(schema.favorite).where(eq(schema.favorite.userId,otherId))).length,1);
  // Credential account uses the exact same fresh-email proof. Revocation
  // invalidates a proof from the revoked session before permanent deletion.
  assert.equal((await run(ask,{},second)).status,202);
  const oldCode=messages.at(-1).token;
  const retainedSession=cookies(await run("sign-in/email",{email:otherEmail,password}));
  assert.equal((await run("revoke-other-sessions",{},retainedSession)).status,200);
  assert.equal((await run(finish,proof(oldCode),second)).status,401);
  assert.equal((await run(finish,proof(oldCode),retainedSession)).status,400);
  assert.equal((await run(ask,{},retainedSession)).status,202);
  assert.equal((await run(finish,proof(messages.at(-1).token),retainedSession)).status,200);
  assert.equal((await db.select().from(schema.user)).length,0);
  assert.equal((await db.select().from(schema.favorite)).length,0);
});
