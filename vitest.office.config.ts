import { defineConfig } from "vitest/config";
import { WxtVitest } from "wxt/testing/vitest-plugin";
import { OFFICE_INCLUDE } from "./vitest.include";

// `npm run test:office`: files the Excel backend writes, converted by a real
// LibreOffice in Docker. Opt-in locally, its own CI job; never in `npm test`.
process.env.TZ = "UTC";

export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    environment: "node",
    setupFiles: ["./test/setup.ts"],
    include: [...OFFICE_INCLUDE],
    testTimeout: 180_000,
  },
});
