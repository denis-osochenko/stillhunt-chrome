import { describe, expect, it } from "vitest";
import { rowKey } from "@/tracker/keys";
import type { TrackerTables } from "@/tracker/parse";
import {
  baseTables,
  type ContractCtx,
  CONTRACT_TODAY,
  cellAt,
  cellText,
  dateAt,
  HEADER,
  NEW_ROW,
  normTable,
  normTables,
  ref,
} from "./harness";

export function insertRowGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;

  describe("insertRow", () => {
    it("puts the row at its sorted place (Saved, newest first: row 2) and shifts the others down", async () => {
      const h = await setup();
      const before = normTable((await h.read()).main);
      const r = await h.backend.insertRow(NEW_ROW);
      expect(r).toEqual(ref("Umbrella", "Researcher", 2));
      const t = await h.read();
      expect(normTable(t.main)[0]).toEqual(before[0]);
      expect(cellAt(t, 2, "Company")).toBe("Umbrella");
      expect(cellAt(t, 2, "Title")).toBe("Researcher");
      expect(cellAt(t, 2, "Status")).toBe("Saved");
      expect(cellAt(t, 2, "Notes")).toBe("fresh");
      expect(cellAt(t, 2, "Referral")).toBe("");
      expect(dateAt(t, 2, "Updated on")).toBe(CONTRACT_TODAY);
      expect(dateAt(t, 2, "Added on")).toBe(CONTRACT_TODAY);
      expect(normTable(t.main).slice(2)).toEqual(before.slice(1));
      const { rows } = await h.backend.load();
      expect(rows.map((x) => x.company)).toEqual([
        "Umbrella",
        "Globex",
        "Acme",
        "Initech",
      ]);
      expect(rows.map((x) => x.ref.rowNumber)).toEqual([2, 3, 4, 5]);
    });

    it("writes into the mapped columns of a reordered header", async () => {
      const h = await setup({
        main: [
          ["Notes", "Extra", "Title", "Status", "Company"],
          ["n", "x", "Engineer", "Applied", "Acme"],
        ],
      });
      await h.backend.insertRow({
        company: "Umbrella",
        title: "Researcher",
        status: "Saved",
        notes: "z",
      });
      const t = await h.read();
      expect(normTable(t.main)[1]).toEqual([
        "z",
        "",
        "Researcher",
        "Saved",
        "Umbrella",
      ]);
      expect(normTable(t.main)[2]).toEqual([
        "n",
        "x",
        "Engineer",
        "Applied",
        "Acme",
      ]);
    });

    it("keeps the dates a row was inserted with", async () => {
      const h = await setup();
      await h.backend.insertRow({
        company: "Umbrella",
        title: "Researcher",
        addedOn: "2026-01-02",
        updatedOn: "2026-01-03",
      });
      const t = await h.read();
      expect(dateAt(t, 5, "Added on")).toBe("2026-01-02");
      expect(dateAt(t, 5, "Updated on")).toBe("2026-01-03");
    });

    it("refuses an existing Company + Title (other case and spacing) with Duplicate", async () => {
      const h = await setup();
      await expectRefused(
        h,
        () => h.backend.insertRow({ company: "  acme ", title: "ENGINEER" }),
        "Duplicate",
      );
    });

    it("re-running the same insert after it succeeded gives Duplicate and keeps one row", async () => {
      const h = await setup();
      await h.backend.insertRow(NEW_ROW);
      await expectRefused(h, () => h.backend.insertRow(NEW_ROW), "Duplicate");
      const { rows } = await h.backend.load();
      expect(
        rows.filter((r) => r.ref.key === rowKey("Umbrella", "Researcher")),
      ).toHaveLength(1);
    });

    it("refuses a blank Company with SchemaInvalid", async () => {
      const h = await setup();
      await expectRefused(
        h,
        () => h.backend.insertRow({ company: "  ", title: "X" }),
        "SchemaInvalid",
      );
    });

    it("accepts an empty Title (company-only row); a second one is a Duplicate, one with a Title is not", async () => {
      const h = await setup();
      await h.backend.insertRow({ company: "Initech", title: "" });
      expect(
        normTable((await h.read()).main).some(
          (r) => r[0] === "Initech" && r[1] === "",
        ),
      ).toBe(true);
      await expectRefused(
        h,
        () => h.backend.insertRow({ company: "Initech", title: "" }),
        "Duplicate",
      );
      await h.backend.insertRow({ company: "Initech", title: "Dev" });
    });
  });

  describe("sorting", () => {
    const sortTables = (main: string[][]): TrackerTables => ({
      ...baseTables(),
      main: [[...HEADER], ...main],
    });
    const companies = (t: TrackerTables): string[] =>
      normTable(t.main)
        .slice(1)
        .map((r) => r[0] ?? "");

    it("an insert lands in its sorted place: category, then Updated on newest first", async () => {
      const h = await setup(
        sortTables([
          ["S1", "T", "Saved", "", "2026-03-10", "", ""],
          ["S2", "T", "Saved", "", "2026-03-01", "", ""],
          ["A1", "T", "Applied", "", "2026-03-20", "", ""],
        ]),
      );
      const r = await h.backend.insertRow({
        company: "New",
        title: "T",
        status: "Saved",
        updatedOn: "2026-03-05",
      });
      expect(r).toEqual(ref("New", "T", 3));
      expect(companies(await h.read())).toEqual(["S1", "New", "S2", "A1"]);
      const top = await h.backend.insertRow({
        company: "Newest",
        title: "T",
        status: "Saved",
        updatedOn: "2026-03-30",
      });
      expect(top.rowNumber).toBe(2);
      expect(companies(await h.read())).toEqual([
        "Newest",
        "S1",
        "New",
        "S2",
        "A1",
      ]);
    });

    it("setting Updated on stores a date and moves the row to its place in the group", async () => {
      const h = await setup(
        sortTables([
          ["S1", "T", "Saved", "", "2026-03-10", "", ""],
          ["S2", "T", "Saved", "", "2026-03-01", "", ""],
          ["A1", "T", "Applied", "", "2026-03-20", "", ""],
        ]),
      );
      const r = await h.backend.updateCells(
        ref("S2", "T", 3),
        { "Updated on": "2026-03-15" },
        { "Updated on": "2026-03-01" },
      );
      expect(r).toEqual(ref("S2", "T", 2));
      const t = await h.read();
      expect(companies(t)).toEqual(["S2", "S1", "A1"]);
      expect(dateAt(t, 2, "Updated on")).toBe("2026-03-15");
    });

    it("a status change moves the row to its new category group", async () => {
      const h = await setup();
      const res = await h.backend.setStatus(
        ref("Acme", "Engineer", 3),
        "Offer",
        ["Applied"],
      );
      expect(res.ref).toEqual(ref("Acme", "Engineer", 2));
      const t = await h.read();
      expect(companies(t)).toEqual(["Acme", "Globex", "Initech"]);
      expect(cellAt(t, 2, "Status")).toBe("Offer");
      expect(cellAt(t, 2, "Referral")).toBe("Bob"); // extra columns travel
      expect(cellAt(t, 2, "Notes")).toBe("n1");
      expect(dateAt(t, 2, "Added on")).toBe("2026-03-01");
    });

    it("load sorts an out-of-order sheet and returns the rows in the new order", async () => {
      const h = await setup(
        sortTables([
          ["C", "T", "Position closed", "", "2026-03-09", "", "rc"],
          ["A", "T", "Applied", "", "2026-03-01", "", "ra"],
          ["I", "T", "Tech interview", "", "2026-03-02", "", "ri"],
          ["S", "T", "Saved", "", "2026-03-03", "", "rs"],
          ["O", "T", "Offer", "", "2026-03-04", "", "ro"],
        ]),
      );
      const { rows } = await h.backend.load();
      expect(rows.map((r) => r.company)).toEqual(["O", "S", "A", "I", "C"]);
      expect(rows.map((r) => r.ref.rowNumber)).toEqual([2, 3, 4, 5, 6]);
      const stored = normTable((await h.read()).main);
      expect(stored.map((r) => r[0])).toEqual([
        "Company",
        "O",
        "S",
        "A",
        "I",
        "C",
      ]);
      expect(stored.map((r) => r[6])).toEqual([
        "Referral",
        "ro",
        "rs",
        "ra",
        "ri",
        "rc",
      ]);
    });

    it("load leaves a sorted sheet as it is", async () => {
      const h = await setup();
      const before = normTables(await h.read());
      await h.backend.load();
      // A backend that formats on load may store the Formatting version it just wrote; nothing else moves.
      const after = normTables(await h.read());
      if (h.formatsOnLoad)
        after.settings = after.settings.filter(
          (r) => cellText(r[0]).toLowerCase() !== "formatting version",
        );
      expect(after).toEqual(before);
    });
  });
}
