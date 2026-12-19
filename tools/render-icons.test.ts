import { describe, expect, it } from "vitest";
import { ICON_SIZES, renderArgs } from "./render-icons";

const arg = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe("renderArgs", () => {
  it("renders every size Chrome asks for", () => {
    expect([...ICON_SIZES]).toEqual([16, 32, 48, 128]);
  });

  it("uses the toolbar artwork at 16 and 32 px (1x and 2x toolbar) and the full one above", () => {
    for (const s of [16, 32] as const)
      expect(renderArgs(s, "out").at(-1)).toBe("brand/icon-16.svg");
    for (const s of [48, 128] as const)
      expect(renderArgs(s, "out").at(-1)).toBe("brand/icon.svg");
  });

  it("writes <outDir>/<size>.png at the full size, except 128", () => {
    for (const s of [16, 32, 48] as const) {
      const a = renderArgs(s, "out");
      expect(arg(a, "-o")).toBe(`out/${s}.png`);
      expect(arg(a, "-w")).toBe(`${s}`);
      expect(arg(a, "-h")).toBe(`${s}`);
      expect(a).not.toContain("--page-width");
    }
  });

  it("centres 96 px of artwork on a 128 px page", () => {
    const a = renderArgs(128, "out");
    expect(arg(a, "-o")).toBe("out/128.png");
    expect([arg(a, "-w"), arg(a, "-h")]).toEqual(["96", "96"]);
    expect([arg(a, "--page-width"), arg(a, "--page-height")]).toEqual([
      "128",
      "128",
    ]);
    expect([arg(a, "--left"), arg(a, "--top")]).toEqual(["16", "16"]);
  });
});
