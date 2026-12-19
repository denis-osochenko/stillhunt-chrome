import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { svelteTesting } from "@testing-library/svelte/vite";
import { WxtVitest } from "wxt/testing/vitest-plugin";
import { PERF_INCLUDE } from "./vitest.include";

// Perf budget tests (`npm run perf`): timing-sensitive, never part of
// `npm test` or coverage (vitest.config.ts excludes them via DEFAULT_EXCLUDE).
// Same environment and plugins as the default config so the tests behave the same.
process.env.TZ = "UTC";

export default defineConfig({
  plugins: [WxtVitest(), svelte(), svelteTesting()],
  test: {
    environment: "node",
    setupFiles: ["./test/setup.ts"],
    css: { include: [/src\/content\/ui\.css/] },
    isolate: false,
    include: [...PERF_INCLUDE],
  },
});
