import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Sizes Chrome asks for; WXT adds `public/icon/<size>.png` to the manifest `icons`. */
export const ICON_SIZES = [16, 32, 48, 128] as const;
export type IconSize = (typeof ICON_SIZES)[number];

/** Chrome's guideline: the 128 px icon is 96 px of artwork centred in transparent padding. */
const STORE_ART = 96;

/** Sizes the toolbar shows: 16 px, and 32 px on 2x screens. They use the simplified artwork. */
const TOOLBAR_SIZES: readonly IconSize[] = [16, 32];

/** rsvg-convert arguments that render `size` into `outDir/<size>.png`. */
export function renderArgs(size: IconSize, outDir: string): string[] {
  const src = TOOLBAR_SIZES.includes(size)
    ? "brand/icon-16.svg"
    : "brand/icon.svg";
  const out = `${outDir}/${size}.png`;
  if (size !== 128) return ["-w", `${size}`, "-h", `${size}`, "-o", out, src];
  const pad = (size - STORE_ART) / 2;
  return [
    "-w",
    `${STORE_ART}`,
    "-h",
    `${STORE_ART}`,
    "--page-width",
    `${size}`,
    "--page-height",
    `${size}`,
    "--left",
    `${pad}`,
    "--top",
    `${pad}`,
    "-o",
    out,
    src,
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync("public/icon", { recursive: true });
  for (const size of ICON_SIZES)
    execFileSync("rsvg-convert", renderArgs(size, "public/icon"), {
      stdio: "inherit",
    });
  console.log(`icons: wrote public/icon/{${ICON_SIZES.join(",")}}.png`);
}
