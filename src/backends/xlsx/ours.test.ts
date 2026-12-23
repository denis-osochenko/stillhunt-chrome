import { describe, expect, it } from "vitest";
import { isOurFormula } from "@/tracker/formulas";
import { STYLES_XML } from "@@/test/helpers/xlsx";
import {
  CATEGORY_DROPDOWN,
  currentColourRules,
  currentDropdowns,
  desiredColourRules,
  sameColourRules,
  setColourRules,
  setDropdowns,
  statusDropdown,
  STATUS_SOURCE,
  userValidationCovers,
  type ColourRule,
} from "./ours";
import { parseXml, serializeXml, type XmlDoc } from "./xml";
import { StyleSheet } from "./styles";

function sheet(inner = ""): XmlDoc {
  return parseXml(`<worksheet xmlns="x"><sheetData/>${inner}</worksheet>`);
}

const styles = (): StyleSheet => new StyleSheet(parseXml(STYLES_XML));

describe("ours: colour rules (excel PRD §5, §9)", () => {
  it("makes one rule per coloured category over the header's width", () => {
    const rules = desiredColourRules(
      [
        { label: "Offer", category: "Good" },
        { label: "Nope", category: "Plain" },
      ],
      [
        { name: "Good", color: "#00aa00", meaning: "" },
        { name: "Plain", color: null, meaning: "" },
      ],
      2,
      ["Company", "Title", "Status"],
    );
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ sqref: "A1:C1048576", color: "00AA00" });
    expect(isOurFormula(rules[0]?.formula ?? "")).toBe(true);
    expect(rules[0]?.formula).toContain("$C1");
  });

  it("writes the rules after the user's own and reads them back", () => {
    const doc = sheet(
      '<conditionalFormatting sqref="F2:F9"><cfRule type="cellIs" dxfId="0" priority="5" operator="equal"><formula>"x"</formula></cfRule></conditionalFormatting>',
    );
    const rules = desiredColourRules(
      [{ label: "Offer", category: "Good" }],
      [{ name: "Good", color: "#00AA00", meaning: "" }],
      2,
      ["Company", "Title", "Status"],
    );
    const s = styles();
    setColourRules(doc.root, rules, s);
    expect(currentColourRules(doc.root, s)).toEqual(rules);
    expect(serializeXml(doc)).toContain('priority="6"');
    expect(sameColourRules(currentColourRules(doc.root, s), rules)).toBe(true);
  });

  it("replaces our rules on a second write without duplicating them", () => {
    const doc = sheet();
    const s = styles();
    const rules = desiredColourRules(
      [{ label: "Offer", category: "Bad" }],
      [{ name: "Bad", color: "#FF0000", meaning: "" }],
      2,
      ["Company", "Title", "Status"],
    );
    setColourRules(doc.root, rules, s);
    const once = serializeXml(doc);
    setColourRules(doc.root, rules, s);
    expect(serializeXml(doc)).toBe(once);
  });

  it("compares rule lists by sqref, formula and colour", () => {
    const a: ColourRule = { sqref: "A1", formula: "f", color: "000000" };
    expect(sameColourRules([a], [{ ...a }])).toBe(true);
    expect(sameColourRules([a], [{ ...a, color: "111111" }])).toBe(false);
    expect(sameColourRules([a], [])).toBe(false);
  });
});

describe("ours: dropdowns (excel PRD §5, §9)", () => {
  it("adds the Status dropdown, and does nothing when it is already there", () => {
    const doc = sheet();
    setDropdowns(doc.root, [statusDropdown(2)]);
    expect(currentDropdowns(doc.root)).toEqual([
      { sqref: "C2:C1048576", formula: STATUS_SOURCE },
    ]);
    const once = serializeXml(doc);
    setDropdowns(doc.root, [statusDropdown(2)]);
    expect(serializeXml(doc)).toBe(once);
  });

  it("does not add a dropdown where the user already has a validation on the first cell", () => {
    const doc = sheet(
      '<dataValidations count="1"><dataValidation type="list" sqref="B1:B3"><formula1>"a,b"</formula1></dataValidation></dataValidations>',
    );
    expect(userValidationCovers(doc.root, "B2")).toBe(true);
    expect(userValidationCovers(doc.root, "B5")).toBe(false);
    setDropdowns(doc.root, [CATEGORY_DROPDOWN]);
    expect(currentDropdowns(doc.root)).toEqual([]);
    const once = serializeXml(doc);
    setDropdowns(doc.root, [CATEGORY_DROPDOWN]);
    expect(serializeXml(doc)).toBe(once);
  });

  it("removes our dropdowns and keeps the user's, dropping an empty list", () => {
    const doc = sheet(
      '<dataValidations count="1"><dataValidation type="list" sqref="C2:C1048576"><formula1>Statuses!$A$2:$A$1048576</formula1></dataValidation></dataValidations>',
    );
    setDropdowns(doc.root, []);
    expect(serializeXml(doc)).not.toContain("dataValidations");
  });
});
