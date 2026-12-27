/** The tabs of a workbook and the parts around it. */
import { MAIN_TITLE } from "@/tracker/tab-titles";
import { fold } from "@/tracker/keys";
import { TrackerError } from "@/errors";
import { itemText } from "./cell-values";
import { Grid } from "./grid";
import type { Package, Relationship } from "./package";
import { unreadable } from "./problem";
import { Styles } from "./styles";
import type { XmlElement } from "./xml";

export interface Tab {
  title: string;
  part: string;
}

const same = (a: string, b: string): boolean => fold(a) === fold(b);

export class Book {
  readonly part: string;
  readonly tabs: Tab[];
  readonly main: Tab;
  readonly strings: readonly string[];
  readonly date1904: boolean;
  private grids = new Map<string, Grid>();
  private formats: Styles | undefined;

  constructor(readonly pkg: Package) {
    const start = pkg
      .relationships("")
      .find((r) => r.type === "officeDocument");
    if (start === undefined || !pkg.has(start.target)) throw unreadable();
    this.part = start.target;
    const root = this.root;
    if (root.name !== "workbook") throw unreadable();
    const byId = new Map(this.related().map((r) => [r.id, r]));
    this.tabs = (root.first("sheets")?.all("sheet") ?? []).flatMap((el) => {
      const rel = byId.get(el.prefixed("id") ?? "");
      return rel?.type === "worksheet" && pkg.has(rel.target)
        ? [{ title: el.attr("name") ?? "", part: rel.target }]
        : [];
    });
    const main = this.tab(MAIN_TITLE) ?? this.tabs[0];
    if (main === undefined) throw unreadable();
    this.main = main;
    const strings = this.partOf("sharedStrings");
    this.strings = strings ? pkg.root(strings).all("si").map(itemText) : [];
    const flag = root.first("workbookPr")?.attr("date1904");
    this.date1904 = flag === "1" || flag === "true";
  }

  get root(): XmlElement {
    return this.pkg.root(this.part);
  }

  related(): Relationship[] {
    return this.pkg.relationships(this.part);
  }

  /** The part the workbook has one of, such as its styles. */
  partOf(type: string): string | undefined {
    const target = this.related().find((r) => r.type === type)?.target;
    return target !== undefined && this.pkg.has(target) ? target : undefined;
  }

  tab(title: string): Tab | undefined {
    return this.tabs.find((t) => same(t.title, title));
  }

  /** A side tab by its title: never the tab that holds the jobs. */
  sideTab(title: string): Tab | undefined {
    const t = this.tab(title);
    return t === this.main ? undefined : t;
  }

  grid(tab: Tab): Grid {
    let g = this.grids.get(tab.part);
    if (g === undefined) {
      g = new Grid(this.pkg.root(tab.part));
      this.grids.set(tab.part, g);
    }
    return g;
  }

  get styles(): Styles {
    this.formats ??= new Styles(
      this.pkg,
      this.partOf("styles"),
      this.partOf("theme"),
      () => this.addStyles(),
    );
    return this.formats;
  }

  private addStyles(): string {
    const part = "xl/styles.xml";
    this.pkg.add(
      part,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
      `<styleSheet xmlns="${this.pkg.variant.spreadsheet}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    );
    this.pkg.relate(this.part, "styles", part);
    return part;
  }

  /** Adds an empty tab after the others. */
  addTab(title: string): Tab {
    const sheets = this.root.first("sheets") as XmlElement;
    // The job tab itself, or a chart that fills a tab.
    if (sheets.elements().some((s) => same(s.attr("name") ?? "", title)))
      throw new TrackerError(
        "SchemaInvalid",
        `The tracker needs the tab name "${title}" for itself. Rename that tab in the file.`,
      );
    let n = this.tabs.length + 1;
    while (this.pkg.has(`xl/worksheets/sheet${n}.xml`)) n++;
    const tab = { title, part: `xl/worksheets/sheet${n}.xml` };
    this.pkg.add(
      tab.part,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
      `<worksheet xmlns="${this.pkg.variant.spreadsheet}"><sheetData/></worksheet>`,
    );
    const id = this.pkg.relate(this.part, "worksheet", tab.part);
    this.pkg.edit(this.part);
    const ids = sheets.all("sheet").map((s) => Number(s.attr("sheetId")));
    // The prefix of the relationship ID is the file's own choice: the last tab shows it.
    const sheet = (sheets.all("sheet").at(-1) as XmlElement).clone();
    sheet
      .set("name", title)
      .set("sheetId", Math.max(...ids) + 1)
      .set("state", null)
      .setPrefixed("id", id);
    sheets.children.push(sheet);
    this.tabs.push(tab);
    return tab;
  }
}
