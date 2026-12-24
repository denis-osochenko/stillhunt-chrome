import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { fixture } from "@@/test/fakes/excel/workbook";
import { openWorkbook } from "./workbook";

const styles = async (name = "excel-windows") => {
  const wb = await openWorkbook(await fixture(name));
  return { wb, styles: wb.styles };
};

describe("Styles", () => {
  it("reads fills by theme with tint, rgb and white", async () => {
    const { styles: s } = await styles();
    expect([4, 5, 6, 7, 8].map((i) => s.fillColour(i))).toEqual([
      "#C5E0B4", // accent6, 60% lighter
      "#FFF2CC",
      null, // theme 0 is white
      "#E2F0D9",
      "#E8EAED",
    ]);
    expect(s.fillColour(0)).toBeNull();
    expect(s.fillColour(999)).toBeNull();
  });

  it("adds a date format to a cell style once", async () => {
    const { wb, styles: s } = await styles();
    const count = s.items("cellXfs").length;
    const first = s.withNumberFormat(1, "yyyy-mm-dd");
    expect(s.withNumberFormat(1, "yyyy-mm-dd")).toBe(first);
    expect(s.items("cellXfs")).toHaveLength(count + 1);
    expect(s.formatCode(first)).toBe("yyyy-mm-dd");
    // The header look of style 1 is kept.
    expect(s.fillColour(first)).toBe(s.fillColour(1));
    const again = (await openWorkbook(await wb.save())).styles;
    expect(again.formatCode(first)).toBe("yyyy-mm-dd");
    expect(again.items("cellXfs")).toHaveLength(count + 1);
  });

  it("appends fills, header looks and dxfs, reusing identical ones", async () => {
    const { wb, styles: s } = await styles("google-sheets");
    const filled = s.withFill(0, "#112233");
    expect(s.withFill(0, "#112233")).toBe(filled);
    expect(s.fillColour(filled)).toBe("#112233");
    const header = s.headerStyle(0, "#E8EAED");
    expect(s.headerStyle(header, "#E8EAED")).toBe(header);
    expect(s.fillColour(header)).toBe("#E8EAED");
    const dxf = s.fillDxf("#445566");
    expect(s.fillDxf("#445566")).toBe(dxf);
    expect(
      (await openWorkbook(await wb.save())).styles.fillColour(filled),
    ).toBe("#112233");
  });

  it("creates a styles part for a workbook without one", async () => {
    const { wb } = await styles();
    const rel = must(
      wb.pkg.rels(wb.path).find((r) => r.type.endsWith("/styles")),
    );
    wb.pkg.removeRel(wb.path, rel.id);
    wb.pkg.remove(rel.target);
    expect(wb.styles.formatCode(wb.styles.withNumberFormat(0, "0.00"))).toBe(
      "0.00",
    );
  });
});
