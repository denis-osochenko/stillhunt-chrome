import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/ui/onboarding/Onboarding.svelte", "utf8");
const main = src.slice(
  src.indexOf("\n  main {") + 1,
  src.indexOf("}", src.indexOf("\n  main {")),
);

describe("set-up page layout", () => {
  it("keeps side margins on narrow windows and the 520px column on wide ones", () => {
    expect(main).toContain(
      "width: min(var(--sh-narrow-w), calc(100% - 2 * var(--sh-space-4)))",
    );
    expect(main).not.toContain("max-width: 100%");
  });
});
