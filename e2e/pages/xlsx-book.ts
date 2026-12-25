import { partsOf, zipOf } from "@@/test/helpers/xlsx";

/** Escapes text for an XML element. */
function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function unesc(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** The attributes of an XML start tag, by name (prefixes kept, e.g. `r:id`). */
function attrsOf(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:.-]+)="([^"]*)"/g))
    out[m[1] ?? ""] = unesc(m[2] ?? "");
  return out;
}

/** A column letter pair (A, Z, AA) as a 0-based index. */
function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function colLetters(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** The text of a shared string or inline string cell, or its value. */
function cellText(
  attrs: Record<string, string>,
  inner: string,
  sst: string[],
): string {
  if (attrs["t"] === "inlineStr") {
    return unesc(
      [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
        .map((m) => m[1] ?? "")
        .join(""),
    );
  }
  const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
  if (v === undefined) return "";
  if (attrs["t"] === "s") return sst[Number(v)] ?? "";
  return unesc(v);
}

/** Shared strings of the package, as plain text. */
function sharedStrings(parts: Record<string, string>): string[] {
  const xml = parts["xl/sharedStrings.xml"];
  if (xml === undefined) return [];
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((si) =>
    unesc(
      [...(si[1] ?? "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
        .map((m) => m[1] ?? "")
        .join(""),
    ),
  );
}

/**
 * A tracker workbook as the test sees it: the package's XML parts, read and changed as text. The
 * product's own workbook code cannot be imported under Playwright (it reads `import.meta.env`), so this
 * reads just what the tests need: tab names, cell text, and one cell set at a time.
 */
export class Book {
  constructor(readonly parts: Record<string, string>) {}

  static async of(bytes: Uint8Array): Promise<Book> {
    return new Book(await partsOf(bytes));
  }

  /** The tabs' names, in order. */
  titles(): string[] {
    return [
      ...(this.parts["xl/workbook.xml"] ?? "").matchAll(
        /<(?:\w+:)?sheet\b([^>]*)\/?>/g,
      ),
    ].map((m) => attrsOf(m[1] ?? "")["name"] ?? "");
  }

  /** The part that holds a tab's cells. */
  private partOf(tab: string): string {
    const wb = this.parts["xl/workbook.xml"] ?? "";
    const sheet = [...wb.matchAll(/<(?:\w+:)?sheet\b([^>]*)\/?>/g)]
      .map((m) => attrsOf(m[1] ?? ""))
      .find((a) => a["name"] === tab);
    if (!sheet) throw new Error(`no tab named ${tab}`);
    const rid = Object.entries(sheet).find(([k]) => k.endsWith("id"))?.[1];
    const rels = this.parts["xl/_rels/workbook.xml.rels"] ?? "";
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)]
      .map((m) => attrsOf(m[0]))
      .find((a) => a["Id"] === rid);
    const target = rel?.["Target"] ?? "";
    return target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  }

  private sheetXml(tab: string): string {
    const xml = this.parts[this.partOf(tab)];
    if (xml === undefined) throw new Error(`tab ${tab} has no part`);
    return xml;
  }

  /** The text of every row of a tab, row 1 first; blank cells are "". */
  rows(tab = "Tracker"): string[][] {
    const sst = sharedStrings(this.parts);
    const out: string[][] = [];
    for (const row of this.sheetXml(tab).matchAll(
      /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g,
    )) {
      const r = Number(attrsOf(row[1] ?? "")["r"] ?? out.length + 1);
      const cells: string[] = [];
      for (const c of (row[2] ?? "").matchAll(
        /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
      )) {
        const attrs = attrsOf(c[1] ?? "");
        const ref = /^([A-Z]+)\d+$/.exec(attrs["r"] ?? "");
        if (!ref) continue;
        cells[colIndex(ref[1] ?? "")] = cellText(attrs, c[2] ?? "", sst);
      }
      out[r - 1] = Array.from(cells, (v) => v ?? "");
    }
    return Array.from(out, (r) => r ?? []);
  }

  /** Sets one cell's text (row 1-based, column 0-based) in a tab that already has the row. */
  set(tab: string, row1: number, col0: number, text: string): void {
    const part = this.partOf(tab);
    const sheet = this.sheetXml(tab);
    const rowRe = new RegExp(
      `<row\\b[^>]*\\br="${row1}"[^>]*>[\\s\\S]*?<\\/row>`,
    );
    const rowXml = rowRe.exec(sheet)?.[0];
    if (rowXml === undefined)
      throw new Error(`row ${row1} of ${tab} is missing`);
    const ref = `${colLetters(col0)}${row1}`;
    const open = /^<row\b[^>]*>/.exec(rowXml)?.[0] ?? "";
    const inner = rowXml.slice(open.length, -"</row>".length);
    const value = `<is><t xml:space="preserve">${esc(text)}</t></is>`;
    const existing = new RegExp(
      `<c\\b([^>]*?\\br="${ref}"[^>]*?)(?:\\/>|>[\\s\\S]*?<\\/c>)`,
    ).exec(inner);
    let next: string;
    if (existing) {
      const style = /\bs="(\d+)"/.exec(existing[1] ?? "")?.[0] ?? "";
      next = inner.replace(
        existing[0],
        `<c r="${ref}"${style ? ` ${style}` : ""} t="inlineStr">${value}</c>`,
      );
    } else {
      const fresh = `<c r="${ref}" t="inlineStr">${value}</c>`;
      const after = [...inner.matchAll(/<c\b[^>]*?\br="([A-Z]+)\d+"/g)].find(
        (m) => colIndex(m[1] ?? "") > col0,
      );
      next =
        after?.index === undefined
          ? inner + fresh
          : inner.slice(0, after.index) + fresh + inner.slice(after.index);
    }
    this.parts[part] = sheet.replace(rowXml, open + next + "</row>");
  }

  /** The archive of the package, every part deflated. */
  async bytes(): Promise<Uint8Array> {
    return zipOf(this.parts);
  }
}
