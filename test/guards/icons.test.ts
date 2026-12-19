import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ICON_SIZES } from "@@/tools/render-icons";

/** Width, height and the RGBA of the top-left pixel of an 8-bit RGBA PNG. */
function inspectPng(file: string) {
  const buf = readFileSync(file);
  expect(buf.subarray(1, 4).toString("ascii")).toBe("PNG");
  const idat: Buffer[] = [];
  let width = 0;
  let height = 0;
  for (let at = 8; at < buf.length;) {
    const len = buf.readUInt32BE(at);
    const type = buf.subarray(at + 4, at + 8).toString("ascii");
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      expect([data[8], data[9]]).toEqual([8, 6]); // 8-bit RGBA
    }
    if (type === "IDAT") idat.push(data);
    at += 12 + len;
  }
  // Row 0, pixel 0 is stored as-is under every filter type (no left or upper neighbour).
  const raw = inflateSync(Buffer.concat(idat));
  return { width, height, topLeft: [...raw.subarray(1, 5)] };
}

const brand = readFileSync("docs/branding.md", "utf8");
const hex = (token: string) =>
  new RegExp(`\`${token}\`\\s*\\|\\s*\`(#[0-9A-Fa-f]{6})\``).exec(brand)?.[1];

describe("extension icons", () => {
  it.each([...ICON_SIZES])(
    "public/icon/%i.png is a square PNG of that size",
    (size) => {
      const png = inspectPng(`public/icon/${size}.png`);
      expect([png.width, png.height]).toEqual([size, size]);
    },
  );

  it("leaves transparent padding around the 128 px icon", () => {
    expect(inspectPng("public/icon/128.png").topLeft[3]).toBe(0);
  });

  it("draws the same pine mark in the icon, the settings heading and the picker", () => {
    const ink = hex("brand-ink")?.toLowerCase();
    const paper = hex("brand-paper")?.toLowerCase();
    const dawn = hex("brand-dawn")?.toLowerCase();
    for (const file of [
      "brand/icon.svg",
      "brand/icon-16.svg",
      "picker/index.html",
    ]) {
      const svg = readFileSync(file, "utf8").toLowerCase();
      expect(svg, file).toMatch(new RegExp(`<rect[^>]*fill="${ink}"`));
      expect(svg, file).toContain(`stroke="${paper}"`);
      expect(svg, file).toContain(`fill="${dawn}"`);
    }
    // Mark.svelte takes its colours from the theme tokens, which hold the brand values.
    const mark = readFileSync("src/ui/kit/Mark.svelte", "utf8");
    expect(mark).toContain("fill: var(--sh-ink)");
    expect(mark).toContain("stroke: var(--sh-paper)");
    expect(mark).toContain("fill: var(--sh-dawn)");
    const tokens = readFileSync("src/ui/styles/tokens.css", "utf8");
    expect(tokens).toContain(`--sh-ink: ${ink};`);
    expect(tokens).toContain(`--sh-paper: ${paper};`);
    expect(tokens).toContain(`--sh-dawn: ${dawn};`);
  });

  it("draws the toolbar icon centred with a moss rim, so it reads on Chrome's dark toolbar", () => {
    const svg = readFileSync("brand/icon-16.svg", "utf8").toLowerCase();
    const moss = hex("brand-moss")?.toLowerCase();
    expect(svg).toMatch(new RegExp(`<rect[^>]*stroke="${moss}"`));
    for (const circle of svg.match(/<circle[^>]*>/g) ?? []) {
      expect(circle).toContain('cx="8"');
      expect(circle).toContain('cy="8"');
      expect(circle).not.toContain("opacity");
    }
  });

  it("drops the outer ripple at 16 px", () => {
    const count = (f: string) =>
      readFileSync(f, "utf8").match(/<circle[^>]*stroke=/g)?.length ?? 0;
    expect(count("brand/icon.svg")).toBe(2);
    expect(count("brand/icon-16.svg")).toBe(1);
  });
});
