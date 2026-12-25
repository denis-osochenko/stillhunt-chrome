import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { TERMS_NOTE } from "../helpers/terms-note";
import { STORE_URL } from "../helpers/store-url";
import { SITE_URL } from "@/config";

const root = path.resolve(__dirname, "../..");

describe("repository licence and community files", () => {
  it("LICENSE is PolyForm Noncommercial 1.0.0", () => {
    const license = fs.readFileSync(path.join(root, "LICENSE"), "utf8");
    expect(license).toContain("PolyForm Noncommercial License 1.0.0");
    expect(license).toContain(
      "Required Notice: Copyright (c) 2026 Denys Osochenko (https://github.com/denis-osochenko/stillhunt-chrome)",
    );
  });

  it("SECURITY.md names private vulnerability reporting", () => {
    const security = fs.readFileSync(path.join(root, "SECURITY.md"), "utf8");
    expect(security.toLowerCase()).toContain("private vulnerability reporting");
    expect(security).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
  });

  it("issue templates exist", () => {
    expect(
      fs.existsSync(path.join(root, ".github/ISSUE_TEMPLATE/bug_report.yml")),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(root, ".github/ISSUE_TEMPLATE/feature_request.yml"),
      ),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(root, ".github/PULL_REQUEST_TEMPLATE.md")),
    ).toBe(true);
  });

  it("README's install step links the published store listing", () => {
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain(`(${STORE_URL})`);
    expect(readme).not.toMatch(/EXTENSION_ID|placeholder/i);
  });

  it("README set-up starts with the storage choice and says what each storage needs", () => {
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    const setup = readme.slice(
      readme.indexOf("## Set up"),
      readme.indexOf("## Use"),
    );
    expect(setup).toMatch(/1\. \*\*Choose where your tracker lives\.\*\*/);
    expect(readme).toContain(
      "A Google account is needed only for Google Sheets.",
    );
    expect(readme).toContain(
      "Backing up and syncing an Excel file is up to you.",
    );
  });

  it("README Limits says what an Excel file may hold and to close it in Excel", () => {
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    const limits = readme.slice(
      readme.indexOf("### Limits"),
      readme.indexOf("## Privacy"),
    );
    expect(limits).toContain("digital signature");
    expect(limits).toContain(
      "Don't edit the file in Excel while you use Stillhunt. Changes made in both at the same time can be lost.",
    );
  });

  it("README links the privacy policy and carries the not-affiliated line", () => {
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain(`${SITE_URL}privacy.html`);
    expect(readme).toMatch(/not affiliated with, endorsed by or sponsored by/i);
  });

  it("README says the extension's own isolated content script, not LinkedIn's scripts, receives tracker data", () => {
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain("closed shadow roots");
    expect(readme).toContain("LinkedIn's page scripts do not receive them");
    expect(readme).not.toContain("A LinkedIn page's scripts can see");
  });

  it("branding.md makes no false claims", () => {
    const brand = fs.readFileSync(path.join(root, "docs/branding.md"), "utf8");
    expect(brand).not.toMatch(/open source|local file|logs every Apply/i);
  });

  it("README carries the terms note word for word", () => {
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain(TERMS_NOTE);
  });

  it("README's intro presents both storages and names LinkedIn as the first supported site", () => {
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    const intro = readme.split("## Is it safe?")[0];
    expect(intro).toContain(
      "Stillhunt organises your job search in a spreadsheet you own, an Excel file or a Google Sheet, and shows it on the job sites you browse.",
    );
    expect(intro).toMatch(/excel file/i);
    expect(intro).toMatch(/google sheet/i);
    expect(intro).toMatch(/job sites?/i);
    expect(intro).toMatch(/first supported site/i);
    expect(intro).not.toMatch(/for people searching for jobs on LinkedIn/i);
  });

  it("package.json and the manifest description do not frame the product as LinkedIn-only", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(root, "package.json"), "utf8"),
    );
    expect(pkg.description).toMatch(/google sheet/i);
    const cfg = fs.readFileSync(path.join(root, "wxt.config.ts"), "utf8");
    const m = /description:\s*\n?\s*"([^"]+)"/.exec(cfg);
    const desc = m?.[1] ?? "";
    expect(desc).not.toBe("");
    expect(desc.length).toBeLessThanOrEqual(132);
    expect(desc).toMatch(/google sheet/i);
  });

  it("the store listing name in branding.md names both storages", () => {
    const brand = fs.readFileSync(path.join(root, "docs/branding.md"), "utf8");
    expect(brand).toContain(
      "Store listing name: **Stillhunt – job search tracker in Excel or Google Sheets**.",
    );
  });

  it("the one-liner in branding.md names both storages", () => {
    const brand = fs.readFileSync(path.join(root, "docs/branding.md"), "utf8");
    expect(brand).toContain(
      "**One line:** Stillhunt organises your job search in a spreadsheet you own, an Excel file or a Google Sheet,",
    );
  });

  it("the bug report asks which storage the tracker uses", () => {
    const bug = fs.readFileSync(
      path.join(root, ".github/ISSUE_TEMPLATE/bug_report.yml"),
      "utf8",
    );
    expect(bug).toMatch(
      /type: dropdown\n\s+id: storage\n[^]*?options:\n\s+- Excel file\n\s+- Google Sheets/,
    );
  });

  it("the owner's release runbook stays out of the repository", () => {
    expect(fs.existsSync(path.join(root, "RELEASING.md"))).toBe(false);
  });

  it("docs/plans does not exist", () => {
    expect(fs.existsSync(path.join(root, "docs/plans"))).toBe(false);
  });
});
