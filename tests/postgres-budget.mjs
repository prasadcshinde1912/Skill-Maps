import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { postgresBudget, budgetConnection, POSTGRES_BUDGET_DEADLINE_MS } from "../src/map/postgresBudget.ts";
import { navigate } from "../src/map/navigation.ts";

test("standalone PostgreSQL reserve and settle are bounded, persistent, scope-isolated and fail closed", async t => {
  const client = new PGlite();
  t.after(()=>client.close());
  await migrate(drizzle(client), {migrationsFolder:"./drizzle"});
  await client.exec(`CREATE ROLE budget_fixture;
    GRANT USAGE ON SCHEMA public TO budget_fixture;
    SET ROLE budget_fixture`);
  const query = client.query.bind(client);
  await assert.rejects(query("SELECT public.reserve_request_budget($1,$2)",["navigation",true]),/permission denied/);
  await client.exec(`RESET ROLE;
    GRANT EXECUTE ON FUNCTION public.reserve_request_budget(text,boolean) TO budget_fixture;
    GRANT EXECUTE ON FUNCTION public.settle_request_budget(text,uuid,double precision) TO budget_fixture;
    SET ROLE budget_fixture`);
  const reserve = postgresBudget(query);
  await assert.rejects(reserve("navigation",true),/not provisioned/);
  // Owner-only explicit provisioning; the migration itself created no scope.
  await client.exec("RESET ROLE; INSERT INTO request_budget_scope VALUES ('navigation',1),('experts',2); SET ROLE budget_fixture");
  await assert.rejects(reserve("experts",false),/not provisioned/);
  for (const sql of ["SELECT * FROM request_budget_attempt","SELECT * FROM request_budget_scope",
    "UPDATE request_budget_scope SET version=1","DELETE FROM request_budget_attempt",
    "CREATE TABLE denied_budget(id integer)","TRUNCATE request_budget_attempt"])
    await assert.rejects(client.exec(sql),/permission denied/);
  await client.exec("RESET ROLE; UPDATE request_budget_scope SET version=1 WHERE scope='experts'; SET ROLE budget_fixture");
  // PGlite serializes simultaneous queries against the same fixture. Native
  // PostgreSQL row locks serialize independent connections in production.
  const issued = (await Promise.all(Array.from({length:12},()=>reserve("navigation",true)))).filter(Boolean);
  assert.equal(issued.length,4);
  const reopened = postgresBudget(query);
  assert.equal(await reopened("navigation",false),null);
  const another = await reopened("experts",false);
  assert.ok(another);
  await assert.rejects(another(1));
  const first = issued[0];
  for (const invalid of [0,-1,Infinity,NaN,50000001]) await assert.rejects(first(invalid));
  const outcomes = await Promise.allSettled([first(500000),first(1)]);
  assert.equal(outcomes.filter(x=>x.status==="fulfilled").length,1);
  await assert.rejects(first(1));
  // Move fixture rows back with the owner; no client-supplied clock is accepted.
  await client.exec("RESET ROLE; UPDATE request_budget_attempt SET reserved_at=clock_timestamp()-interval '2 seconds'; SET ROLE budget_fixture");
  const raw = await query("SELECT public.reserve_request_budget($1,$2) AS ticket",["navigation",true]);
  const ticket = raw.rows[0].ticket;
  assert.equal((await query("SELECT public.settle_request_budget($1,$2,$3) AS settled",["experts",ticket,1])).rows[0].settled,false);
  await client.exec("RESET ROLE; UPDATE request_budget_attempt SET reserved_at=clock_timestamp()-interval '25 hours'; SET ROLE budget_fixture");
  await assert.rejects(issued[1](1));
  assert.ok(await reopened("navigation",true));
  await client.exec(`RESET ROLE;
    DELETE FROM request_budget_attempt WHERE scope='navigation';
    INSERT INTO request_budget_attempt
      SELECT gen_random_uuid(),'navigation',clock_timestamp()-interval '2 seconds',101,true FROM generate_series(1,23);
    INSERT INTO request_budget_attempt VALUES(gen_random_uuid(),'navigation',clock_timestamp()-interval '2 seconds',76,true);
    SET ROLE budget_fixture`);
  assert.equal(await reopened("navigation",true),null);
  assert.ok(await reopened("navigation",false));
  assert.equal(await reopened("navigation",false),null);
  // Exact hold boundary and settlement at maximum distance retire the ticket.
  await client.exec(`RESET ROLE; DELETE FROM request_budget_attempt WHERE scope='navigation';
    INSERT INTO request_budget_attempt
      SELECT gen_random_uuid(),'navigation',clock_timestamp()-interval '2 seconds',100,true FROM generate_series(1,22);
    INSERT INTO request_budget_attempt VALUES(gen_random_uuid(),'navigation',clock_timestamp()-interval '2 seconds',99,true);
    SET ROLE budget_fixture`);
  const full = await reopened("navigation",true);
  assert.ok(full); assert.equal(await reopened("navigation",false),null);
  await full(50000000);
  await assert.rejects(full(1));
  assert.equal(await reopened("navigation",false),null);
  await client.exec("RESET ROLE; UPDATE request_budget_attempt SET reserved_at=clock_timestamp()-interval '25 hours'; SET ROLE budget_fixture");
  assert.ok(await reopened("navigation",false));
  // Removed scopes never grant fresh allowance, even after reopening.
  await client.exec("RESET ROLE; DELETE FROM request_budget_attempt WHERE scope='navigation'; DELETE FROM request_budget_scope WHERE scope='navigation'; SET ROLE budget_fixture");
  await assert.rejects(reopened("navigation",true),/not provisioned/);
});

test("PostgreSQL quota adapter rejects invalid config, malformed responses and no retry on outage",async()=>{
  const url = ["postgresql:","//budget",":fixture","@localhost/db"].join("");
  assert.equal(budgetConnection(url+"?sslmode=require"),url);
  for(const bad of [undefined,"","https://example.org",url+"?sslmode=disable",url+"?options=bad",url+"#bad",url+"?channel_binding=disable"])
    assert.throws(()=>budgetConnection(bad));
  assert.throws(()=>budgetConnection(url,url+"?sslmode=require"),/Separate/);
  for(const ticket of [undefined,true,1,"invalid"]) await assert.rejects(postgresBudget(async()=>({rows:[{ticket}]}))("navigation",true));
  let called=0;
  await assert.rejects(postgresBudget(async()=>{called++;throw Error("Fixture offline");})("navigation",true));
  assert.equal(called,1);
});

test("actual standalone Node admission refuses missing PostgreSQL config before provider request", t=>{
  const dir=mkdtempSync(join(tmpdir(),"skillmap-postgres-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const budget=new URL("../src/map/requestBudget.ts",import.meta.url).href;
  const navigation=new URL("../src/map/navigation.ts",import.meta.url).href;
  const script=`import {reserve} from ${JSON.stringify(budget)};
    import {navigate} from ${JSON.stringify(navigation)};
    let calls=0;
    const result=await navigate(new Request("https://fixture.invalid/api/navigation",{method:"POST",headers:{host:"fixture.invalid",origin:"https://fixture.invalid","content-type":"application/json"},body:JSON.stringify({action:"search",text:"Pune"})}),"fixture",(routing)=>reserve("navigation",routing),async()=>{calls++;throw Error("must not call");});
    console.log(result.status,calls);`;
  for (const env of [
    {SKILLMAP_STANDALONE:"1",SKILLMAP_BUDGET_BACKEND:"postgres"},
    {SKILLMAP_BUDGET_BACKEND:"postgres"},
    {SKILLMAP_STANDALONE:"1",SKILLMAP_BUDGET_BACKEND:"invalid"},
    {SKILLMAP_STANDALONE:"1",SKILLMAP_BUDGET_DATABASE_URL:"invalid"},
    {SKILLMAP_STANDALONE:"1",SKILLMAP_BUDGET_BACKEND:"postgres",SKILLMAP_BUDGET_DATABASE_URL:"invalid",SKILLMAP_BUDGET_DIR:dir},
  ]) {
    const output=execFileSync(process.execPath,["--conditions=react-server","--input-type=module","-e",script],{cwd:dir,env,encoding:"utf8",stdio:"pipe"});
    assert.equal(output.trim(),"503 0");
    assert.equal(existsSync(join(dir,".navigation.db")),false);
  }
});

test("cold PostgreSQL reservation can wake before one provider dispatch", async () => {
  let reservations=0, providerCalls=0;
  const reserve=postgresBudget(async()=>{
    reservations++;
    await new Promise(resolve=>setTimeout(resolve,2200));
    return {rows:[{ticket:"550e8400-e29b-41d4-a716-446655440000"}]};
  });
  const result=await navigate(new Request("https://fixture.invalid/api/navigation",{
    method:"POST",headers:{host:"fixture.invalid",origin:"https://fixture.invalid","content-type":"application/json"},
    body:JSON.stringify({action:"search",text:"Pune"})
  }),"fixture",routing=>reserve("navigation",routing),async()=>{
    providerCalls++;
    return Response.json({results:[{formatted:"Pune",lat:18.52,lon:73.85}]});
  });
  assert.equal(result.status,200);
  assert.equal(reservations,1);
  assert.equal(providerCalls,1);
});

test("quota deadline fails closed without retry or upstream dispatch", async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  let reservations=0, providerCalls=0, resolveLate;
  const reserve=postgresBudget(()=>{
    reservations++;
    return new Promise(resolve=>{resolveLate=resolve});
  });
  const pending=navigate(new Request("https://fixture.invalid/api/navigation",{
    method:"POST",headers:{host:"fixture.invalid",origin:"https://fixture.invalid","content-type":"application/json"},
    body:JSON.stringify({action:"search",text:"Pune"})
  }),"fixture",routing=>reserve("navigation",routing),async()=>{
    providerCalls++;
    throw Error("must not dispatch");
  });
  // Read the body and enter the quota call before moving the fake clock.
  for(let i=0; i<10 && !resolveLate; i++) await new Promise(setImmediate);
  assert.equal(reservations,1);
  t.mock.timers.tick(POSTGRES_BUDGET_DEADLINE_MS);
  assert.equal((await pending).status,503);
  resolveLate({rows:[{ticket:"550e8400-e29b-41d4-a716-446655440000"}]});
  await Promise.resolve();
  assert.equal(reservations,1);
  assert.equal(providerCalls,0);
});
