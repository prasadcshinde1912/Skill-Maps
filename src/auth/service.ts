import {betterAuth} from "better-auth";
import {drizzleAdapter} from "better-auth/adapters/drizzle";
import type {NodePgDatabase} from "drizzle-orm/node-postgres";
import type {PgliteDatabase} from "drizzle-orm/pglite";
import {and,eq} from "drizzle-orm";
import * as schema from "../db/schema.ts";
import type {Config} from "./config.ts";
import type {Send} from "./mail.ts";
import {verifyGoogleIdentity} from "./google-beta.ts";

type Database = NodePgDatabase<typeof schema> | PgliteDatabase<typeof schema>;

export function createService(db:Database, config:Config, send:Send) {
  if (!config.core) throw Error("Missing account configuration");
  const {origin,secret}=config.core;
  const secure=origin.startsWith("https:");
  return betterAuth({
    appName:"SkillMap",baseURL:origin,basePath:"/api/auth",secret,trustedOrigins:[origin],
    database:drizzleAdapter(db,{provider:"pg",schema,transaction:true}),
    logger:{disabled:true},telemetry:{enabled:false},
    // The route applies budgets without inferring client IP from forwarding headers.
    rateLimit:{enabled:false},
    advanced:{
      useSecureCookies:secure, cookiePrefix:"skillmap",
      defaultCookieAttributes:{httpOnly:true,sameSite:"lax",secure,path:"/"},
      ipAddress:{disableIpTracking:true},
    },
    session:{expiresIn:7*86400,disableSessionRefresh:true,cookieCache:{enabled:false}},
    verification:{storeIdentifier:"hashed"},
    account:{
      accountLinking:{enabled:false,disableImplicitLinking:true},
      encryptOAuthTokens:true,storeStateStrategy:"database",updateAccountOnSignIn:false,
    },
    socialProviders:config.google ? {google:{
      clientId:config.google.clientId,clientSecret:config.google.clientSecret,requireEmailVerification:true,
      mapProfileToUser(profile) {
        return verifyGoogleIdentity(profile,config.google!.allowedEmails);
      },
    }} : {},
    emailAndPassword:{
      enabled:true,requireEmailVerification:true,autoSignIn:false,disableSignUp:!config.mail,
      minPasswordLength:12,maxPasswordLength:128,resetPasswordTokenExpiresIn:900,
      revokeSessionsOnPasswordReset:true,
      sendResetPassword:config.mail ? async ({user,token})=>{
        // Recovery must never add a password to a Google-only account.
        const [credential]=await db.select({id:schema.account.id}).from(schema.account)
          .where(and(eq(schema.account.userId,user.id),eq(schema.account.providerId,"credential"))).limit(1);
        if(credential) await send({kind:"reset",email:user.email,token});
      } : undefined,
      onPasswordReset:async ({user})=>send({kind:"changed",email:user.email}),
    },
    emailVerification:{
      sendOnSignUp:!!config.mail,sendOnSignIn:false,autoSignInAfterVerification:false,expiresIn:3600,
      sendVerificationEmail: config.mail ? async ({user,token})=>send({kind:"verify",email:user.email,token}) : undefined,
    },
  });
}
