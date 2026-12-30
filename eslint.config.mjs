import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";
const config = [...next, ...ts, {ignores:[".npm/**",".open-next/**",".wrangler/**",".private/**","coverage/**","public/maplibre/**"]}];
export default config;
