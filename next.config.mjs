const dev = process.env.NODE_ENV === "development";
const policy = [
  "default-src 'self'", "base-uri 'none'", "frame-ancestors 'none'", "object-src 'none'",
  "form-action 'self'", "worker-src 'self' blob:",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data: https://tiles.openfreemap.org",
  `connect-src 'self' https://tiles.openfreemap.org${dev ? " ws://localhost:* ws://127.0.0.1:*" : ""}`,
].join("; ");

const config = {
  productionBrowserSourceMaps: false,
  env: { SKILLMAP_WORKERS_BUILD: process.env.SKILLMAP_WORKERS_BUILD === "1" ? "1" : "0" },
  poweredByHeader: false,
  logging: { incomingRequests: false },
  devIndicators: false,
  async headers() {
    return [{ source: "/:path*", headers: [
      {key:"Content-Security-Policy",value:policy},
      {key:"Referrer-Policy",value:"no-referrer"},
      {key:"X-Content-Type-Options",value:"nosniff"},
      {key:"X-Frame-Options",value:"DENY"},
      {key:"Permissions-Policy",value:"geolocation=(self), camera=(), microphone=()"},
    ]}];
  },
};
export default config;
