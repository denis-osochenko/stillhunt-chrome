import { describe, expect, it } from "vitest";
import { jobRows, partText, tracker } from "@@/test/helpers/tracker-xlsx";
import { expandSharedFormulas } from "./shared-formulas";

describe("expandSharedFormulas", () => {
  it("writes each shared cell out with its own references", async () => {
    const { wb, main } = await tracker({
      rows: jobRows({
        2: '<c r="B2"><f t="shared" ref="B2:B3" si="0">A2&amp;$A$1</f></c>',
        3: '<c r="B3"><f t="shared" si="0"/></c>',
      }),
    });
    expandSharedFormulas(main);
    const xml = partText(wb, main.path);
    expect(xml).toContain("<f>A2&amp;$A$1</f>");
    expect(xml).toContain("<f>A3&amp;$A$1</f>");
    expect(xml).not.toContain("shared");
    expect(wb.parts.changed).toBe(true);
  });

  it("changes nothing without shared formulas", async () => {
    const { wb, main } = await tracker();
    expandSharedFormulas(main);
    expect(wb.parts.changed).toBe(false);
  });
});
