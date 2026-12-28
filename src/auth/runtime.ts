import "server-only";
import {after} from "next/server";
import {Pool} from "pg";
import {drizzle} from "drizzle-orm/node-postgres";
import * as schema from "../db/schema.ts";
import {configuration} from "./config.ts";
import {createService} from "./service.ts";
import {deliver} from "./mail.ts";
import {postgresLimiter,type Limiter} from "./limits.ts";

export const config=configuration(process.env);
const shared=globalThis as typeof globalThis & {skillMapPool?:Pool};
let service:ReturnType<typeof createService>|undefined;
let mailRetryAt=0;
export const mailAvailable=()=>Date.now()>=mailRetryAt;

function pool() {
  if(!config.core) throw Error("Accounts unavailable");
  const {database}=config.core;
  const url=new URL(database);
  // pg URL flags can override the TLS options. Always verify the server certificate.
  url.search="";
  if(!shared.skillMapPool) {
    shared.skillMapPool=new Pool({
      connectionString:url.href,ssl:{rejectUnauthorized:true},enableChannelBinding:true,
      max:4,idleTimeoutMillis:20000,connectionTimeoutMillis:15000,query_timeout:10000,
      allowExitOnIdle:true,
    });
    shared.skillMapPool.on("error",()=>console.error("Idle database connection interrupted"));
  }
  return shared.skillMapPool;
}

let limiter:Limiter|undefined;
export const admit:Limiter=async (action,identity)=>{
  if(!config.core) throw Error("Accounts unavailable");
  limiter??=postgresLimiter((sql,args)=>{
    const db=pool();
    if(db.waitingCount>=4) throw Error("Database busy");
    return db.query(sql,args);
  },config.core.secret,process.env.AUTH_REFILL_FACTOR);
  return limiter(action,identity);
};

export function getDatabase() {
  const client=pool();
  if(client.waitingCount>=4) throw Error("Database busy");
  return drizzle(client,{schema});
}

export function getService() {
  if(service) return service;
  if(!config.core) throw Error("Accounts unavailable");
  const {origin}=config.core;
  const db=drizzle(pool(),{schema});
  service=createService(db,config,async message=>{
    const mail=config.mail;
    if(!mail) return;
    // Keep provider timing and outcomes out of public account-enumeration responses.
    after(async ()=>{
      const result=await deliver(mail,origin,message);
      if(result!=="accepted") {
        mailRetryAt=Date.now()+60000;
        console.error("Account notification:",result);
      }
    });
  });
  return service;
}
