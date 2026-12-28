import { providers } from "../src/transit/registry.ts";
import {execFileSync} from "node:child_process";
import {existsSync,readFileSync,readdirSync,lstatSync} from "node:fs";
const git = (...args) => execFileSync("git",args,{encoding:"utf8"});
const files = git("ls-files","-co","--exclude-standard","-z").split("\0").filter(Boolean);
const ignored = git("ls-files","-ci","--exclude-standard");
const secret = /-----BEGIN (?:\w+ )*PRIVATE KEY-----|postgres(?:ql)?:\/\/[^/\s]+:[^/\s]+@|\b(?:gh[pousr]_|github_pat_|AKIA|sk_live_|re_)[a-zA-Z0-9_]{16,}|(?:SECRET|API_KEY|DATABASE_URL|(?<!current-)PASSWORD|ACCESS_TOKEN)["']?\s*[:=]\s*["'][\w+/.=-]{12,}|^\s*\w*(?:SECRET|API_KEY|DATABASE_URL|PASSWORD|ACCESS_TOKEN)\s*=\s*[\w+/.=-]{12,}/i;
let failed = Boolean(ignored);
if (failed) console.error("Ignored paths already tracked");
for(const path of [".env",".env.local",".dev.vars","x.key","x.db","private/data",".private/transit/bus.zip","backups/test"]) {
  git("check-ignore","-q",path);
}
const approved = new Set(["NOTICE.txt"]);
for (const region of providers) {
  for (const source of region.schedules) {
    if (source.distribution === "public") approved.add(source.file);
  }
}
for (const file of readdirSync("public/transit", {withFileTypes:true})) {
  if (!file.isFile() || !approved.has(file.name))
    throw Error("Review redistribution rights before publishing transit data");
}
const bundle=".next/static";
if(existsSync(bundle)) files.push(...readdirSync(bundle,{recursive:true}).map(p=>`${bundle}/${p}`));
else if(process.argv.includes("--bundle")) throw Error("Build required");
if(existsSync("public/maplibre")) files.push(...readdirSync("public/maplibre").map(p=>`public/maplibre/${p}`));
for (const path of files) {
  if(!existsSync(path)||!lstatSync(path).isFile()) continue;
  const text=readFileSync(path,"utf8");
  if(text.split("\n").some(line=>secret.test(line))||/(^|\/)(\.env|\.dev\.vars)(?!\.example$)(\.|$)/.test(path) ||
    (path.startsWith("src/") && !text.includes('import "server-only"') && /process\.env\.(?!NEXT_PUBLIC_|NODE_ENV)\w+/.test(text)) ||
    (path.startsWith(bundle) && /\b(?:BETTER_AUTH_SECRET|DATABASE_URL_UNPOOLED|DATABASE_URL|GEOAPIFY_API_KEY|RESEND_API_KEY|GOOGLE_CLIENT_SECRET)\b/.test(text))) {
    failed=true;
    console.error("Review possible exposure:",path);
  }
}
if(failed) process.exit(1);
console.log("Ignore, tracking and pattern checks passed",existsSync(bundle)?"including browser assets":"(source only)");
