import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extensionIdFromKey } from "./extension-id";
import { resolveAllowedOrigins, testKeyOrigin } from "./picker-origins";

const A = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const B = "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba";
const key = readFileSync("tools/fixtures/test-key.pub.b64", "utf8").trim();

describe("resolveAllowedOrigins", () => {
  it("build mode without an allowed origin throws", () => {
    expect(() => resolveAllowedOrigins({}, "build")).toThrow(
      /PICKER_ALLOWED_ORIGINS/,
    );
    expect(() =>
      resolveAllowedOrigins({ PICKER_ALLOWED_ORIGINS: " , " }, "build"),
    ).toThrow();
  });

  it("serve mode falls back to the committed test key's origin", () => {
    expect(resolveAllowedOrigins({}, "serve")).toEqual([
      "chrome-extension://ekickldeafeflkakaaomcdjfampjadda",
    ]);
    expect(testKeyOrigin()).toBe(
      "chrome-extension://ekickldeafeflkakaaomcdjfampjadda",
    );
  });

  it("parses a comma-separated list and trims it", () => {
    expect(
      resolveAllowedOrigins(
        { PICKER_ALLOWED_ORIGINS: ` ${A}, ${B} ` },
        "build",
      ),
    ).toEqual([A, B]);
  });

  it("adds the origin derived from WXT_EXTENSION_KEY, without duplicates", () => {
    const derived = `chrome-extension://${extensionIdFromKey(key)}`;
    expect(
      resolveAllowedOrigins(
        { PICKER_ALLOWED_ORIGINS: A, WXT_EXTENSION_KEY: key },
        "build",
      ),
    ).toEqual([A, derived]);
    expect(resolveAllowedOrigins({ WXT_EXTENSION_KEY: key }, "build")).toEqual([
      derived,
    ]);
    expect(
      resolveAllowedOrigins({ PICKER_ALLOWED_ORIGINS: `${A},${A}` }, "build"),
    ).toEqual([A]);
  });

  it("does not use the test-key fallback once an origin is configured", () => {
    expect(
      resolveAllowedOrigins({ PICKER_ALLOWED_ORIGINS: A }, "serve"),
    ).toEqual([A]);
  });

  it.each([
    "https://evil.example",
    "chrome-extension://short",
    "chrome-extension://abcdefghijklmnopabcdefghijklmnoz",
    "*",
  ])("rejects a malformed origin %s", (bad) => {
    expect(() =>
      resolveAllowedOrigins({ PICKER_ALLOWED_ORIGINS: bad }, "build"),
    ).toThrow(/not chrome-extension/);
  });
});
