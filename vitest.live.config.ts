import { defineConfig } from "vitest/config";
import { WxtVitest } from "wxt/testing/vitest-plugin";
import { LIVE_INCLUDE } from "./vitest.include";

// Opt-in suite against the real Google APIs (see test/live/README.md). Never
// part of `npm test` or CI: vitest.config.ts does not include test/live.
if ((process.env.SH_LIVE_TOKEN ?? "") === "")
  console.warn(
    "SH_LIVE_TOKEN is not set: live Sheets tests are skipped (see test/live/README.md).",
  );

export default defineConfig({
  plugins: [WxtVitest()], // resolves the `@/` imports, as in the other configs
  test: {
    environment: "node",
    include: [...LIVE_INCLUDE],
    // Real network: one file at a time, steps in order.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
