import { describe, expect, it } from "vitest";
import {
  GOOGLE_SCOPE,
  GOOGLE_SCOPES,
  OPENID_SCOPE,
  PICKER_API_KEY,
  PICKER_APP_ID,
  PICKER_URL,
  PRODUCT_NAME,
  REPO_URL,
  SITE_URL,
} from "./config";

describe("config", () => {
  it("names the product", () => {
    expect(PRODUCT_NAME).toBe("Stillhunt");
  });
  it("has site and repo URLs", () => {
    expect(SITE_URL).toMatch(/^https:\/\//);
    expect(REPO_URL).toBe(
      "https://github.com/denis-osochenko/stillhunt-chrome",
    );
  });
  it("has the Google scope and Picker settings with defaults", () => {
    expect(GOOGLE_SCOPE).toBe("https://www.googleapis.com/auth/drive.file");
    expect(OPENID_SCOPE).toBe("openid");
    expect(GOOGLE_SCOPES).toEqual([OPENID_SCOPE, GOOGLE_SCOPE]);
    expect(typeof PICKER_URL).toBe("string");
    expect(PICKER_URL.length).toBeGreaterThan(0);
    expect(typeof PICKER_API_KEY).toBe("string");
    expect(typeof PICKER_APP_ID).toBe("string");
  });
});
