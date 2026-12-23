import { defineConfig } from "tsup";

// Published build: one ESM file for node. The SDK, the MCP SDK, viem and zod are installed beside it;
// project.config.json sits outside this package, so it is built into the file.
export default defineConfig({
  entry: { server: "src/server.ts" },
  format: ["esm"],
  target: "node20",
  platform: "node",
  clean: true,
  external: ["@netrona/sdk", "@modelcontextprotocol/sdk", "viem", "zod"],
});
