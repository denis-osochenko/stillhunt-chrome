import { describe, expect, it } from "vitest";
import type { RowRef } from "@/tracker/types";
import {
  baseTables,
  type ContractCtx,
  CONTRACT_TODAY,
  cellAt,
  dateAt,
  historyTables,
  NEW_ROW,
  normTables,
  ref,
} from "./harness";

export function setStatusGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;

  describe("setStatus", () => {
    it("single mode replaces the cell and writes Updated on", async () => {
      const h = await setup();
      const res = await h.backend.setStatus(
        ref("Globex", "Designer", 2),
        "tech interview",
        ["Saved"],
      );
      expect(res.ref).toEqual(ref("Globex", "Designer", 3)); // moved below Acme (Applied)
      expect(res.transition).toMatchObject({
        changed: true,
        newCell: "Tech interview",
        updatedOn: CONTRACT_TODAY,
      });
      const t = await h.read();
      expect(cellAt(t, 3, "Status")).toBe("Tech interview");
      expect(dateAt(t, 3, "Updated on")).toBe(CONTRACT_TODAY);
      expect(dateAt(t, 3, "Added on")).toBeUndefined();
      expect(cellAt(t, 3, "Company")).toBe("Globex");
    });

    it("history mode appends to the chain and writes Updated on", async () => {
      const h = await setup(historyTables());
      const res = await h.backend.setStatus(
        ref("Acme", "Engineer", 3),
        "Tech interview",
        ["Applied"],
      );
      expect(res.transition.newCell).toBe("Applied, Tech interview");
      const t = await h.read();
      expect(cellAt(t, 3, "Status")).toBe("Applied, Tech interview");
      expect(dateAt(t, 3, "Updated on")).toBe(CONTRACT_TODAY);
      expect(dateAt(t, 3, "Added on")).toBe("2026-03-01");
      expect(
        (await h.backend.load()).rows.find((r) => r.company === "Acme")?.status,
      ).toEqual(["Applied", "Tech interview"]);
    });

    it("history mode uses a line break as separator after a trailing line break", async () => {
      const tables = historyTables();
      const row = tables.main[2]; // Acme
      if (row) row[2] = "Applied\n";
      const h = await setup(tables);
      await h.backend.setStatus(ref("Acme", "Engineer", 3), "Tech interview", [
        "Applied",
      ]);
      expect(cellAt(await h.read(), 3, "Status")).toBe(
        "Applied\nTech interview",
      );
    });

    it("the current label again writes nothing", async () => {
      const h = await setup();
      const before = normTables(await h.read());
      const res = await h.backend.setStatus(
        ref("Globex", "Designer", 2),
        "saved",
        ["Saved"],
      );
      expect(res.transition.changed).toBe(false);
      expect(normTables(await h.read())).toEqual(before);
    });

    it("compares expected trimmed and case-insensitively", async () => {
      const h = await setup(historyTables());
      await h.backend.setStatus(ref("Acme", "Engineer", 3), "Offer", [
        " applied ",
      ]);
      expect(cellAt(await h.read(), 2, "Status")).toBe("Applied, Offer");
    });

    it("finds the row by key when the rowNumber hint is stale after an insert", async () => {
      const h = await setup();
      const stale = (await h.backend.load()).rows.find(
        (r) => r.company === "Globex",
      )?.ref;
      expect(stale?.rowNumber).toBe(2);
      await h.backend.insertRow(NEW_ROW);
      const res = await h.backend.setStatus(stale as RowRef, "Applied", [
        "Saved",
      ]);
      expect(res.ref).toEqual(ref("Globex", "Designer", 3));
      const t = await h.read();
      expect(cellAt(t, 3, "Company")).toBe("Globex");
      expect(cellAt(t, 3, "Status")).toBe("Applied");
      expect(cellAt(t, 4, "Status")).toBe("Applied"); // Acme, unchanged
      expect(cellAt(t, 2, "Status")).toBe("Saved"); // the inserted row, unchanged
    });

    it("fails with AmbiguousRow when the key is on two rows", async () => {
      const t = baseTables();
      t.main.push(["ACME ", " engineer", "Saved", "", "", "", ""]);
      const h = await setup(t);
      await expectRefused(
        h,
        () =>
          h.backend.setStatus(ref("Acme", "Engineer", 3), "Offer", ["Applied"]),
        "AmbiguousRow",
      );
    });

    it("fails with RowNotFound for a missing key", async () => {
      const h = await setup();
      await expectRefused(
        h,
        () => h.backend.setStatus(ref("Nope", "None", 2), "Offer", []),
        "RowNotFound",
      );
    });

    it("refuses with Conflict and current when expected differs from the cell", async () => {
      const h = await setup();
      const err = await expectRefused(
        h,
        () =>
          h.backend.setStatus(ref("Globex", "Designer", 2), "Offer", [
            "Applied",
          ]),
        "Conflict",
      );
      expect(err.current).toEqual({ Status: "Saved" });
    });

    it("refuses with Conflict when expected has a different chain length", async () => {
      const h = await setup(historyTables());
      await expectRefused(
        h,
        () => h.backend.setStatus(ref("Acme", "Engineer", 3), "Offer", []),
        "Conflict",
      );
    });

    it("refuses an empty or comma label with SchemaInvalid", async () => {
      const h = await setup();
      const r = ref("Globex", "Designer", 2);
      await expectRefused(
        h,
        () => h.backend.setStatus(r, "A, B", ["Saved"]),
        "SchemaInvalid",
      );
      await expectRefused(
        h,
        () => h.backend.setStatus(r, "  ", ["Saved"]),
        "SchemaInvalid",
      );
    });
  });
}
