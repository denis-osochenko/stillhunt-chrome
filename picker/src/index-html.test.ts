import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseHTML } from "../../test/helpers/dom";

const html = readFileSync("picker/index.html", "utf8");

function metaCsp(): string | null {
  const doc = parseHTML(html);
  return (
    doc
      .querySelector('meta[http-equiv="Content-Security-Policy"]')
      ?.getAttribute("content") ?? null
  );
}

describe("picker/index.html CSP", () => {
  it("has a CSP meta that allows only the Google hosts the Picker needs", () => {
    const csp = metaCsp();
    expect(csp).not.toBeNull();
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self' https://apis.google.com");
    expect(csp).toContain("frame-src https://docs.google.com");
    expect(csp).toContain("connect-src https://*.googleapis.com");
  });

  it("narrows style and image sources to the page and Google hosts", () => {
    const csp = metaCsp() ?? "";
    const directives = Object.fromEntries(
      csp.split(";").map((d) => {
        const [name, ...values] = d.trim().split(/\s+/);
        return [name, values];
      }),
    );
    expect(directives["style-src"]).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directives["img-src"]).toEqual([
      "'self'",
      "data:",
      "https://*.googleusercontent.com",
      "https://*.gstatic.com",
    ]);
    expect(csp).not.toMatch(/(^|[\s;])https:(\s|;|$)/);
    expect(directives["default-src"]).toEqual(["'none'"]);
    expect(directives["script-src"]).toEqual([
      "'self'",
      "https://apis.google.com",
    ]);
    expect(directives["frame-src"]).toEqual(["https://docs.google.com"]);
    expect(directives["font-src"]).toEqual(["'self'"]);
    expect(directives["connect-src"]).toEqual(["https://*.googleapis.com"]);
    expect(directives["base-uri"]).toEqual(["'none'"]);
    expect(directives["form-action"]).toEqual(["'none'"]);
    expect(Object.keys(directives)).toHaveLength(9);
  });

  it("the CSP sets base-uri and form-action", () => {
    const csp = metaCsp() ?? "";
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("form-action 'none'");
  });

  it("loads the TypeScript entry module", () => {
    const doc = parseHTML(html);
    expect(
      doc.querySelector('script[type="module"]')?.getAttribute("src"),
    ).toBe("./src/main.ts");
  });

  it("does not set a referrer policy (the API key is referrer-restricted)", () => {
    const doc = parseHTML(html);
    expect(doc.querySelector('meta[name="referrer"]')).toBeNull();
    expect(metaCsp()).not.toContain("referrer");
  });
});

const css = readFileSync("picker/src/picker.css", "utf8");

describe("picker styles", () => {
  const doc = () => parseHTML(html);

  it("takes its styles from the stylesheet the entry module imports, not from the page", () => {
    expect(doc().querySelector("style")).toBeNull();
    expect(readFileSync("picker/src/main.ts", "utf8")).toContain(
      'import "./picker.css";',
    );
    expect(metaCsp()).toContain("style-src 'self' 'unsafe-inline';");
  });

  it("shares the extension's font and tokens, and lets the CSP load the font from the page's own origin", () => {
    expect(css).toContain('@import "../../src/ui/styles/fonts.css";');
    expect(css).toContain('@import "../../src/ui/styles/tokens.css";');
    expect(css).toContain("font-family: var(--sh-font)");
    expect(metaCsp()).toContain("font-src 'self'");
  });

  it("has a dark theme and stops the ripple for reduced motion", () => {
    expect(css).toContain("@media (prefers-color-scheme: dark)");
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\)\s*{\s*\.ripple\s*{\s*animation: none/,
    );
    expect(css).toMatch(/body\.idle \.ripple\s*{\s*animation: none/);
  });

  it("themes the Picker wrapper Google adds to the page", () => {
    expect(css).toMatch(
      /\.picker-dialog-bg\s*{[^}]*background:\s*var\(--sh-bg\)\s*!important/,
    );
    expect(css).toMatch(
      /\.picker-dialog\s*{[^}]*background:\s*var\(--sh-bg\)\s*!important/,
    );
  });

  it("inverts the cross-origin Picker iframe only in dark mode", () => {
    const invert =
      /\.picker-dialog-content iframe\s*{\s*filter:\s*invert\(1\) hue-rotate\(180deg\)/;
    const dark = [
      ...css.matchAll(
        /@media \(prefers-color-scheme: dark\)\s*{([\s\S]*?)\n}/g,
      ),
    ].map((m) => m[1] ?? "");
    expect(dark.some((block) => invert.test(block))).toBe(true);
    const outsideDark = dark.reduce((s, block) => s.replace(block, ""), css);
    expect(outsideDark).not.toMatch(invert);
  });

  it("announces status changes and hides the icon from screen readers", () => {
    expect(doc().getElementById("status")?.getAttribute("role")).toBe("status");
    expect(doc().querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });
});
