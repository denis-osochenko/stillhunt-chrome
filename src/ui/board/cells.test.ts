import { describe, expect, it } from "vitest";
import type { TrackerRow } from "../../tracker/types";
import { cellText } from "./cells";

const row: TrackerRow = {
  ref: { key: "a", rowNumber: 2 },
  company: "Acme",
  title: "Dev",
  link: "https://a.test",
  status: ["Applied", "Tech interview"],
  addedOn: "2026-01-01",
  updatedOn: "2026-01-02",
  salary: "100",
  notes: "hi",
  extra: { Foo: "bar" },
};

describe("cellText", () => {
  it("reads standard columns case-insensitively and extras exactly", () => {
    expect(cellText(row, "Company")).toBe("Acme");
    expect(cellText(row, "title")).toBe("Dev");
    expect(cellText(row, "Link")).toBe("https://a.test");
    expect(cellText(row, "Status")).toBe("Applied, Tech interview");
    expect(cellText(row, "Added on")).toBe("2026-01-01");
    expect(cellText(row, "Updated on")).toBe("2026-01-02");
    expect(cellText(row, "Salary")).toBe("100");
    expect(cellText(row, "Notes")).toBe("hi");
    expect(cellText(row, "Foo")).toBe("bar");
    expect(cellText(row, "Missing")).toBe("");
  });

  it("is empty for absent optional cells", () => {
    expect(
      cellText({ ...row, notes: undefined, link: undefined }, "Notes"),
    ).toBe("");
  });
});
