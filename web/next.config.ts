import path from "node:path";
import type { NextConfig } from "next";
import project from "../project.config.json";

const config: NextConfig = {
  // Self-hosted builds (NEXT_OUTPUT=standalone) ship server.js with only the traced dependencies; Vercel ignores this.
  ...(process.env.NEXT_OUTPUT === "standalone"
    ? { output: "standalone" as const, outputFileTracingRoot: path.join(__dirname, "..") }
    : {}),
  transpilePackages: ["@netrona/sdk"],
  // The release folder on the server is read only: regenerated pages stay in memory instead of failing to write (ENOENT).
  experimental: { isrFlushToDisk: false },
  // `pnpm build` runs tsc before next build: checking inside it adds about 1 GB on top of the bundler's own memory.
  typescript: { ignoreBuildErrors: true },
  poweredByHeader: false,
  images: { formats: ["image/avif", "image/webp"] },
  // Old hosts send every page to the same path on the main site (308). /api/* keeps answering there for existing API and MCP users.
  async redirects() {
    const main = project.site.replace(/\/$/, "");
    const aliases = project.siteAliases
      .map((a) => new URL(a).host)
      .map((host) => ({ source: "/:path((?!api/).*)", has: [{ type: "host" as const, value: host }], destination: `${main}/:path`, permanent: true }));
    return [...aliases, { source: "/ntr", destination: "/pass", permanent: true }];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default config;
