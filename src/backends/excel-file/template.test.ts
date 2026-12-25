import { describe, expect, it } from "vitest";
import { packageProblems, readParts } from "@@/test/helpers/workbook";
import { openWorkbook } from "../ooxml/workbook";
import { unsupported } from "../ooxml/compatibility";
import { applyChange, readDocument } from "./document";
import { newWorkbook } from "./template";
import { planFormat } from "./tracker-format";
import * as ops from "../ops/table-ops";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_LABELS } from "@/tracker/labels";

describe("a new tracker", () => {
  it.each(["single", "history"] as const)(
    "is a clean, tidy workbook in %s mode",
    async (mode) => {
      const bytes = await newWorkbook(mode);
      expect(packageProblems(bytes)).toEqual([]);
      const wb = await openWorkbook(bytes);
      expect(wb.tabs.map((t) => t.name)).toEqual([
        "Tracker",
        "Statuses",
        "Categories",
        "Settings",
      ]);
      const state = readDocument(wb);
      const { schema, rows } = ops.parseDocument(state.doc);
      expect(state.doc.tables.main).toEqual([[...STANDARD_COLUMNS]]);
      expect(rows).toEqual([]);
      expect(schema.statusMode).toBe(mode);
      expect(schema.labels).toEqual(SEED_LABELS);
      expect(schema.categories).toEqual(SEED_CATEGORIES);
      expect(planFormat(wb, state)).toEqual({});
      expect(unsupported(wb, "Tracker", state.last)).toBeNull();

      const parts = readParts(bytes);
      const main = parts["xl/worksheets/sheet1.xml"] as string;
      expect(main).toContain('state="frozen"');
      expect(main).toContain('<autoFilter ref="A1:H1"/>');
      expect(
        main.match(/<conditionalFormatting sqref="A1:H1048576">/g),
      ).toHaveLength(4);
      expect(main.includes('sqref="D2:D1048576"')).toBe(mode === "single");
      expect(parts["xl/worksheets/sheet2.xml"]).toContain(
        "<formula1>Categories!$A$2:$A$1000</formula1>",
      );
      expect(parts["xl/workbook.xml"]).toContain(
        'name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$H$1<',
      );
      const styles = parts["xl/styles.xml"] as string;
      expect(styles).toContain("FFF1F3F4");
      expect(styles).toContain("<b/>");
    },
  );

  it("takes the dropdown away when the mode turns to history, and back", async () => {
    const wb = await openWorkbook(await newWorkbook("single"));
    const turn = (from: typeof wb, mode: "single" | "history") => {
      const doc = ops.setStatusMode(readDocument(from).doc, mode);
      const changed = applyChange(from, {
        edits: [],
        tables: { settings: doc.tables.settings },
      });
      const planned = planFormat(changed, readDocument(changed));
      return applyChange(changed, {
        edits: [],
        format: planned.format,
        tables: { settings: planned.settings },
      });
    };
    const history = turn(wb, "history");
    expect(history.sheet("Tracker").toXml()).not.toContain("dataValidation");
    const single = turn(history, "single");
    expect(single.sheet("Tracker").toXml()).toContain('sqref="D2:D1048576"');
  });
});
