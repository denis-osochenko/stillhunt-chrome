import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseHTML } from "../test/helpers/dom";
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
      .replace(/<(style|title|script)\b[\s\S]*?<\/\1>/gi, " ")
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

// The Google tag, the only script the website may load.
const GOOGLE_TAG = `<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-PMDP9TXX"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
</script>`;

// Layout, quotes and optional semicolons are the formatter's choice, not the snippet's.
const compact = (s: string) => s.replace(/[\s;]+/g, "").replace(/'/g, '"');

const scripts = (html: string, within = "") =>
  [...parseHTML(html).querySelectorAll(`${within} script`)].map((s) =>
    compact(s.outerHTML),
  );

function withoutScripts(html: string): string {
  const doc = parseHTML(html);
  for (const s of doc.querySelectorAll("script")) s.remove();
  return doc.documentElement.outerHTML;
}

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
      "A list of changes that failed to save to the tracker, with the company or detail name, the error and the time. It stays on this device.",
    );
    expect(stored).toContain(
      "Your light or dark theme choice. It syncs through your Chrome profile, and a copy stays in this device's page storage so pages paint in the right colours at once.",
    );
  });

  it("the privacy policy says what an Excel tracker reads, sends and keeps, and that the Google sections are for Google Sheets", () => {
    const t = text(read("privacy.html"));
    for (const s of [
      "Stillhunt reads and writes only the file you choose and sends nothing to Google or anyone else.",
      "If you keep the file in a folder your cloud storage syncs, that service uploads it under your agreement with it.",
      "The browser keeps a copy of the tracker and a reference to the file",
      "The file's name and the storage type sync through your Chrome profile.",
      "This section, the file-picker page and Google API Services apply only if you keep your tracker in Google Sheets.",
    ])
      expect(t).toContain(s);
  });

  it("the homepage and the README say where set-up starts, who needs a Google account and who backs up the file", () => {
    const t = text(read("index.html"));
    expect(t).toContain(
      "Set-up starts with one question: where should your tracker live?",
    );
    expect(t).toContain("with no limits and no Google account");
    expect(t).toContain("Backing it up and syncing it is up to you");
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain("1. **Choose where your tracker lives.**");
    expect(readme).toContain(
      "A Google account is needed only if you keep your tracker in Google Sheets.",
    );
    expect(readme).toContain("backing the file up and syncing it is up to you");
  });

  it("the store name and the manifest description are the ones of the product requirements", () => {
    const html = read("index.html").replace(/\s+/g, " ");
    expect(html).toContain(
      "<title>Stillhunt – job search tracker in Excel or Google Sheets</title>",
    );
    expect(html).toContain(
      `content="Organise your job search in an Excel file or Google Sheet you own. Optionally, see each job's status on job sites like LinkedIn."`,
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

  it("the homepage describes the chip and says LinkedIn is the first supported site", () => {
    const t = text(read("index.html"));
    expect(t).toContain(
      "Labels each dimmed card with a chip: your status in the colour you gave its category in the spreadsheet, and when you added it.",
    );
    expect(t).toContain(
      "LinkedIn is the first supported site. This view is off until you turn it on",
    );
    expect(t).toContain(
      "Your job site isn't listed? Ask for it or add it yourself.",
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
      /^\/\*[^]*?\*\/\s*@import "\.\/site\.css";\s*@import "\.\/illus\.css";\s*@import "\.\/tour\.css";/,
    );
  });

  it("the narrow layouts come after the desktop hero rules, so they win", () => {
    const css = read("home.css");
    const desktop = css.indexOf(".hero {");
    expect(desktop).toBeGreaterThan(0);
    for (const q of ["@media (max-width: 999px)", "@media (max-width: 719px)"])
      expect(css.indexOf(q), q).toBeGreaterThan(desktop);
    expect(css.slice(css.lastIndexOf("@media (max-width: 719px)"))).toContain(
      ".hero {",
    );
  });

  it("the homepage leads with the board and adding a job; the job-site view comes after the spreadsheet", () => {
    const heads = [...read("index.html").matchAll(/<h2>([^<]+)<\/h2>/g)].map(
      (m) => (m[1] ?? "").replace(/\s+/g, " "),
    );
    expect(heads).toEqual([
      "How a job gets on your board",
      "Work from the board",
      "Excel file or Google Sheet",
      "The spreadsheet stays yours",
      "Optional: your tracker on LinkedIn",
      "Is it safe?",
    ]);
  });

  it("the homepage follows a job in four numbered steps, from the posting to the board", () => {
    const html = read("index.html");
    const ol = html.slice(
      html.indexOf('<ol class="journey">'),
      html.indexOf("</ol>"),
    );
    expect(ol.match(/<li>/g)?.length).toBe(4);
    const t = text(ol);
    for (const step of [
      "Open the posting, on any job site.",
      "Click Stillhunt in the toolbar.",
      "Add to tracker writes a new row to your spreadsheet.",
      "The job is a card on your board",
    ])
      expect(t).toContain(step);
    expect(text(html)).toContain(
      "On the board, + Add job opens the same form.",
    );
  });

  it("the homepage describes moving and editing jobs on the board", () => {
    const t = text(read("index.html"));
    expect(t).toContain(
      "See every application on a board and move it along in a click; the spreadsheet stays yours.",
    );
    expect(t).toContain("Drag a card onto the exact status.");
    expect(t).toContain("Open a card to edit any field.");
    expect(t).toContain("It never deletes a job.");
    expect(t).not.toContain("never deletes a row");
  });

  it("the hero is the headline, one sentence and the button, centred on the pond ripples", () => {
    const html = read("index.html");
    const hero = html.slice(
      html.indexOf('<div class="container hero">'),
      html.indexOf("</header>"),
    );
    expect(hero).toContain("<h1>");
    expect(text(hero)).toContain(
      "Stillhunt keeps your tracker in your own Excel file or Google Sheet and shows it as a board you work from.",
    );
    const cta = hero.slice(hero.indexOf('<div class="cta">'));
    expect(cta).toMatch(/<span class="pond" aria-hidden="true"/);
    expect(cta).toContain('id="store-link"');
    expect(hero).not.toContain("hero-note");
    // The rings centre on the dot: its left offset is the button's left padding plus half the dot.
    const css = read("home.css");
    const store = /\n\.store \{([^}]*)\}/.exec(css)?.[1] ?? "";
    const dot = /\n\.store::before \{([^}]*)\}/.exec(css)?.[1] ?? "";
    const ring = /\n\.pond i \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(store).toMatch(/padding: 0 var\(--sh-space-5\)/);
    expect(dot).toMatch(/width: 10px/);
    expect(ring).toMatch(/left: calc\(var\(--sh-space-5\) \+ 5px\)/);
    for (const h of [
      "Excel file or Google Sheet",
      "The spreadsheet stays yours",
      "Optional: your tracker on LinkedIn",
      "Is it safe?",
    ]) {
      const sec = html.slice(html.indexOf(`<h2>${h}</h2>`));
      expect(sec, h).toMatch(/^<h2>[^<]*<\/h2>\s*<div class="prose cols/);
    }
  });

  it("the homepage says there are no servers and links the source and the policy", () => {
    const t = text(read("index.html"));
    expect(t).toContain(
      "There are no servers: the extension runs entirely in your browser. With an Excel file it talks to nobody; with Google Sheets, only to Google.",
    );
    expect(t).toContain("Dimmed cards stay readable and clickable");
  });

  it("both pages draw the mark from brand/icon.svg, as a block so it has a size", () => {
    for (const page of ["index.html", "privacy.html"])
      expect(read(page), page).toContain(
        '<span class="mark" aria-hidden="true"></span>',
      );
    const mark = /\n\.mark \{([^}]*)\}/.exec(read("site.css"))?.[1] ?? "";
    expect(mark).toContain('url("../brand/icon.svg")');
    expect(mark).toMatch(/display:\s*block/);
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

  it("the homepage presents both storages and names LinkedIn as the first supported site", () => {
    const html = read("index.html");
    const t = text(html);
    const intro = t.split("Is it safe?")[0];
    expect(intro).toMatch(/excel file or google sheet/i);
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

  it("the homepage carries the My details line", () => {
    expect(text(read("index.html"))).toContain(
      "Keep what you paste often in your spreadsheet, and copy it from the popup in one click.",
    );
    expect(text(read("index.html"))).toContain(
      "Tracker Statuses Categories Settings My details",
    );
  });

  it("the privacy policy says where My details are kept and that job sites do not get them", () => {
    const t = text(read("privacy.html"));
    const [stored = "", received = ""] = t
      .slice(t.indexOf("What is stored in your browser"))
      .split("Who receives tracker data on LinkedIn pages");
    // Changes wait for a file as for a sheet.
    expect(stored).toContain(
      "pending changes that haven't reached your tracker yet",
    );
    expect(stored).toContain(
      "The copy of your tracker includes the details you saved under My details, such as your email or phone number. A detail you remove is kept with the rest of its row for up to a day, so that Undo can bring it back.",
    );
    expect(received).toContain(
      "It does not receive the details you saved under My details.",
    );
  });

  it("the homepage carries the add-a-job feature line", () => {
    expect(text(read("index.html"))).toContain(
      "Add any job page to your tracker from the toolbar: paste the company and title, and Stillhunt adds the row.",
    );
  });

  it("the README counts and names what Stillhunt does and the tabs of the tracker", () => {
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain("and does five things:");
    expect(readme).toContain(
      "- Keep what you paste often in your spreadsheet, and copy it from the popup in one click.",
    );
    expect(readme).toMatch(/five tabs: .*`Settings` and `My details`/);
  });

  it("README and the homepage carry the safety note and never mention the terms", () => {
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain("## Is it safe?");
    expect(readme.toLowerCase()).not.toContain("user agreement");
    const t = text(read("index.html"));
    expect(t).toContain("Is it safe?");
    expect(t.toLowerCase()).not.toContain("user agreement");
  });

  it("the privacy policy sums up each section in a margin note, before the Google API and contact sections", () => {
    const html = read("privacy.html");
    const sections = html.split('<section class="section">').slice(1);
    const noted = sections.filter((s) => s.includes('<p class="in-short">'));
    expect(noted.length).toBe(8);
    for (const s of noted) {
      // The note is the section's last child, after the policy text.
      expect(s.indexOf('<p class="in-short">')).toBeGreaterThan(
        s.indexOf('<div class="prose">'),
      );
      expect(s.slice(s.indexOf('<p class="in-short">'))).toMatch(
        /^<p class="in-short">[^<]+<\/p>\s*<\/section>/,
      );
    }
    for (const h of ["Google API Services", "Contact"])
      expect(sections.find((s) => s.includes(`<h2>${h}</h2>`))).not.toContain(
        "in-short",
      );
    expect(text(html)).toContain(
      "Read only on sites you turn on, and never sent anywhere.",
    );
  });

  it("the privacy policy says job sites are off until turned on", () => {
    expect(text(read("privacy.html"))).toContain(
      "unless you turn that site on",
    );
  });

  it("both pages load the Google tag once, in the head", () => {
    for (const file of ["index.html", "privacy.html"]) {
      const html = read(file);
      expect(scripts(html, "head"), file).toEqual(scripts(GOOGLE_TAG));
      expect(scripts(html), file).toHaveLength(2);
    }
  });

  it("the file-picker page, which receives the Google token, does not load the Google tag", () => {
    const picker = fs.readFileSync(
      path.join(root, "picker/index.html"),
      "utf8",
    );
    expect(picker).not.toMatch(/googletagmanager|google-analytics|gtag/i);
  });

  it("besides the Google tag, no page has a script tag or an http(s) resource other than links", () => {
    for (const file of [
      "index.html",
      "privacy.html",
      "site.css",
      "home.css",
      "illus.css",
      "tour.css",
    ]) {
      const raw = read(file);
      const isPage = file.endsWith(".html");
      // Counted in the raw text, so a script the parser skips is still seen.
      expect(
        raw.match(/<script/gi) ?? [],
        `${file}: no other script tags`,
      ).toHaveLength(isPage ? 2 : 0);
      const content = isPage ? withoutScripts(raw) : raw;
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
