/**
 * excel LLD §12.6: a real spreadsheet program opens what the backend writes.
 * LibreOffice runs in Docker; `SOFFICE=<path>` uses a local one instead.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { XlsxBackend } from "@/backends/excel/backend";
import { FileSource } from "@/backends/excel/file";
import { excelProvider } from "@/backends/excel/provider";
import { readDocument } from "@/backends/excel/tables";
import type { Cell } from "@/tracker/parse";
import { openWorkbook } from "@/xlsx/workbook";
import { attr, child, textOf, walk } from "@/xlsx/xml";
import { baseTables } from "../contracts/backend/harness";
import { FakeFileHandle } from "../fakes/excel/handle";
import { FakeHandles } from "../fakes/excel/handles";
import { trackerBytes } from "../fakes/excel/tracker";
import { fixture } from "../fakes/excel/workbook";
import { must } from "../helpers/must";

const IMAGE = "tracker-office";
const ID = "00000000-0000-4000-8000-000000000000";
const TODAY = "2026-03-15";
const XLSX = "xlsx:Calc MS Excel 2007 XML";
// Comma, quote, UTF-8; the last field asks for every tab, one file each.
const CSV =
  "csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1";
/** The columns whose values a conversion must not change. */
const KEPT = ["Company", "Title", "Status", "Added on", "Updated on"];

const work = fs.mkdtempSync(path.join(os.tmpdir(), "tracker-office-"));
const out = path.join(work, "out");
fs.mkdirSync(out);
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

function convert(name: string, format: string): void {
  const local = process.env.SOFFICE;
  const dir = local ? work : "/work";
  const args = [
    "--headless",
    "--convert-to",
    format,
    "--outdir",
    `${dir}/out`,
    `${dir}/${name}.xlsx`,
  ];
  if (local) execFileSync(local, args, { stdio: "pipe" });
  else
    execFileSync(
      "docker",
      [
        "run",
        "--rm",
        "--network=none",
        `--user=${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`,
        "--env=HOME=/tmp",
        `--volume=${work}:/work`,
        IMAGE,
        "soffice",
        ...args,
      ],
      { stdio: "pipe" },
    );
}

async function tracker(bytes?: Uint8Array) {
  const handle = new FakeFileHandle("Jobs.xlsx", bytes);
  const handles = new FakeHandles();
  await handles.put(ID, handle.asHandle());
  const source = new FileSource(handles, ID, "Jobs.xlsx");
  const backend = new XlsxBackend(source, { today: () => TODAY });
  return { handle, handles, backend };
}

/** Adds jobs, then moves the first one, so that rows shift. */
async function edit(backend: XlsxBackend): Promise<void> {
  for (const company of ["Zeta", "Alpha"])
    await backend.insertRow({
      company,
      title: "Added by a test",
      status: "Saved",
      updatedOn: TODAY,
    });
  const { rows } = await backend.load();
  const row = must(rows.find((r) => r.company === "Zeta"));
  await backend.setStatus(row.ref, "Applied", row.status);
}

/** Each job's kept values and the text of the formulas in its row, by job. */
async function jobs(bytes: Uint8Array) {
  const { doc } = readDocument(await openWorkbook(bytes));
  const [header = [], ...rows] = doc.tables.main;
  const at = (name: string) => header.indexOf(name);
  const value = (row: Cell[], name: string) => String(row[at(name)] ?? "");
  return rows
    .filter((row) => value(row, "Company") !== "")
    .map((row) => KEPT.map((name) => value(row, name)));
}

async function check(name: string, bytes: Uint8Array): Promise<void> {
  fs.writeFileSync(path.join(work, `${name}.xlsx`), bytes);
  convert(name, XLSX);
  convert(name, CSV);
  const converted = new Uint8Array(
    fs.readFileSync(path.join(out, `${name}.xlsx`)),
  );
  const ours = await jobs(bytes);
  expect(ours.length).toBeGreaterThan(0);
  expect(await jobs(converted)).toEqual(ours);
  const { main } = readDocument(await openWorkbook(bytes));
  const csv = fs.readFileSync(
    path.join(out, `${name}-${main.name}.csv`),
    "utf8",
  );
  for (const [company = ""] of ours) expect(csv).toContain(company);
  // Formulas keep pointing at the same cells, whatever the program rewrote.
  expect(await formulas(converted)).toEqual(await formulas(bytes));
}

/** The main tab's formulas as "cell=text". */
async function formulas(bytes: Uint8Array): Promise<string[]> {
  const wb = await openWorkbook(bytes);
  const root = wb.worksheet(readDocument(wb).main).root;
  return [...walk(root)]
    .filter((el) => el.local === "c" && child(el, "f") !== undefined)
    .map((el) => {
      const text = textOf(child(el, "f")).replace(/\s+/g, "");
      return `${attr(el, "r")}=${text}`;
    });
}

describe("LibreOffice reads what the Excel backend writes", () => {
  it("a new tracker with jobs added and moved", async () => {
    const { handle, handles, backend } = await tracker();
    await excelProvider({ handles }).create({
      title: "",
      statusMode: "single",
      fileId: ID,
    });
    await edit(backend);
    await check("new", handle.bytes);
  });

  it("a tracker with formulas after rows moved", async () => {
    const bytes = await trackerBytes(baseTables(), {
      formulas: ["1:6", "2:6", "3:6"],
    });
    const { handle, backend } = await tracker(bytes);
    await edit(backend);
    await check("moved", handle.bytes);
  });

  it.each(["excel-windows", "excel-mac", "google-sheets"])(
    "the %s fixture after edits",
    async (name) => {
      const { handle, backend } = await tracker(await fixture(name));
      await edit(backend);
      await check(name, handle.bytes);
    },
  );
});
