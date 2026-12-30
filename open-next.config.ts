import { defineCloudflareConfig } from "@opennextjs/cloudflare";

const config = {
  ...defineCloudflareConfig(),
  // Select the binding at compile time, including direct OpenNext CLI builds.
  buildCommand: "SKILLMAP_WORKERS_BUILD=1 npm run build",
};

export default config;
