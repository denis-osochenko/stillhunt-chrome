/** The tracker's own dropdowns: Status on the main tab (single mode) and Category on Statuses. A user's own rule is never touched. */
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { covers } from "./look";
import {
  formatRange,
  formatSqref,
  MAX_ROW,
  parseSqref,
  quoteSheet,
} from "./ooxml/refs";
import type { Sheet } from "./ooxml/sheet";
import type { XmlElement } from "./ooxml/xml";
import type { Workbook } from "./workbook";

const FIRST_DATA_ROW = 2;
/** Rows a new dropdown covers. Programs that keep one rule per cell choke on whole columns, so it grows with the jobs instead. */
const DROPDOWN_ROWS = 5_000;

interface Dropdown {
  el: XmlElement;
  list: XmlElement;
  sqref: string;
  /** Holds the source range; undefined for a rule without one. */
  source: XmlElement | undefined;
}

/** All dropdowns and other input rules of a tab. Excel moves one whose list is on another tab into the extension list. */
function dropdowns(sheet: Sheet): Dropdown[] {
  const ext = sheet.root.first("extLst");
  const lists = [
    ...sheet.root.all("dataValidations"),
    ...(ext === undefined ? [] : ext.descendants("dataValidations")),
  ];
  return lists.flatMap((list) =>
    list.all("dataValidation").map((el) => {
      const formula = el.first("formula1");
      return {
        el,
        list,
        sqref: el.get("sqref") ?? [...el.descendants("sqref")][0]?.text() ?? "",
        source: formula?.elements()[0] ?? formula,
      };
    }),
  );
}

/** The rows of `source`, column A, that our dropdown lists; null when the rule is not ours. */
function sourceRows(
  d: Dropdown,
  source: Sheet,
): { from: number; to: number } | null {
  if (d.el.get("type") !== "list" || d.source === undefined) return null;
  const m = /^=?(.+)!\$A\$(\d+)(?::\$A(?:\$(\d+))?)?$/.exec(d.source.text());
  if (m === null) return null;
  const title = (m[1] as string).replace(/^'|'$/g, "").replace(/''/g, "'");
  if (fold(title) !== fold(source.name)) return null;
  const from = Number(m[2]);
  return { from, to: m[3] === undefined ? MAX_ROW : Number(m[3]) };
}

/** The last row of `table` with a name in column A. */
function lastName(table: Cell[][]): number {
  for (let r = table.length; r >= FIRST_DATA_ROW; r--)
    if (String(table[r - 1]?.[0] ?? "").trim() !== "") return r;
  return FIRST_DATA_ROW;
}

export class DropdownList {
  constructor(
    private readonly wb: Workbook,
    private readonly sheet: Sheet,
    private readonly col: number,
    /** The tab whose column A holds the choices. */
    private readonly source: Sheet,
  ) {}

  private here(): Dropdown[] {
    return dropdowns(this.sheet).filter((d) => covers(d.sqref, this.col));
  }

  private sourceText(): string {
    const last = lastName(this.wb.table(this.source));
    return `${quoteSheet(this.source.name)}!$A$${FIRST_DATA_ROW}:$A$${last}`;
  }

  /** Any rule on the column, ours or the user's. */
  exists(): boolean {
    return this.here().length > 0;
  }

  private lastRow(): number {
    const used = Math.max(0, ...this.sheet.rowNumbers());
    return Math.min(MAX_ROW, Math.max(DROPDOWN_ROWS, used * 2));
  }

  /** Adds the dropdown; other text stays allowed. */
  add(): void {
    const { root } = this.sheet;
    const list =
      root.first("dataValidations") ??
      this.sheet.insert(root.make("dataValidations"));
    const el = list.make("dataValidation", {
      type: "list",
      allowBlank: 1,
      sqref: formatRange({
        r1: FIRST_DATA_ROW,
        r2: this.lastRow(),
        c1: this.col,
        c2: this.col,
      }),
    });
    el.add(el.make("formula1")).setText(this.sourceText());
    list.add(el);
    list.set("count", list.all("dataValidation").length);
    this.sheet.touch();
  }

  /** Makes our dropdown list all names again after rows were added or moved in the source tab, and reach every row in use. */
  repair(): void {
    const last = lastName(this.wb.table(this.source));
    const used = Math.max(0, ...this.sheet.rowNumbers());
    for (const d of this.here()) {
      const rows = sourceRows(d, this.source);
      if (rows === null) continue;
      const areas = parseSqref(d.sqref);
      const end = Math.max(...areas.map((r) => r.r2));
      if (end < used && areas.length === 1) {
        const sqref = formatSqref(
          areas.map((r) => ({ ...r, r2: this.lastRow() })),
        );
        if (d.el.get("sqref") !== undefined) d.el.set("sqref", sqref);
        else [...d.el.descendants("sqref")][0]?.setText(sqref);
        this.sheet.touch();
      }
      if (rows.from === FIRST_DATA_ROW && rows.to >= last) continue;
      d.source?.setText(this.sourceText());
      this.sheet.touch();
    }
  }

  /** Removes our dropdown from the column. */
  remove(): void {
    for (const d of this.here()) {
      if (sourceRows(d, this.source) === null) continue;
      const only = parseSqref(d.sqref).every(
        (r) => r.c1 === this.col && r.c2 === this.col,
      );
      if (!only) continue;
      d.list.remove(d.el);
      const left = d.list.all("dataValidation").length;
      if (left > 0) d.list.set("count", left);
      else if (d.list.prefix === this.sheet.root.prefix)
        this.sheet.root.remove(d.list);
      else this.dropExtension(d.list);
      this.sheet.touch();
    }
  }

  /** An empty list in the extension list goes with its wrapper. */
  private dropExtension(list: XmlElement): void {
    const ext = this.sheet.root.first("extLst");
    const wrapper = ext?.elements().find((e) => e.elements().includes(list));
    if (ext === undefined || wrapper === undefined) return;
    ext.remove(wrapper);
    if (ext.elements().length === 0) this.sheet.root.remove(ext);
  }
}
