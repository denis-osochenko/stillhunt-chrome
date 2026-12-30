/** Notes, and threaded comments with their replies and persons, of one row. */
import { decodeEscapes, encodeEscapes } from "../strings";
import { cellRef, parseCell } from "../refs";
import type { Workbook } from "../workbook";
import type { Worksheet } from "../worksheet";
import { appendTo, escape, splice, type El } from "../xml";
import type { Comment, Note, Person, Thread } from "./line-data";
import { readRuns, runsXml } from "./rich";
import { readBox, writeBox } from "./vml";

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const THREAD_NS =
  "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments";
const REL_2017 = "http://schemas.microsoft.com/office/2017/10/relationships/";
const NOTES_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml";
const THREADS_TYPE = "application/vnd.ms-excel.threadedcomments+xml";
const PERSONS_TYPE = "application/vnd.ms-excel.person+xml";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const partOf = (wb: Workbook, from: string, kind: string): string | undefined =>
  wb.pkg.rels(from).find((r) => r.kind === kind && wb.pkg.has(r.target))
    ?.target;

/** The elements of a part that stand on the row, with their column. */
function onRow(items: readonly El[], row: number): { el: El; col: number }[] {
  return items.flatMap((el) => {
    const cell = parseCell(el.attr("ref") ?? "");
    return cell?.row === row ? [{ el, col: cell.col }] : [];
  });
}

const dirOf = (wb: Workbook): string =>
  wb.path.slice(0, wb.path.lastIndexOf("/") + 1);

const append = (wb: Workbook, path: string, el: El, xml: string): void => {
  wb.pkg.setText(path, splice(wb.pkg.text(path), [appendTo(el, xml)]));
};

const count = (text: string | undefined): number =>
  Math.min(1e9, Math.max(0, Math.trunc(Number(text) || 0)));

// ---- notes ----

export function readNotes(
  wb: Workbook,
  path: string,
  sheet: Worksheet,
  row: number,
): Note[] {
  const part = partOf(wb, path, "comments");
  if (part === undefined) return [];
  const root = wb.pkg.xml(part);
  const authors = root.child("authors")?.all("author") ?? [];
  return onRow(root.child("commentList")?.all("comment") ?? [], row).map(
    ({ el, col }) => {
      const box = readBox(wb, path, sheet, row, col);
      return {
        col,
        author: authors[Number(el.attr("authorId") ?? 0)]?.text ?? "",
        text: readRuns(el.child("text"), wb.styles),
        ...(box === undefined ? {} : { box }),
      };
    },
  );
}

/** A cell that has a note keeps it. */
export function writeNotes(
  wb: Workbook,
  path: string,
  sheet: Worksheet,
  row: number,
  notes: readonly Note[],
): void {
  if (notes.length === 0) return;
  const part =
    partOf(wb, path, "comments") ??
    wb.pkg.addPart(
      path,
      (n) => `${dirOf(wb)}comments${n}.xml`,
      "comments",
      NOTES_TYPE,
      `${HEAD}<comments xmlns="${MAIN_NS}"><authors></authors><commentList></commentList></comments>`,
    ).path;
  for (const note of notes) {
    const root = wb.pkg.xml(part);
    const list = root.child("commentList");
    const authors = root.child("authors");
    if (list === undefined || authors === undefined) return;
    const ref = cellRef(row, note.col);
    if (list.all("comment").some((c) => c.attr("ref") === ref)) continue;
    const p = root.prefix;
    const names = authors.all("author").map((a) => a.text);
    let author = names.indexOf(note.author);
    const edits = [];
    if (author < 0) {
      author = names.length;
      edits.push(
        appendTo(authors, `<${p}author>${escape(note.author)}</${p}author>`),
      );
    }
    edits.push(
      appendTo(
        list,
        `<${p}comment ref="${ref}" authorId="${author}"><${p}text>${runsXml(note.text, p)}</${p}text></${p}comment>`,
      ),
    );
    wb.pkg.setText(part, splice(root.src, edits));
    writeBox(wb, path, sheet, row, note.col, note.box);
  }
}

// ---- threads ----

function persons(wb: Workbook): Person[] {
  const part = partOf(wb, wb.path, "person");
  if (part === undefined) return [];
  return wb.pkg
    .xml(part)
    .all("person")
    .map((el) => personOf(el.attr("id") ?? "", el));
}

function personOf(id: string, el: El | undefined): Person {
  const userId = el?.attr("userId");
  const providerId = el?.attr("providerId");
  return {
    id,
    displayName: el?.attr("displayName") ?? "",
    ...(userId === undefined ? {} : { userId }),
    ...(providerId === undefined ? {} : { providerId }),
  };
}

export function readThreads(wb: Workbook, path: string, row: number): Thread[] {
  const part = partOf(wb, path, "threadedComment");
  if (part === undefined) return [];
  const known = new Map(persons(wb).map((p) => [p.id, p]));
  const person = (id: string): Person =>
    known.get(id) ?? personOf(id, undefined);
  const threads = new Map<number, Comment[]>();
  for (const { el, col } of onRow(
    wb.pkg.xml(part).all("threadedComment"),
    row,
  )) {
    const parent = el.attr("parentId");
    const date = el.attr("dT");
    const done = el.attr("done");
    const comment: Comment = {
      id: el.attr("id") ?? "",
      ...(parent === undefined ? {} : { parent }),
      ...(date === undefined ? {} : { date }),
      ...(done === undefined ? {} : { done }),
      text: decodeEscapes(el.child("text")?.text ?? ""),
      person: person(el.attr("personId") ?? ""),
      mentions: (el.child("mentions")?.all("mention") ?? []).map((m) => ({
        id: m.attr("mentionId") ?? "",
        start: count(m.attr("startIndex")),
        length: count(m.attr("length")),
        person: person(m.attr("mentionpersonId") ?? ""),
      })),
    };
    threads.set(col, [...(threads.get(col) ?? []), comment]);
  }
  return [...threads].map(([col, comments]) => ({ col, comments }));
}

/** The id of this person in the file, who is added when not there. */
function personId(wb: Workbook, given: Person): string {
  // Excel wants a name on every person.
  const person = { ...given, displayName: given.displayName || "Unknown" };
  const all = persons(wb);
  const same =
    all.find((p) => p.id === person.id) ??
    all.find(
      (p) =>
        p.displayName === person.displayName &&
        p.userId === person.userId &&
        p.providerId === person.providerId,
    );
  if (same !== undefined) return same.id;
  let part = partOf(wb, wb.path, "person");
  if (part === undefined) {
    const made = wb.pkg.addPart(
      wb.path,
      (n) => `${dirOf(wb)}persons/person${n === 1 ? "" : n}.xml`,
      "person",
      PERSONS_TYPE,
      `${HEAD}<personList xmlns="${THREAD_NS}"></personList>`,
    );
    wb.pkg.setRelationshipType(wb.path, made.id, `${REL_2017}person`);
    part = made.path;
  }
  const root = wb.pkg.xml(part);
  const attrs = (["displayName", "id", "userId", "providerId"] as const)
    .map((name) =>
      person[name] === undefined ? "" : ` ${name}="${escape(person[name])}"`,
    )
    .join("");
  append(wb, part, root, `<${root.prefix}person${attrs}/>`);
  return person.id;
}

function threadsPart(wb: Workbook, path: string): string {
  const found = partOf(wb, path, "threadedComment");
  if (found !== undefined) return found;
  const made = wb.pkg.addPart(
    path,
    (n) => `${dirOf(wb)}threadedComments/threadedComment${n}.xml`,
    "threadedComment",
    THREADS_TYPE,
    `${HEAD}<ThreadedComments xmlns="${THREAD_NS}"></ThreadedComments>`,
  );
  wb.pkg.setRelationshipType(path, made.id, `${REL_2017}threadedComment`);
  return made.path;
}

/**
 * A cell that has a thread keeps it. Returns the ids that had to change because another comment
 * of the tab has them: a note names its thread by id.
 */
export function writeThreads(
  wb: Workbook,
  path: string,
  row: number,
  threads: readonly Thread[],
): Map<string, string> {
  const renamed = new Map<string, string>();
  if (threads.length === 0) return renamed;
  const part = threadsPart(wb, path);
  for (const { col, comments } of threads) {
    const root = wb.pkg.xml(part);
    const there = root.all("threadedComment");
    const ref = cellRef(row, col);
    if (there.some((c) => c.attr("ref") === ref)) continue;
    const used = new Set(there.map((c) => c.attr("id")));
    for (const c of comments)
      if (used.has(c.id))
        renamed.set(c.id, `{${crypto.randomUUID().toUpperCase()}}`);
    const id = (old: string): string => escape(renamed.get(old) ?? old);
    const p = root.prefix;
    const xml = comments.map((c) => {
      const mentions = c.mentions.map(
        (m) =>
          `<${p}mention mentionpersonId="${escape(personId(wb, m.person))}" mentionId="${escape(m.id)}" startIndex="${m.start}" length="${m.length}"/>`,
      );
      const attrs =
        ` ref="${ref}"` +
        (c.date === undefined ? "" : ` dT="${escape(c.date)}"`) +
        ` personId="${escape(personId(wb, c.person))}" id="${id(c.id)}"` +
        (c.parent === undefined ? "" : ` parentId="${id(c.parent)}"`) +
        (c.done === undefined ? "" : ` done="${escape(c.done)}"`);
      return (
        `<${p}threadedComment${attrs}><${p}text>${escape(encodeEscapes(c.text))}</${p}text>` +
        (mentions.length > 0
          ? `<${p}mentions>${mentions.join("")}</${p}mentions>`
          : "") +
        `</${p}threadedComment>`
      );
    });
    append(wb, part, root, xml.join(""));
  }
  return renamed;
}
