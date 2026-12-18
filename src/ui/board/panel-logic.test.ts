import { describe, expect, it } from "vitest";
import { isHttp } from "./panel-logic";

describe("isHttp", () => {
  it("accepts http and https addresses with no spaces", () => {
    expect(isHttp("https://a.b/c")).toBe(true);
    expect(isHttp("HTTP://x.y")).toBe(true);
  });

  it("refuses a link with a space, another scheme and an empty text", () => {
    expect(isHttp("http://a b")).toBe(false);
    expect(isHttp("ftp://x")).toBe(false);
    expect(isHttp("")).toBe(false);
  });
});
