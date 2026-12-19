import { defineConfig } from "@playwright/test";

// Browser-only checks of the built extension (`npm run build` first).
// Extensions need a persistent context, which e2e/fixtures.ts creates per test with its own temp profile, so tests run fully parallel.
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  retries: 0,
  timeout: 30_000,
  reporter: [["list"]],
});
