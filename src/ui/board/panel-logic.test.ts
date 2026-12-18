import { describe, expect, it } from "vitest";
import { must } from "../../../test/helpers/must";
import { rowKey } from "../../tracker/keys";
import type { TrackerRow } from "../../tracker/types";
import { isHttp, makesDuplicate } from "./panel-logic";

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

describe("makesDuplicate", () => {
  const r = (company: string, title: string, n: number): TrackerRow => ({
    ref: { key: rowKey(company, title), rowNumber: n },
    company,
    title,
    status: [],
    extra: {},
  });
  const rows = [r("Acme", "Dev", 2), r("Globex", "Dev", 3)];

  it("is true when the new Company or Title matches another row", () => {
    expect(makesDuplicate(rows, must(rows[0]), "company", "globex")).toBe(true);
    expect(makesDuplicate(rows, must(rows[1]), "title", "Dev")).toBe(false);
  });

  it("is false for the row's own key and for a free name", () => {
    expect(makesDuplicate(rows, must(rows[0]), "company", "ACME")).toBe(false);
    expect(makesDuplicate(rows, must(rows[0]), "company", "Initech")).toBe(
      false,
    );
  });
});
