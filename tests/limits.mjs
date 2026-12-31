import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Pool} from "pg";
import {PGlite} from "@electric-sql/pglite";
import {drizzle} from "drizzle-orm/pglite";
import {migrate} from "drizzle-orm/pglite/migrator";
import {postgresLimiter} from "../src/auth/limits.ts";
import {gateway} from "../src/auth/gateway.ts";

const key="in-memory admission fixture only";
const cleanup=readFileSync("scripts/prune-auth.sql","utf8");
const migration=readFileSync("drizzle/0001_auth_budget.sql","utf8");
const login="sign-in/email", recovery="request-password-reset";
const origin="http://localhost:3000";
const config={core:{origin,secret:key},google:{},mail:{}};
function post(handle,path,body,n=0){
  return handle(new Request(`${origin}/api/auth/${path}`,{method:"POST",body:JSON.stringify(body),
    headers:{origin,"content-type":"application/json","x-forwarded-for":`192.0.2.${n}`,"cf-connecting-ip":`192.0.2.${n}`}}));
}
async function memory(t){
  const db=new PGlite("memory://");
  t.after(()=>db.close());
  await migrate(drizzle(db),{migrationsFolder:"drizzle"});
  return db;
}
const instance=db=>postgresLimiter(db.query.bind(db),key);

test("admission rejects malformed budgets before writing either scope",async t=>{
  const db=await memory(t);
  const call=args=>db.query("SELECT public.admit_auth($1,$2,$3,$4,$5,$6) AS ok",args);
  const invalid=args=>assert.rejects(call(args),/Invalid budget/);
  const valid=[0,8,1000,10,2,5000];
  for(let i=0;i<valid.length;i++) await invalid(valid.with(i,null));
  for(const slot of [-2147483648,9,393226,2147483647]) await invalid(valid.with(3,slot));
  for(const quota of [0,101]) await invalid(valid.with(4,quota));
  for(const spacing of [99,1200001]) await invalid(valid.with(5,spacing));
  const owners=[0,1,2,3,8,9];
  for(const [range,id] of owners.entries()){
    await invalid([id,8,1000,null,null,null]);
    for(let other=0;other<6;other++) if(other!==range)
      await invalid([id,8,1000,10+other*65536,2,5000]);
  }
  for(const id of [4,5,6,7]){
    for(const params of [[10,null,null],[null,1,null],[null,null,100],[10,1,100]])
      await invalid([id,8,1000,...params]);
  }
  assert.deepEqual((await db.query("SELECT * FROM auth_budget")).rows,[]);
  for(const [range,id] of owners.entries()){
    for(const offset of [0,65535])
      assert.equal((await call([id,8,1000,10+range*65536+offset,2,5000])).rows[0].ok,true);
  }
  for(const id of [4,5,6,7]) assert.equal((await call([id,8,1000,null,null,null])).rows[0].ok,true);
});

test("equivalent mail outcomes share response and timing floor; failures stay visible",async()=>{
  const signup="sign-up/email", resend="send-verification-email";
  async function request(path,status,code){
    const handle=gateway(config,()=>({handler:async()=>Response.json({code},{status,
      headers:{"set-cookie":"fixture=private"}})}),async()=>0);
    const body={email:"mail@example.org"};
    if(path===signup) Object.assign(body,{name:"Fixture",password:"fixture".repeat(2)});
    return post(handle,path,body);
  }
  await Promise.all([
    [signup,200],[signup,422,"USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"],
    [resend,200],[resend,400,"EMAIL_ALREADY_VERIFIED"],[resend,400,"EMAIL_MISMATCH"],
    [recovery,200],[recovery,404,"USER_NOT_FOUND"],
  ].map(async args=>{
    const start=performance.now();
    const res=await request(...args);
    assert.ok(performance.now()-start>=345);
    assert.equal(res.status,202);
    assert.deepEqual(await res.json(),{ok:true});
    assert.equal(res.headers.has("set-cookie"),false);
    assert.match(res.headers.get("cache-control"),/no-store/);
  }));
  await Promise.all([
    [signup,422,"FAILED_TO_CREATE_USER",503],[signup,400,"INVALID_PASSWORD",400],
    [resend,400,"VERIFICATION_EMAIL_NOT_ENABLED",503],[recovery,500,"USER_NOT_FOUND",503],
    [recovery,429,"USER_NOT_FOUND",429],
  ].map(async ([path,status,code,expected])=>{
    const res=await request(path,status,code);
    assert.equal(res.status,expected);
    assert.equal(res.headers.has("set-cookie"),false);
    assert.ok(!(await res.text()).includes(code));
  }));
});

test("bounded HMAC namespaces and configuration",async()=>{
  const slots=new Set();
  const take=postgresLimiter(async(sql,args)=>{
    assert.doesNotMatch(JSON.stringify([sql,args]),/@|example|sensitive/);
    assert.ok(args[3]>=10&&args[3]<65546);
    slots.add(args[3]);
    return {rows:[{allowed:true}]};
  },key);
  for(let i=0;i<66000;i++) await take(login,`sensitive${i}@example.org`);
  assert.ok(slots.size<=65536&&slots.size>30000);
  for(const factor of ["0","5","1.2","NaN","","-1"]) assert.throws(()=>postgresLimiter(null,key,factor));
  await assert.rejects(take(login));
  await assert.rejects(postgresLimiter(async()=>({rows:[]}),key)(login,"x"));
});

async function exercise(clients){
  const limits=clients.map(instance);
  const started=performance.now();
  const replies=await Promise.all(Array.from({length:24},(_,i)=>limits[i%limits.length](recovery,"Target@example.org")));
  console.log(`24 admissions (${new Set(clients).size} connection sources): ${(performance.now()-started).toFixed(1)} ms`);
  assert.equal(replies.filter(x=>!x).length,2);
  assert.equal(replies.filter(x=>x===300).length,22);
  const again=instance(clients[0]);
  assert.equal(await again(recovery,"target@example.org"),300);
  // Subject rejections have left exactly three service permits.
  for(let i=0;i<3;i++) assert.equal(await again(recovery,`other${i}@example.org`),0);
  const count=async()=>Number((await clients[0].query("SELECT count(*) AS n FROM auth_budget WHERE slot>=10")).rows[0].n);
  const before=await count();
  for(let i=0;i<20;i++) assert.equal(await again(recovery,`denied${i}@example.org`),300);
  assert.equal(await count(),before);
  await clients[0].query(`INSERT INTO auth_budget SELECT i,now()-interval '1 hour' FROM generate_series(300000,300599) i`);
  await Promise.all([clients[0].query(cleanup),clients.at(-1).query(cleanup)]);
  assert.equal(await count(),before+88);
  assert.equal(await again("send-verification-email","target@example.org"),0);
}

test("PGlite serialized interleaving, atomic scopes, restart and bounded cleanup",async t=>{
  const db=await memory(t);
  await exercise([db,db]);
  await assert.rejects(db.query("INSERT INTO auth_budget VALUES (393226,now())"));
  await assert.rejects(db.query("INSERT INTO auth_budget VALUES (12,'infinity')"));
  // Exhaustion never increments a counter or pushes the deadline forward.
  const take=instance(db);
  for(let i=0;i<8;i++) assert.equal(await take(login,"abc"),0);
  const debt=async()=> (await db.query("SELECT full_at::text FROM auth_budget WHERE slot BETWEEN 10 AND 65545")).rows;
  const before=await debt();
  for(let i=0;i<25;i++) assert.equal(await take(login,"abc"),10);
  assert.deepEqual(await debt(),before);
  // Move database debt back by one tick: no window-boundary double burst.
  await db.query("UPDATE auth_budget SET full_at=full_at-interval '10 seconds' WHERE slot BETWEEN 10 AND 65545");
  assert.equal(await take(login,"abc"),0);
  assert.equal(await take(login,"abc"),10);
  await db.query("UPDATE auth_budget SET full_at=now() WHERE slot BETWEEN 10 AND 65545");
  assert.equal(await take(login,"abc"),0);
});

test("invoker grants, endpoint boundaries, isolation and bounded retry scaling",async t=>{
  const db=await memory(t);
  await db.exec(`CREATE ROLE fixture_runtime;
    GRANT SELECT, INSERT, UPDATE ON public.auth_budget TO fixture_runtime;
    GRANT EXECUTE ON FUNCTION public.admit_auth(integer,integer,integer,integer,integer,integer) TO fixture_runtime;
    SET ROLE fixture_runtime`);
  const take=postgresLimiter(db.query.bind(db),key,"4");
  for(const [action,burst,retry] of [
    ["sign-up/email",2,1200],["send-verification-email",2,1200],[recovery,2,1200],
    ["update-user",4,60],["revoke-other-sessions",6,20],["reset-password",6,20],
    ["verify-email",12,8],["sign-in/social",10,12],["callback/google",20,6],
  ]){
    for(let i=0;i<burst;i++) assert.equal(await take(action,"same"),0);
    assert.equal(await take(action,"same"),retry);
  }
  await assert.rejects(db.query(cleanup),/permission denied/);
});

test("gateway ignores forwarding, charges success, hides eligibility and protects callbacks",async t=>{
  const db=await memory(t);
  let calls=0;
  const handle=gateway(config,()=>({handler:async()=>{calls++;return Response.json({ok:true});}}),instance(db));
  for(const email of ["exists@example.org","absent@example.org"]){
    for(let i=0;i<3;i++){
      const res=await post(handle,recovery,{email:i===2?email.toUpperCase():email},i);
      assert.equal(res.status,i===2?429:202);
      assert.deepEqual(await res.json(),i===2?{error:"Request declined"}:{ok:true});
      assert.equal(res.headers.get("retry-after"),i===2?"300":null);
      assert.match(res.headers.get("cache-control"),/no-store/);
    }
  }
  assert.equal(calls,4);
  assert.equal((await post(handle,login,{email:"exists@example.org",password:"test"})).status,200);
  assert.equal((await post(handle,login,{email:"x".repeat(9000)})).status,400);
  const callback=new Request(origin+"/api/auth/callback/google?state=synthetic");
  const blocked=gateway(config,()=>{assert.fail();},async()=>2);
  const res=await blocked(callback);
  assert.equal(res.status,429);
  assert.equal(res.headers.get("retry-after"),"2");
  assert.equal(res.headers.has("set-cookie"),false);
});

test("outage closes sensitive operations but preserves reads and self-termination",async()=>{
  const handler=async()=>Response.json({user:{id:"a",emailVerified:true},session:{userId:"a",expiresAt:new Date(Date.now()+60000)}});
  const handle=gateway(config,()=>({handler}),postgresLimiter(async()=>{throw Error("private failure");},key));
  for(const [path,body] of [[login,{email:"a@example.org",password:"x"}],["update-user",{name:"X"}],
    ["sign-in/social",{}],["verify-email",{token:"synthetic-token"}],["reset-password",{token:"synthetic-token",newPassword:"test".repeat(4)}]]){
    const res=await post(handle,path,body);
    assert.equal(res.status,503);
    assert.doesNotMatch(await res.text(),/private failure/);
  }
  for(const path of ["account","status"]) assert.equal((await handle(new Request(`${origin}/api/auth/${path}`))).status,200);
  for(const path of ["sign-out","revoke-other-sessions"]) assert.equal((await post(handle,path,{})).status,200);
});

// Never accepts a connection string. Private temporary Unix socket, TCP disabled.
const bin=process.env.SKILLMAP_TEST_PG_BIN||spawnSync("pg_config",["--bindir"],{encoding:"utf8"}).stdout?.trim();
test("native PostgreSQL: independent connections and concurrent cleanup",
  {skip:!bin||spawnSync(join(bin,"initdb"),["--version"]).status!==0?"No local initdb":false},async t=>{
    const dir=mkdtempSync(join(tmpdir(),"skillmap-test-"));
    const data=join(dir,"data");
    const run=(cmd,...args)=>execFileSync(join(bin,cmd),args,{env:{PATH:process.env.PATH,LC_ALL:"C"}});
    run("initdb","-D",data,"-U","fixture","-A","trust","-E","UTF8");
    run("pg_ctl","-D",data,"-l",join(dir,"log"),"-o",`-h '' -k ${dir}`,"-w","start");
    const pools=Array.from({length:4},()=>new Pool({host:dir,port:5432,database:"postgres",user:"fixture",max:1,ssl:false}));
    t.after(async()=>{
      await Promise.all(pools.map(p=>p.end()));
      run("pg_ctl","-D",data,"-w","stop");
      rmSync(dir,{recursive:true});
    });
    for(const pool of pools){
      const {rows}=await pool.query("SELECT current_setting('data_directory') AS path, inet_server_addr() AS addr, current_user AS role");
      assert.deepEqual(rows,[{path:data,addr:null,role:"fixture"}]);
    }
    await pools[0].query(migration);
    await exercise(pools);
  });
