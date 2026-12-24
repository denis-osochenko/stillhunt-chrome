// Test globs shared by the vitest configs and the tests that check them.
// Must stay import-free: importing vitest.config.ts from a test starts WxtVitest()'s
// async module loading, which outlives the test and fails CI at environment teardown.
export const DEFAULT_INCLUDE: readonly string[] = [
  "src/**/*.test.ts",
  "test/**/*.test.ts",
  "tools/**/*.test.ts",
  "picker/**/*.test.ts",
  "site/**/*.test.ts",
];

export const LIVE_INCLUDE: readonly string[] = ["test/live/**/*.live.ts"];

// Perf budget tests run on their own (`npm run perf`), never in the default run.
export const PERF_INCLUDE: readonly string[] = ["src/**/*.perf.test.ts"];
export const DEFAULT_EXCLUDE: readonly string[] = [
  "src/**/*.perf.test.ts",
  "test/office/**",
];

// LibreOffice reads what the Excel backend writes (`npm run test:office`, needs Docker).
export const OFFICE_INCLUDE: readonly string[] = [
  "test/office/*.office.test.ts",
];
