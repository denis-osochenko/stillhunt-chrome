import { configDefaults, defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { svelteTesting } from "@testing-library/svelte/vite";
import { WxtVitest } from "wxt/testing/vitest-plugin";
import { DEFAULT_EXCLUDE, DEFAULT_INCLUDE } from "./vitest.include";

process.env.TZ = "UTC";

export default defineConfig({
  // Keep svelteTesting's auto-cleanup on: with isolate: false a setup import
  // inside a test file runs only once per worker, so later files would skip
  // cleanup. Config setup files run for every file.
  plugins: [WxtVitest(), svelte(), svelteTesting()],
  test: {
    // Node by default: happy-dom costs ~200ms per file. DOM tests opt in with a
    // `// @vitest-environment happy-dom` docblock on line 1.
    environment: "node",
    setupFiles: ["./test/setup.ts"],
    // `?inline` CSS (the shadow-root stylesheet) must keep its text in tests.
    css: { include: [/src\/content\/ui\.css/] },
    // Reuse workers across files instead of spawning one per file (CI: ~2.5x
    // faster). Files share module state: tests must not leak globals, timers
    // or module-level state.
    isolate: false,
    include: [...DEFAULT_INCLUDE],
    // Perf budget tests are timing-sensitive; they run via `npm run perf` only.
    exclude: [...configDefaults.exclude, ...DEFAULT_EXCLUDE],
    coverage: {
      provider: "v8",
      include: [
        "src/**/*.{ts,svelte}",
        "tools/**/*.ts",
        "picker/src/**/*.{ts,svelte}",
      ],
      exclude: [
        "**/*.test.ts",
        "**/*.d.ts",
        "e2e/**",
        "test/**",
        "picker/dist/**",
      ],
      // Measured 2026-12-16: lines 96.72, branches 90.14; floors sit 2 below, rounded down.
      thresholds: { lines: 94, branches: 88 },
    },
  },
});
