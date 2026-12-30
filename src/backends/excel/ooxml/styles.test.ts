import { describe, expect, it, vi } from "vitest";
import { Styles } from "./styles";
import { parseXml } from "./xml";

const SHEET = `<styleSheet xmlns="m"><numFmts count="1"><numFmt numFmtId="170" formatCode="dd.mm.yyyy"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill></fills><borders count="1"><border/></borders><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="170" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="0" fillId="2" borderId="0"><alignment wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="1" borderId="0"/></cellXfs><cellStyles/></styleSheet>`;

function make() {
  const root = parseXml(SHEET).root;
  const changed = vi.fn();
  return { root, changed, styles: new Styles(root, [], changed) };
}

describe("Styles", () => {
  it("reads solid fills only", () => {
    const { styles } = make();
    expect([0, 1, 2, 3, 9].map((s) => styles.fill(s))).toEqual([
      null,
      null,
      "#FFF2CC",
      null,
      null,
    ]);
  });

  it("keeps a format that shows dates and gives others yyyy-mm-dd once", () => {
    const { styles, changed } = make();
    expect(styles.asDate(1)).toBe(1);
    expect(changed).not.toHaveBeenCalled();
    const dated = styles.asDate(2);
    expect(dated).toBe(4);
    expect(styles.formatCode(dated)).toBe("yyyy-mm-dd");
    expect(styles.fill(dated)).toBe("#FFF2CC"); // the rest of the format stays
    expect(styles.asDate(2)).toBe(dated);
    expect(styles.asDate(dated)).toBe(dated);
  });

  it("adds a fill, the header look and a rule colour, each once", () => {
    const { styles, root } = make();
    const filled = styles.withFill(0, "#b6d7a8");
    expect(styles.fill(filled)).toBe("#B6D7A8");
    expect(styles.withFill(0, "#B6D7A8")).toBe(filled);
    const header = styles.header("#F1F3F4");
    expect(styles.header("#F1F3F4")).toBe(header);
    expect(root.first("fonts")?.toString()).toContain(
      '<font><b/><sz val="11"/><name val="Arial"/></font>',
    );
    const rule = styles.ruleFill("#D9EAD3");
    expect(styles.ruleFill("#D9EAD3")).toBe(rule);
    expect(styles.ruleColor(rule)).toBe("#D9EAD3");
    expect(styles.ruleColor(99)).toBeNull();
    // dxfs come after cellStyles.
    expect(root.elements().map((e) => e.local)).toEqual([
      "numFmts",
      "fonts",
      "fills",
      "borders",
      "cellXfs",
      "cellStyles",
      "dxfs",
    ]);
  });
});
