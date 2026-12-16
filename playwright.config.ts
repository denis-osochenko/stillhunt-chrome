import { defineConfig } from "@playwright/test";

// Smoke test of the built extension (`WXT_PICKER_URL=https://picker.invalid/ npm run build` first).
// Extensions need a persistent context, which e2e/fixtures.ts creates; one worker keeps one browser.
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  reporter: [["list"]],
});
