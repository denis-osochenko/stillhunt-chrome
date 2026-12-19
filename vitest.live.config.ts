import { defineConfig } from "vitest/config";
import { LIVE_INCLUDE } from "./vitest.include";

// Opt-in suite against the real Google APIs (see test/live/README.md). Not part
// of `npm test` or the CI workflow: vitest.config.ts does not include
// test/live. Only scheduled.yml (weekly) runs it.
if ((process.env.SH_LIVE_TOKEN ?? "") === "")
  console.warn(
    "SH_LIVE_TOKEN is not set: live Sheets tests are skipped (see test/live/README.md).",
  );

export default defineConfig({
  test: {
    environment: "node",
    include: [...LIVE_INCLUDE],
    // Real network: one file at a time, steps in order.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
