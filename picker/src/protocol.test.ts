import { describe, expect, it } from "vitest";
import { FILE_ID, isInit, isReply, MSG } from "./protocol";

const INIT = {
  type: MSG.init,
  nonce: "n1",
  token: "t",
  developerKey: "k",
  appId: "a",
  mode: "spreadsheet",
};
const ID = "1AbCdEfGhIjKlMnOpQrS";

describe("isInit", () => {
  it("accepts a complete init in both modes", () => {
    expect(isInit(INIT)).toBe(true);
    expect(isInit({ ...INIT, mode: "folder" })).toBe(true);
  });
  it.each([
    null,
    "x",
    { ...INIT, type: "other" },
    { ...INIT, nonce: "" },
    { ...INIT, nonce: 1 },
    { ...INIT, token: 1 },
    { ...INIT, mode: "drive" },
    { ...INIT, mode: undefined },
  ])("rejects %j", (d) => {
    expect(isInit(d)).toBe(false);
  });
});

describe("isReply", () => {
  it("accepts result, cancel and error that echo the nonce", () => {
    expect(
      isReply({ type: MSG.result, nonce: "n1", fileId: ID, name: "x" }, "n1"),
    ).toBe(true);
    expect(isReply({ type: MSG.cancel, nonce: "n1" }, "n1")).toBe(true);
    expect(isReply({ type: MSG.error, nonce: "n1", message: "m" }, "n1")).toBe(
      true,
    );
  });
  it("rejects another nonce or none", () => {
    expect(isReply({ type: MSG.cancel, nonce: "n2" }, "n1")).toBe(false);
    expect(isReply({ type: MSG.cancel }, "n1")).toBe(false);
  });
  it.each(["a/b/c/d/e/f/g/h", "short", "../../../etc/passwd", ID + " ", 5])(
    "rejects fileId %j",
    (fileId) => {
      expect(
        isReply({ type: MSG.result, nonce: "n1", fileId, name: "x" }, "n1"),
      ).toBe(false);
    },
  );
  it("rejects a result without a string name and unknown types", () => {
    expect(
      isReply({ type: MSG.result, nonce: "n1", fileId: ID, name: 1 }, "n1"),
    ).toBe(false);
    expect(isReply({ type: MSG.ready, nonce: "n1" }, "n1")).toBe(false);
    expect(isReply(null, "n1")).toBe(false);
  });
});

describe("FILE_ID", () => {
  it("allows word characters and dashes only", () => {
    expect(FILE_ID.test("abc-DEF_1234567")).toBe(true);
    expect(FILE_ID.test("abc/DEF_1234567")).toBe(false);
  });
});
