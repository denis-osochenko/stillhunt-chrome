import { describe, expect, it } from "vitest";
import { isElement, make, parseXml } from "./xml";
import {
  ensureChild,
  insertInOrder,
  removeChild,
  WORKSHEET_ORDER,
} from "./xml-order";

const root = () =>
  parseXml(
    '<x:worksheet xmlns:x="urn:x"><x:sheetData/><x:pageMargins/><x:extLst/></x:worksheet>',
  ).root;
const names = (el: ReturnType<typeof root>) =>
  el.children.filter(isElement).map((c) => c.name);

describe("xml-order", () => {
  it("puts a new element where the schema wants it, with the parent's prefix", () => {
    const el = root();
    insertInOrder(el, make(el, "dataValidations"), WORKSHEET_ORDER);
    ensureChild(el, "conditionalFormatting", WORKSHEET_ORDER);
    ensureChild(el, "dimension", WORKSHEET_ORDER);
    expect(names(el)).toEqual([
      "x:dimension",
      "x:sheetData",
      "x:conditionalFormatting",
      "x:dataValidations",
      "x:pageMargins",
      "x:extLst",
    ]);
  });

  it("finds an element that is there and takes one out", () => {
    const el = root();
    const data = ensureChild(el, "sheetData", WORKSHEET_ORDER);
    expect(names(el)).toHaveLength(3);
    removeChild(el, data);
    expect(names(el)).toEqual(["x:pageMargins", "x:extLst"]);
  });
});
