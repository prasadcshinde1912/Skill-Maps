// Inspect Wrangler's actual multipart dry-run payload, not just intermediate files.
// Never print source, metadata values or matched credentials.
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { secret } from "./secret-pattern.mjs";

const privateName = /\b(?:BETTER_AUTH_SECRET|DATABASE_URL(?:_UNPOOLED)?|GEOAPIFY_API_KEY|GOOGLE_CLIENT_SECRET|RESEND_API_KEY|SKILLMAP_DIRECTORY_TOKEN|DISCOVERY_READ_TOKEN)\b/;
const credentials = /\b(?:sb_secret_|sk-proj-|AIza|xox[baprs]-)[\w-]{16,}|\beyJ[\w-]{12,}\.[\w-]{10,}\.[\w-]{12,}|(?:DIRECTORY_TOKEN|DISCOVERY_READ_TOKEN|CLIENT_SECRET|API_KEY|AUTH_SECRET|ACCESS_TOKEN)["']?\s*[:=]\s*["'][\w+/.=-]{16,}/i;
const sourceMap = /\bsourcesContent\b|sourceMappingURL\s*=\s*["']?(?:data:|https?:|\/\/)|["']mappings["']\s*:\s*["'][A-Za-z0-9+/;,]*["']/i;
const forbidden = /(?:^|\/)(?:\.env(?:\.|$)|\.dev\.vars|\.private\/)|\.(?:map|pem|key|db|sqlite)(?:\.|$)/i;

function inspect(bytes, browser) {
  const text = bytes.toString("utf8");
  if (sourceMap.test(text)) throw Error("Unexpected source map in build output");
  if (secret.test(text) || credentials.test(text) || (browser && privateName.test(text)))
    throw Error("Review potential credential exposure in build output");
}

for (const root of [".next/static", ".open-next/assets"]) {
  let count = 0;
  for (const name of readdirSync(root, { recursive: true })) {
    const path = join(root, name);
    const stat = lstatSync(path);
    if (stat.isDirectory()) continue;
    if (!stat.isFile() || forbidden.test(name)) throw Error("Unexpected public asset");
    inspect(readFileSync(path), true);
    count++;
  }
  if (!count) throw Error("Missing browser assets");
  console.log(root, count, "files checked");
}

const bundle = readFileSync(".wrangler/check.bundle");
const boundary = bundle.subarray(2, bundle.indexOf("\r\n")).toString();
const form = await new Response(bundle, {
  headers: { "content-type": "multipart/form-data; boundary=" + boundary },
}).formData();
const metadata = JSON.parse(form.get("metadata"));
const staging = process.argv.includes("--staging");
const standalone = (b) => b.type === "plain_text" && b.name === "SKILLMAP_STANDALONE" && b.text === "1";
if (staging && !metadata.bindings.some(standalone)) throw Error("Missing standalone staging flag");
if (metadata.main_module !== "entry.js" || [...form].length !== 2 ||
    metadata.bindings.some((b) => !["assets", "durable_object_namespace"].includes(b.type) &&
      !(staging && standalone(b))))
  throw Error("Review unexpected Worker modules or bindings");
const entry = form.get(metadata.main_module);
if (!(entry instanceof File) || entry.name !== metadata.main_module ||
    !Buffer.from(await entry.arrayBuffer()).equals(readFileSync(".wrangler/check/entry.js")))
  throw Error("Unexpected Worker entry module");
inspect(bundle, false);
console.log("Worker metadata and entry checked");
