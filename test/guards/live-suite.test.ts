import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(__dirname, "../..");

// The live suite is opt-in, so nothing else would notice that it stopped loading.
describe("the live suite", () => {
  it("loads, and without a token skips and exits 0", () => {
    const out = execFileSync(
      process.execPath,
      [
        path.join(root, "node_modules/vitest/vitest.mjs"),
        "run",
        "--config",
        "vitest.live.config.ts",
      ],
      {
        cwd: root,
        env: { ...process.env, SH_LIVE_TOKEN: "", NO_COLOR: "1" },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    expect(out).toMatch(/Tests\s+\d+ skipped/);
  }, 60_000);
});
