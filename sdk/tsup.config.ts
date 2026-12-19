import { defineConfig } from "tsup";

// Published build: one ESM bundle with type declarations. viem and zod stay external peers of the user's app.
export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  dts: true,
  target: "es2022",
  platform: "neutral",
  sourcemap: true,
  clean: true,
  external: ["viem", "zod"],
});
