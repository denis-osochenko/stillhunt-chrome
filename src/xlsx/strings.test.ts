import { describe, expect, it } from "vitest";
import { decodeString, encodeString } from "./strings";

describe("strings", () => {
  it("escapes what XML cannot hold and literal escape patterns", () => {
    expect(encodeString("a\u0001_x0041_")).toBe("a_x0001__x005F_x0041_");
    expect(decodeString("_x005F_x0041_")).toBe("_x0041_");
    expect(encodeString("🎉\t\n\r")).toBe("🎉\t\n\r");
  });
});
