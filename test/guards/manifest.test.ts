import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { GOOGLE_SCOPES, PRODUCT_NAME, SITE_URL } from "@/config";

const file = path.resolve(__dirname, "../../.output/chrome-mv3/manifest.json");
const built = fs.existsSync(file);
if (!built)
  console.warn(
    `manifest test skipped: ${file} is missing (run "npm run build" first)`,
  );

describe.skipIf(!built)("built manifest", () => {
  const m = built ? JSON.parse(fs.readFileSync(file, "utf8")) : {};

  it("has the expected identity and permissions", () => {
    expect(m.manifest_version).toBe(3);
    expect(m.name).toBe(
      `${PRODUCT_NAME} – job search tracker in Excel or Google Sheets`,
    );
    expect(m.short_name).toBe(PRODUCT_NAME);
    expect(m.description).toBe(
      "Organise your job search in an Excel file or Google Sheet you own. Optionally, see each job's status on job sites like LinkedIn.",
    );
    expect(m.description.length).toBeLessThanOrEqual(132);
    expect(m.permissions).toEqual([
      "storage",
      "identity",
      "activeTab",
      "scripting",
    ]);
    expect(m.host_permissions).toEqual([
      "https://sheets.googleapis.com/*",
      "https://www.googleapis.com/drive/v3/files/*",
    ]);
  });

  it("has a toolbar action, minimum Chrome and homepage", () => {
    expect(m.action).toEqual({
      default_title: PRODUCT_NAME,
      default_popup: "popup.html",
    });
    expect(m.minimum_chrome_version).toBe("140");
    expect(m.homepage_url).toBe(SITE_URL);
  });

  it("has no linkedin host permission", () => {
    expect(JSON.stringify(m.host_permissions)).not.toContain("linkedin");
  });

  it("declares no web_accessible_resources and no externally_connectable", () => {
    expect(m.web_accessible_resources).toBeUndefined();
    expect(m.externally_connectable).toBeUndefined();
  });

  it("declares the extension icons", () => {
    expect(m.icons).toEqual({
      16: "icon/16.png",
      32: "icon/32.png",
      48: "icon/48.png",
      128: "icon/128.png",
    });
  });

  it("builds no offscreen document", () => {
    expect(
      fs.existsSync(path.resolve(path.dirname(file), "offscreen.html")),
    ).toBe(false);
  });

  it("declares the OAuth client and drive.file scope", () => {
    expect(m.oauth2.scopes).toEqual([...GOOGLE_SCOPES]);
    expect(typeof m.oauth2.client_id).toBe("string");
    expect(m.oauth2.client_id.length).toBeGreaterThan(0);
  });

  it("declares LinkedIn as an optional host permission", () => {
    expect(m.optional_host_permissions).toEqual(["https://www.linkedin.com/*"]);
  });

  it("registers no content scripts statically but still builds the files", () => {
    expect(m.content_scripts ?? []).toEqual([]);
    const dir = path.dirname(file);
    for (const f of ["linkedin.js", "linkedin.css"])
      expect(fs.existsSync(path.resolve(dir, "content-scripts", f))).toBe(true);
  });
});
