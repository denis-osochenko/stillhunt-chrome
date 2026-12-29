# Stillhunt: low-level design (Excel file storage)

Date: 2026-12-22. What to know before changing the Excel backend or the pages around it. Architecture: [Excel storage HLD](../hlds/2026-12-22-excel-storage.md). Behaviour: [Excel storage PRD](../prds/2026-12-22-excel-storage.md). Adding a backend in general: [extension points LLD](2026-12-19-extension-points.md).

## 1. Rules that must not be broken

1. **Only the worker reads or writes the file's content.** Pages call the pickers, `queryPermission`, `requestPermission` and, for the file watch, `getFile` for its date and size.
2. **Only these handle methods are used:** `getFile`, `createWritable`, `queryPermission`, `requestPermission` (PRD §14.3). The pickers are read from `window` at the click.
3. **A part that is not changed is copied as its compressed bytes.** Never re-serialise a part "to be safe".
4. **Nothing is written before `checkKept` passed on the same workbook.** A new kind of content that holds cell addresses needs a line in `sheet-references.ts` or `part-references.ts`, which `checkKept` and `moveRows` share.
5. **An Excel write never reaches `sh:queue`** and never ends as `queued`.
6. **No code that runs for an Excel tracker may call the Google client, `services.auth` or `services.pick`**, except the sign-out after a finished switch.
7. **The backend throws no retryable code** (`Offline`, `RateLimited`, `AuthExpired`).

## 2. Files

| Path | Holds |
| --- | --- |
| `src/platform/file-handles.ts` | The IndexedDB store of handles by id: `putHandle`, `getHandle`, `keepOnlyHandle`. |
| `src/platform/file-access.ts` | For pages, as `fileServices`: `supported`, `pickNew`, `pickExisting`, `keepAs`, `allow`, `probe`. |
| `src/tracker/file-problem.ts` | `FileProblem` and its texts: `reasonOf` (PRD §7.2), `refusalOf` (PRD §4.4). |
| `src/backends/excel/ooxml/zip.ts` | `readZip`, `writeZip`: entries keep their compressed bytes until changed. |
| `src/backends/excel/ooxml/xml.ts` | A lossless XML tree: `parseXml`, `serializeXml` and helpers that match names without their prefix. |
| `src/backends/excel/ooxml/parts.ts` | The package: its parts, content types and the relationships between them. |
| `src/backends/excel/ooxml/formula-tokens.ts` | A formula cut into references and the text between them. |
| `src/backends/excel/ooxml/refs.ts` | Cell references in formulas: `rewriteFormula`, `rewriteRuleFormula`, `shiftFormula`, `coversSomeJobs`, `parseRange`, `formatRange`, `moveSqref`. |
| `src/backends/excel/ooxml/number-format.ts`, `number-format-parse.ts` | `formatNumber(value, code)`: the text a cell shows. |
| `src/backends/excel/ooxml/workbook.ts`, `sheet.ts`, `styles.ts`, `strings.ts` | The workbook, its sheets, cell styles and shared strings. |
| `src/backends/excel/ooxml/moves.ts` | `moveRows`: rows of one sheet change places, and every reference to them follows. A first pass writes nothing, so a refusal leaves the workbook as it was. |
| `src/backends/excel/ooxml/checks.ts` | `checkKept`: throws `FileProblem` `unkept` with the name of what cannot be kept. It runs the same walk as `moveRows`, so both refuse the same things. |
| `src/backends/excel/ooxml/rewriting.ts` | `Rewriting`: what one formula or range becomes, and when it is refused. |
| `src/backends/excel/ooxml/sheet-references.ts`, `part-references.ts` | The walk: every place that holds a cell address, in a worksheet's own XML and in the other parts. New kinds of content go here. |
| `src/backends/excel/ooxml/shared-formulas.ts` | Shared formulas, read with the text each cell has and written out as plain ones. |
| `src/backends/excel/ooxml/links.ts` | `pointLink`: the hyperlink of an edited Link cell follows its new address. |
| `src/backends/excel/file.ts` | The write cycle of HLD §2 on one handle: read, look again, replace, read back. Maps browser errors to `FileProblem`. |
| `src/backends/excel/layout.ts` | Our colour rules, dropdowns, filter, header style and category colours: what is wanted, whether it is in place, and putting it there. |
| `src/backends/excel/dropdowns.ts`, `areas.ts` | One dropdown of a column, in the plain or the `extLst` form: in place or not, and putting it there; the areas an `sqref` lists. |
| `src/backends/excel/new-tracker.ts`, `rule-formula.ts` | A finished new tracker; the colour rule formula, in a short form when the usual one is too long for Excel. |
| `src/backends/excel/document.ts`, `edit.ts`, `tidy.ts` | The workbook seen as a `TrackerDocument`; table changes put into cells; what a read puts in place. |
| `src/backends/excel/backend.ts`, `provider.ts` | The `TrackerBackend`: every call is one read and at most one replacement. The provider runs them one after another across all backends of all files, so a load that tidies never overlaps a write. |
| `src/ui/shared/file-state.ts` | `fileStateOf(snapshot)`: what a page shows for an Excel tracker (§6). |
| `src/ui/shared/file-watch.ts` | The file watch (§5). |
| `src/ui/onboarding/excel-steps.ts`, `src/ui/onboarding/storage/` | The storage choice and the Excel steps of set-up. |

## 3. Connection, errors and snapshot

- `BackendConfig` for Excel is `{ type: "excel", id, name }`: `id` is a `crypto.randomUUID()` made when the file is picked, `name` the full file name with `.xlsx`. The stored shape of `sh:backend` is the same as for Google Sheets.
- IndexedDB database `sh:files`, store `handles`, key = id. The page stores the handle before it calls the worker. A computer that opens the file of a connection made elsewhere (same file name, no handle here) stores the handle under the connection's id with `keepAs` and opens that id; a new id would disconnect the other computer. After create, open and disconnect the worker calls `connected(config)`, which keeps the connected handle and removes the others.
- Error codes, none retryable:

| Code | When | Extra |
| --- | --- | --- |
| `FileAccess` | `queryPermission({ mode: "readwrite" })` is not `granted`. | |
| `FileProblem` | Any other problem reading or writing. | `problem`: a `FileProblem`; `message` is `reasonOf(problem)`. |
| `FileElsewhere` | The connection has no handle in this browser. | |

- `FileProblem` is `{ kind, what? }` with kinds `missing`, `busy`, `unwritable`, `password`, `unreadable`, `unkept` (with `what`, for example "merged cells across rows") and `noHeader`.
- Browser errors: `NotFoundError` is `missing`; `NotAllowedError` is `FileAccess` when permission is not granted, else `unwritable`; `NoModificationAllowedError`, `InvalidStateError` and `NotReadableError` are `busy`; anything else is `unwritable` on a write and `unreadable` on a read.
- For an Excel tracker any failed load, and any write that failed with `FileAccess` or `FileProblem`, gives a snapshot with `readOnly: true`, `stale: true`, the `error` and the last good rows. The next load that succeeds clears it.
- `LoadResult.fileStamp` and `TrackerSnapshot.fileStamp` hold `<lastModified>:<size>` of the file as last read.
- `BackendProvider.direct: true` marks a backend whose writes are never persisted. `WriteQueue.push(op, target, { volatile: true })` keeps such an entry in memory; every other queue method treats it like a stored one. A direct backend is never served from the 30 s cache; the backend skips parsing when the bytes are the ones it parsed last.

## 4. The workbook

- **Tidying on load:** seed blank or missing `Statuses`, `Categories` and `Settings` tabs; put colour rules, dropdowns and `Formatting version` in place; sort. `ensureSchema` adds missing columns and tabs and runs only on open. One load writes at most once. A write changes only its own cells and the row order; what it puts out of place (a new label without a colour rule) is tidied by the load that follows.
- **Rows.** Job rows are rows 2 to the last row with a Title, a Status or an Updated on date; the rows below them (a total, a note, a row with only a Company) stay below, as sorting leaves them there anyway. `RowMove` maps every old row to its new one. A reference to one row follows it. A range that starts at row 1 or 2 and reaches at least the last job row covers all jobs and grows with them. Any other range over several rows of the tracker tab is `unkept`. Whole columns are left alone. References in names, charts, other tabs, colour rules, dropdowns, links, comments, tables and pivot sources follow the same rule; a rule or dropdown on some rows is split instead of refused, because its address may be a list. Filters, sort states and Excel's hidden filter names only describe a view, so they are stretched over all jobs, also from the header alone; a load does this too when the tracker's filter stops short of the last job. Refused as well: a data table on the tracker tab, a form control linked to a job row, and a reference across several tabs, wherever it is.
- **Shared formulas** on the tracker tab are written out as plain ones before a cell or a row of it changes.
- **On every write:** `calcChain.xml` is dropped (Excel rebuilds it) and the workbook is marked `fullCalcOnLoad`.
- **Dates** are serial numbers with the format `yyyy-mm-dd`, on date cells that get a value. Workbooks with the 1904 date system are `unkept`.
- **A new row** takes the cell styles of the row that was the first job row.
- **Our colour rules** come first, on `A1:<last header column>1048576`, with the formula of `ruleFormula`. Excel takes formulas up to 8,192 characters, so a longer one is written in the short form of `layout.ts`. A user's rules follow in their own order, those in `extLst` included: Excel counts one row of priorities for both.
- **Our dropdowns:** Status in single mode, from `Statuses!$A$2:$A$<n>`; Category on `Statuses`, from `Categories!$A$2:$A$<n>`. They only suggest: any text is accepted. A dropdown is ours when its source is that column, also in the form Excel gives a list from another tab when it saves: an `x14:dataValidation` in `extLst`. In place, it is left in that form; otherwise one plain dropdown replaces it.

## 5. The file watch

An open extension page calls `probeFile(id)` once a second. The answer is `<lastModified>:<size>`, `no-access` or `gone`. When it changes and is not what the snapshot already says, the page calls `tracker.load`. The page also calls it when it becomes visible. While the file is a problem and the probe stays the same, the page asks again every 5 seconds: closing Excel frees a file without changing it, and a broken file must not be read in a loop.

## 6. What pages show

`fileStateOf(snapshot)` returns `null` for no tracker or a Google Sheets one, else `{ kind: "ok" | "access" | "problem" | "elsewhere", name, reason, at }`. Texts and actions are in PRD §7. A page asks for access with `services.files.allow(id)` inside the click and then calls `tracker.refresh`. While Chrome's question is open for more than 300 ms the notice adds the "Allow on every visit" sentence.

`isFile(snapshot)` decides between "sheet" and "file" in every text (PRD §8.2) and hides every link of PRD §8.1.

## 7. Tests

- `src/backends/excel/backend.contract.test.ts` runs the backend contract on a real `.xlsx` in a fake handle (`test/fakes/excel/`); `backend.test.ts` lets that file lose access, fail or change under the backend's feet; `backend.perf.test.ts` holds the 0.5 s of PRD §3.
- `test/fixtures/excel/` holds files saved by other programs or libraries; tests compare every part that is not ours byte for byte.
- `e2e/excel.spec.ts` replaces the pickers with ones that return a file of the browser's private file system, and Chrome's permission with one the test sets, in the pages and the worker (`e2e/pages/excel-file.ts`). Everything else is the built extension. It builds and reads files with the product's own sources, loaded through Vite.
