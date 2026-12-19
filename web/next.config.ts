import type { NextConfig } from "next";
import project from "../project.config.json";

const config: NextConfig = {
  transpilePackages: ["@netrona/sdk"],
  poweredByHeader: false,
  images: { formats: ["image/avif", "image/webp"] },
  // Old hosts send every page to the same path on the main site (308). /api/* keeps answering there for existing API and MCP users.
  async redirects() {
    const main = project.site.replace(/\/$/, "");
    return project.siteAliases
      .map((a) => new URL(a).host)
      .map((host) => ({ source: "/:path((?!api/).*)", has: [{ type: "host" as const, value: host }], destination: `${main}/:path`, permanent: true }));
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
