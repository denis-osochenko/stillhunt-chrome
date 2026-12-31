import fs from "node:fs";
import path from "node:path";
import { build, type Rolldown } from "vite";
import { beforeAll, describe, expect, it } from "vitest";
import { parseHTML } from "../test/helpers/dom";

const root = path.resolve(__dirname, "..");

// The snippet as Google gives it.
const GOOGLE_TAG = `<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-PMDP9TXX"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
</script>`;

const scripts = (html: string, within = "") =>
  [...parseHTML(html).querySelectorAll(`${within} script`)].map((s) =>
    s.outerHTML.replace(/\s+/g, ""),
  );

describe("the Google tag", () => {
  const pages = new Map<string, string>();

  beforeAll(async () => {
    const built = (await build({
      configFile: path.join(root, "site/vite.config.ts"),
      logLevel: "silent",
      build: { write: false },
    })) as Rolldown.RolldownOutput;
    for (const f of built.output)
      if (f.type === "asset" && f.fileName.endsWith(".html"))
        pages.set(f.fileName, String(f.source));
  });

  it("is in the head of every built page, once, and is the page's only script", () => {
    expect([...pages.keys()].sort()).toEqual(["index.html", "privacy.html"]);
    for (const [file, html] of pages) {
      expect(scripts(html, "head"), file).toEqual(scripts(GOOGLE_TAG));
      // Counted in the raw text, so a script the parser skips is still seen.
      expect(html.match(/<script/gi), file).toHaveLength(2);
    }
  });

  it("is not on the file-picker page, which receives the Google token", () => {
    for (const file of ["picker/index.html", "picker/vite.config.ts"])
      expect(fs.readFileSync(path.join(root, file), "utf8"), file).not.toMatch(
        /google-?tag|google-analytics|gtag/i,
      );
  });
});
