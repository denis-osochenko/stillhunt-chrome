import { describe, expect, it } from "vitest";
import { checkReleaseEnv, extensionKey, isRelease } from "./release-env";

const ok = {
  WXT_GOOGLE_CLIENT_ID: "123-abc.apps.googleusercontent.com",
  WXT_PICKER_API_KEY: "key",
  WXT_PICKER_APP_ID: "123",
  WXT_PICKER_URL: "https://example.github.io/picker/",
};

describe("checkReleaseEnv", () => {
  it("a complete env has no problems", () => {
    expect(checkReleaseEnv(ok)).toEqual([]);
  });
  it("reports WXT_E2E_GRANT_SITES", () => {
    const p = checkReleaseEnv({ ...ok, WXT_E2E_GRANT_SITES: "1" });
    expect(p).toEqual(["WXT_E2E_GRANT_SITES must not be set for a release."]);
  });
  it("reports a missing client id", () => {
    const p = checkReleaseEnv({ ...ok, WXT_GOOGLE_CLIENT_ID: undefined });
    expect(p).toHaveLength(1);
    expect(p[0]).toContain("WXT_GOOGLE_CLIENT_ID");
  });
  it("reports the placeholder client id", () => {
    const p = checkReleaseEnv({
      ...ok,
      WXT_GOOGLE_CLIENT_ID: "missing-client-id.apps.googleusercontent.com",
    });
    expect(p).toHaveLength(1);
  });
  it("reports an empty picker api key", () => {
    const p = checkReleaseEnv({ ...ok, WXT_PICKER_API_KEY: " " });
    expect(p).toEqual([expect.stringContaining("WXT_PICKER_API_KEY")]);
  });
  it("reports an empty picker app id", () => {
    const p = checkReleaseEnv({ ...ok, WXT_PICKER_APP_ID: "" });
    expect(p).toEqual([expect.stringContaining("WXT_PICKER_APP_ID")]);
  });
  it.each([
    "http://example.com/",
    "https://localhost/",
    "https://picker.invalid/",
    "https://a.b.invalid/",
    "not a url",
    "",
  ])("reports picker url %s", (url) => {
    const p = checkReleaseEnv({ ...ok, WXT_PICKER_URL: url });
    expect(p).toEqual([expect.stringContaining("WXT_PICKER_URL")]);
  });
  it("lists every problem", () => {
    expect(checkReleaseEnv({})).toHaveLength(4);
  });
});

describe("isRelease", () => {
  it.each(["1", " 1", "1 ", " 1 "])("is true for %j", (v) => {
    expect(isRelease({ WXT_RELEASE: v })).toBe(true);
  });
  it.each([undefined, "", "0", "true", "11"])("is false for %j", (v) => {
    expect(isRelease({ WXT_RELEASE: v })).toBe(false);
  });
});

describe("extensionKey", () => {
  it("keeps the trimmed key in a dev build", () => {
    expect(extensionKey({ WXT_EXTENSION_KEY: " abc " })).toBe("abc");
  });
  it("is undefined when unset or blank", () => {
    expect(extensionKey({})).toBeUndefined();
    expect(extensionKey({ WXT_EXTENSION_KEY: " " })).toBeUndefined();
  });
  it.each(["1", " 1"])("omits the key in a release build (%j)", (r) => {
    expect(
      extensionKey({ WXT_RELEASE: r, WXT_EXTENSION_KEY: "abc" }),
    ).toBeUndefined();
  });
});
