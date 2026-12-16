import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { LINKEDIN_TERMS_NOTE } from "../src/ui/onboarding/terms";
import { SITE_URL } from "../src/config";

const root = path.resolve(__dirname, "..");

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

  it("branding.md makes no false claims and RELEASING.md holds a short description within 132 characters", () => {
    const brand = fs.readFileSync(path.join(root, "docs/branding.md"), "utf8");
    expect(brand).not.toMatch(/open source|local file|logs every Apply/i);
    const rel = fs.readFileSync(path.join(root, "RELEASING.md"), "utf8");
    const m = rel.match(/\*\*Short description\*\*[^`]*`([^`]+)`/);
    expect(m).not.toBeNull();
    expect(m?.[1]?.length ?? 0).toBeLessThanOrEqual(132);
  });

  it("RELEASING.md has the private-reporting and EXTENSION_ID steps; the README still holds the placeholder they refer to", () => {
    const rel = fs.readFileSync(path.join(root, "RELEASING.md"), "utf8");
    expect(rel).toMatch(/Private vulnerability reporting/);
    expect(rel).toMatch(/replace the `EXTENSION_ID` placeholder/);
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain("EXTENSION_ID");
  });

  it("README carries LINKEDIN_TERMS_NOTE word for word", () => {
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain(LINKEDIN_TERMS_NOTE);
  });

  it("RELEASING.md exists and names the consent-screen and API-key steps", () => {
    const file = path.join(root, "RELEASING.md");
    expect(fs.existsSync(file)).toBe(true);
    const text = fs.readFileSync(file, "utf8");
    expect(text).toMatch(/consent screen/i);
    expect(text).toMatch(/In production/);
    expect(text).toMatch(/API key/i);
    expect(text).toContain("PICKER_ALLOWED_ORIGINS");
    expect(text).toContain("npm run test:live");
  });

  it("docs/plans does not exist", () => {
    expect(fs.existsSync(path.join(root, "docs/plans"))).toBe(false);
  });
});
