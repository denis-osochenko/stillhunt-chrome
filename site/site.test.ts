import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { TERMS_NOTE } from "../test/helpers/terms-note";
import { STORE_URL } from "../test/helpers/store-url";

const root = path.resolve(__dirname, "..");

// Tags become spaces, so a sentence split by an inline tag (e.g. a link
// ending a sentence) could gain a space before punctuation. Removing spaces
// before .,;: on both sides keeps word-for-word matching markup-independent.
const squeeze = (s: string) => s.replace(/ +([.,;:])/g, "$1");

function text(html: string): string {
  return squeeze(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(style|title)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&nbsp;/g, " ")
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, " ")
      .trim(),
  );
}

const read = (file: string) =>
  fs.readFileSync(path.join(root, "site", file), "utf8");

const LIMIT_USE =
  "Stillhunt's use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.";

describe("site pages", () => {
  it("the privacy policy carries the Limited Use sentence", () => {
    expect(text(read("privacy.html"))).toContain(squeeze(LIMIT_USE));
  });

  it("the privacy policy names drive.file and openid", () => {
    const policy = text(read("privacy.html"));
    expect(policy).toContain(
      "The extension asks for two Google permissions: drive.file and openid.",
    );
    expect(policy).toContain("not your name, email or profile");
  });

  it("the privacy policy lists the board's local data", () => {
    const t = text(read("privacy.html"));
    const stored = t.slice(
      t.indexOf("What is stored in your browser"),
      t.indexOf("Who receives tracker data on LinkedIn pages"),
    );
    expect(stored).toContain(
      "Your board view choices: the date filter, the selected statuses and whether the last column is expanded. The search text is never stored. They stay on this device.",
    );
    expect(stored).toContain(
      "The unfinished add-job form, with the company, title, link, salary and notes you typed. It stays on this device until you save or discard it.",
    );
    expect(stored).toContain(
      "A list of changes that failed to save to the sheet, with the company name, the error and the time. It stays on this device.",
    );
    expect(stored).toContain(
      "Your light or dark theme choice. It syncs through your Chrome profile, and a copy stays in this device's page storage so pages paint in the right colours at once.",
    );
  });

  it("the privacy policy says nothing is sold", () => {
    expect(text(read("privacy.html"))).toContain(
      "Your data is never sold or shared with anyone.",
    );
  });

  it("the privacy policy says who receives tracker data on LinkedIn pages", () => {
    const t = text(read("privacy.html"));
    expect(t).toContain(
      "Stillhunt's own content script, running in an isolated world in your browser, receives the company, title, status and added date of each tracker row and shows them inside closed shadow roots. LinkedIn's page scripts do not receive them.",
    );
    expect(t).not.toContain("LinkedIn job cards receive");
  });

  it("the privacy policy says the content script also receives the category colours", () => {
    expect(text(read("privacy.html"))).toContain(
      "The content script also receives the colours of your status categories",
    );
  });

  it("the privacy policy carries the effective date in the bar and links home", () => {
    const html = read("privacy.html");
    expect(html).toMatch(/<h1>Privacy policy<\/h1>\s*<p>Effective date: /);
    expect(html).toContain('<a href="index.html">Stillhunt homepage</a>');
    expect(html).not.toMatch(/class="footer">\s*Effective/);
  });

  it("the homepage describes the chip and keeps the support note", () => {
    const t = text(read("index.html"));
    expect(t).toContain(
      "Labels each dimmed card with a chip: your status in the colour you gave its category in the sheet, and when you added it.",
    );
    expect(t).toContain(
      "Source-available. LinkedIn is the first supported site; ask for yours or add it yourself.",
    );
    expect(t).not.toContain("reason");
  });

  it("the site stylesheet imports the extension's tokens and font and has no palette of its own", () => {
    const css = read("site.css");
    expect(css).toContain('@import "../src/ui/styles/fonts.css";');
    expect(css).toContain('@import "../src/ui/styles/tokens.css";');
    expect(css).not.toMatch(/--brand-/);
  });

  it("the homepage loads site.css before its own rules, so the hero layout wins", () => {
    const links = [
      ...read("index.html").matchAll(/<link rel="stylesheet" href="([^"]+)"/g),
    ].map((m) => m[1]);
    expect(links).toEqual(["home.css"]);
    expect(read("home.css")).toMatch(
      /^\/\*[^]*?\*\/\s*@import "\.\/site\.css";/,
    );
  });

  it("the phone layout of the hero comes after its desktop rules, so it wins", () => {
    const css = read("home.css");
    const phone = css.lastIndexOf("@media (max-width: 719px)");
    expect(phone).toBeGreaterThan(css.indexOf(".demo-layer {"));
    const block = css.slice(phone);
    for (const sel of [".top {", ".hero-copy {", ".demo-layer {"])
      expect(block).toContain(sel);
  });

  it("the homepage carries the not-affiliated line", () => {
    expect(text(read("index.html"))).toContain(
      "Stillhunt is an independent project. It is not affiliated with, endorsed by or sponsored by LinkedIn or Google.",
    );
  });

  it("the homepage carries the Google Search Console verification tag in its head", () => {
    const head = read("index.html").split("</head>")[0] ?? "";
    expect(head.replace(/\s+/g, " ")).toContain(
      '<meta name="google-site-verification" content="zrYAsajuNNot3O8cwEfXcBwmAyii7s976APsO4kZfrI" />',
    );
  });

  it("the homepage presents the Google Sheets tracker and names LinkedIn as the first supported site", () => {
    const html = read("index.html");
    const t = text(html);
    const intro = t.split("Is it safe?")[0];
    expect(intro).toMatch(/google sheet/i);
    expect(intro).toMatch(/first supported site/i);
    expect(html).not.toMatch(/<title>[^<]*for LinkedIn/i);
  });

  it("the homepage store button links to the published listing", () => {
    expect(read("index.html").replace(/\s+/g, " ")).toContain(
      `<a id="store-link" href="${STORE_URL}"`,
    );
  });

  it("the homepage carries the terms note", () => {
    expect(text(read("index.html"))).toContain(squeeze(TERMS_NOTE));
  });

  it("the homepage carries the add-a-job feature line", () => {
    expect(text(read("index.html"))).toContain(
      "Add any job page to your tracker from the toolbar: paste the company and title, and Stillhunt adds the row.",
    );
  });

  it("README and the homepage carry the safety note and never mention the terms", () => {
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain("## Is it safe?");
    expect(readme.toLowerCase()).not.toContain("user agreement");
    const t = text(read("index.html"));
    expect(t).toContain("Is it safe?");
    expect(t.toLowerCase()).not.toContain("user agreement");
  });

  it("the privacy policy says job sites are off until turned on", () => {
    expect(text(read("privacy.html"))).toContain(
      "unless you turn that site on",
    );
  });

  it("no page has a script tag or an http(s) resource other than links", () => {
    for (const file of ["index.html", "privacy.html", "site.css", "home.css"]) {
      const content = read(file);
      expect(content, `${file}: no script tags`).not.toMatch(/<script/i);
      // Every http(s) URL must live inside an <a href="...">; strip anchors
      // (the only allowed place) and require nothing else remains.
      const withoutAnchors = content.replace(/<a\b[^>]*>/gi, "");
      expect(withoutAnchors, `${file}: no http(s) outside links`).not.toMatch(
        /https?:\/\//,
      );
      expect(content, `${file}: no remote src`).not.toMatch(
        /src\s*=\s*["']?[^"'>]*https?:\/\//i,
      );
      expect(content, `${file}: no remote link href`).not.toMatch(
        /<link[^>]*href\s*=\s*["']https?:\/\//i,
      );
      expect(content, `${file}: no remote url()`).not.toMatch(
        /url\(\s*["']?https?:\/\//i,
      );
      // Protocol-relative URLs are external resources too; anchors are the
      // only allowed place, so check the same anchor-stripped content.
      expect(
        withoutAnchors,
        `${file}: no protocol-relative src/href`,
      ).not.toMatch(/\b(?:src|href)\s*=\s*["']\/\//i);
      expect(content, `${file}: no protocol-relative url()`).not.toMatch(
        /url\(\s*["']?\/\//i,
      );
    }
  });
});
