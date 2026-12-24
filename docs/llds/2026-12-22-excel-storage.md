# Stillhunt: low-level design (Excel file storage)

Date: 2026-12-22. What to know before changing the code of this feature. Extends the [initial LLD](2026-12-16-initial.md), the [board LLD](2026-12-18-board.md) and the [extension points LLD](2026-12-19-extension-points.md); where they differ, this file wins, including extension points §3 on local files. Requirements: [PRD](../prds/2026-12-22-excel-storage.md). Architecture: [HLD](../hlds/2026-12-22-excel-storage.md). "§n" cites this file.

## 1. Rules that must not be broken

All rules of initial §1 hold; "only the worker talks to Sheets" extends to the file: **only the worker reads or writes it**. In addition:

1. **Nothing is lost.** A zip entry Stillhunt does not change is copied with its compressed bytes. In a changed XML part, every node it does not change is written back as read.
2. **Refuse rather than guess.** Anything on the main tab that could hold a cell reference and is not in the lists of §6 makes the file incompatible.
3. **Every save reads first** and replaces the file with one `createWritable` / `close`. Nothing is queued, retried later or written from a cached document.
4. **No change, no write.** A load of a tidy file leaves it byte for byte as it was.
5. **`requestPermission` and the two pickers are called only from a click handler in a page, as its first asynchronous call.** The worker calls `queryPermission` only.
6. **Files are reached only through** `window.showSaveFilePicker` / `window.showOpenFilePicker`, looked up at call time, and the returned handle's `name`, `getFile`, `createWritable`, `queryPermission`, `requestPermission` (PRD §14.3). No test switch, no other handle method.
7. **`src/xlsx` knows nothing about trackers** and imports nothing outside itself. Its zone line is in `eslint.config.js` with a case in `test/guards/lint-rules.test.ts`.
8. **Text is never written as a formula.**
9. **Google Sheets behaviour does not change.** `RULE_VERSION`, the Sheets formula and the Sheets formatting hash stay as they are.

## 2. Files

### 2.1 New

| File | Holds |
| --- | --- |
| `src/xlsx/zip.ts`, `crc32.ts` | `readZip`, `writeZip`; deflate and inflate through `CompressionStream` / `DecompressionStream`. |
| `src/xlsx/xml.ts` | `parseXml`, `serializeXml`, element helpers. |
| `src/xlsx/package.ts` | Parts, relationships, content types: `openPackage`, `XlsxPackage`. |
| `src/xlsx/workbook.ts` | Sheet list, defined names, `date1904`, `calcPr`, adding a sheet: `openWorkbook`, `Workbook`. |
| `src/xlsx/sheet.ts`, `cells.ts`, `strings.ts` | Rows and cells of one worksheet; cell value types; shared strings and `_xHHHH_` escaping. |
| `src/xlsx/styles.ts`, `colour.ts`, `num-format.ts` | `cellXfs`, `fills`, `fonts`, `borders`, `dxfs`; theme, tint and indexed colours; display text of a number. |
| `src/xlsx/formula.ts` | Formula tokenizer and reference rewriter. |
| `src/xlsx/row-map.ts` | `RowMap`, `classifyArea`, `mapArea`. |
| `src/xlsx/move.ts`, `move-parts.ts` | Apply a `RowMap` to the moved sheet; to everything else that points at it. |
| `src/xlsx/compat.ts` | `checkCompatible`. |
| `src/xlsx/hyperlinks.ts` | `followLink`: a cell's hyperlink after its text changes. |
| `src/xlsx/blank.ts`, `errors.ts` | An empty package; `XlsxError`. |
| `src/backends/excel/provider.ts`, `backend.ts` | `excelProvider`, `XlsxBackend`, `HandleStore`. |
| `src/backends/excel/file.ts` | `FileSource`: stamps, reading, replacing, error mapping. |
| `src/backends/excel/tables.ts`, `writes.ts`, `formatting.ts` | Workbook to `TrackerDocument`; document changes to workbook; header, filter, dropdowns, colour rules. |
| `src/platform/file-handles.ts` | `indexedDbHandles(): HandleStore`. |
| `src/platform/file-dialogs.ts` | `pickersAvailable`, `pickNewFile`, `pickExistingFile`, `askAccess`. |
| `src/service/immediate.ts`, `watch.ts` | Writes of an immediate backend; `tracker.check`. |
| `src/ui/shared/file-access.ts` | Preloaded handle for the permission click, the 1 s check, reload on visible. |
| `src/ui/shared/tracker-words.ts` | The texts that differ between "sheet" and "file", and the file notices. |
| `src/ui/kit/ExcelNotes.svelte` | The "Good to know" notes of PRD §4.5, used by Done and Settings. |
| `src/ui/onboarding/steps/StorageStep.svelte`, `ChoiceCard.svelte`, `StatusModeField.svelte` | The storage choice; the large choice button; the status mode radios of both new-tracker forms. |
| `src/ui/onboarding/excel/` | `flow.ts`, `NewFileStep.svelte`, `FileAccessStep.svelte`, `SwitchNotes.svelte`. |
| `src/ui/onboarding/google/` | `google-steps.ts`, `SignInStep`, `AccountButton`, `ReadOnlyConfirmStep`, `ReadOnlyRefusedStep`, moved here (folder cap). |
| `test/fakes/excel/` | `handle.ts` (in-memory `FileSystemFileHandle` with permission, failures and outside edits), `handles.ts` (in-memory `HandleStore`), `workbook.ts` (builds packages from XML strings), `tracker.ts` (a tracker file from tables, and its tables and rules back). |
| `test/fixtures/xlsx/` | Hand-written workbooks in the shapes Excel and Google Sheets save, as unzipped XML folders, zipped at test time. |
| `test/office/`, `vitest.office.config.ts` | The LibreOffice check and its image (§12.6). |
| `e2e/excel.spec.ts`, `e2e/pages/file-stubs.ts` | The end-to-end tests and the browser with stand-in dialogs. |

`src/xlsx` stays under the folder cap of 20 and every file under 450 lines.

### 2.2 Changed

| File | Change |
| --- | --- |
| `src/backends/types.ts` | `"excel"` in `BACKEND_TYPES`; `BackendProvider.immediate`, `adopt`, `prune`, `create({ …, fileId })`; `TrackerBackend.probe`; `LoadResult.stamp`. |
| `src/errors.ts` | Codes `FileAccess`, `FileProblem`, `FileNotHere`. |
| `src/tracker/formulas.ts`, `colors.ts` | `fileRuleFormula`; an optional dialect argument of `formattingVersion`. |
| `src/service/backend-config.ts`, `backend-factory.ts`, `types.ts` | Stored Excel shape; `BackendHandle.immediate`; `inspect` by type; `adopt` and `prune` passed through. |
| `src/service/tracker-service.ts`, `connection.ts`, `stale-snapshot.ts`, `site-access.ts`, `worker.ts`, `validate.ts` | §8. |
| `src/service/contract/tracker-rpc.ts`, `snapshot.ts`, `outcomes.ts`, `page-services.ts` | `tracker.check`, `ui.openBoard`, `fileId` and `type` params, `fileStamp`. |
| `src/platform/rpc.ts`, `app-page.ts` | The sender's `documentId` in the handler context; `?onboarding=1` also applied to an existing tab. |
| `src/entrypoints/background.ts` | `excelProvider({ handles: indexedDbHandles() })`; `signOut` passed to the service. |
| UI, `src/content` | §9, §10. |

## 3. Interfaces

```ts
// src/backends/excel
export interface HandleStore {
  get(id: string): Promise<FileSystemFileHandle | null>;
  put(id: string, handle: FileSystemFileHandle): Promise<void>;
  remove(id: string): Promise<void>;
  keepOnly(id: string | null): Promise<void>;
}
export function excelProvider(deps: { handles: HandleStore; today?: () => LocalDate }): BackendProvider;
// XlsxBackend(source, { today?, formatOnLoad? }); formatOnLoad: false makes a load only sort.

// src/backends/types.ts, additions
export interface BackendProvider {
  /** Writes run at once, are never queued, and pages are never served a cached copy. */
  readonly immediate?: true;
  create(opts: { title: string; statusMode: StatusMode; fileId?: string }): Promise<BackendConfig>;
  /** Called before the config is stored; may return it under another id. */
  adopt?(next: BackendConfig, current: BackendConfig | null): Promise<BackendConfig>;
  /** Forgets everything held for trackers other than `keep`. */
  prune?(keep: BackendConfig | null): Promise<void>;
}
export interface TrackerBackend {
  /** A cheap identity of the stored data: "no-access", "missing" or "<lastModified>:<size>". */
  probe?(): Promise<string>;
}
export interface LoadResult { stamp?: string }

// src/xlsx
export function openWorkbook(bytes: Uint8Array): Promise<Workbook>;
export function checkCompatible(wb: Workbook, main: string, jobEnd: number): Promise<string | null>; // the <what> phrase
export interface RowMap {
  /** A new row at row 2 before the permutation. */
  inserted: boolean;
  /** order[i] is the data row (0 = row 2, after the insert) that ends at row i + 2; null: no sort. */
  order: number[] | null;
  /** Last job row before the change. */
  jobEnd: number;
}
export class XlsxError extends Error {
  readonly kind: "notZip" | "encrypted" | "corrupt" | "tooLarge" | "unsupported";
}

// src/platform/file-dialogs.ts
export function pickersAvailable(): boolean; // both functions exist
export function pickNewFile(suggestedName: string): Promise<FileSystemFileHandle | null>; // null: AbortError
export function pickExistingFile(): Promise<FileSystemFileHandle | null>;
export function askAccess(handle: FileSystemFileHandle): Promise<boolean>; // false also on SecurityError
```

Both dialogs pass `types: [{ description: "Excel workbook", accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } }]` and `excludeAcceptAllOption: true`; the save dialog passes `suggestedName: "<name>.xlsx"`.

RPC, added or changed:

| Method | Callers | Params → result |
| --- | --- | --- |
| `tracker.check` | page | none → none |
| `ui.openBoard` | page, content | none → none; `openAppPage("board")` |
| `tracker.create` | page | adds `fileId`: required for `excel`, refused for `google-sheets`; no `folderId` with `excel` |
| `tracker.inspect` | page | `{ type, fileId }` |
| `tracker.open` | page | as before; `name` is `handle.name` |

For `excel`, `fileId` must be a UUID and `name` may be up to 255 characters.

## 4. Data formats

### 4.1 Stored

| Where | Value |
| --- | --- |
| `storage.sync` `sh:backend` | `{ "type": "excel", "fileId": "<uuid>", "fileName": "Job tracker 2026-12.xlsx" }`. Google Sheets stays `{ type, sheetId, sheetName? }`. In `BackendConfig`, `id` is `fileId` and `name` is `fileName`; `configKey` is `excel:<uuid>`. |
| IndexedDB, database `storageKey("files")`, store `handles` | key `fileId`, value the `FileSystemFileHandle`. |
| Snapshot | `backend: "excel"`, `source: { id: fileId, name: fileName }`, `fileStamp?: string`. `toPageSnapshot` drops `fileStamp`. `pendingWrites` is always 0, `pending` empty. |

### 4.2 Package (`src/xlsx`)

- **Zip in:** end of central directory, zip64 records when present, then the central directory; methods 0 (stored) and 8 (deflate); UTF-8 names. More than 10,000 entries or 200 MB uncompressed (counted while inflating, not trusted from the header) is `tooLarge`. A bad CRC of a part that is read is `corrupt`; an entry with the encryption flag is `encrypted`.
- **Not a zip:** a compound file (`D0 CF 11 E0 A1 B1 1A E1`) holding an `EncryptedPackage` entry is `encrypted`; anything else is `notZip`.
- **Zip out:** unchanged entries keep their compressed bytes, method, name and time, with sizes and CRC in the local header (no data descriptor). Changed and new entries are deflated. Entry order is kept, new entries go last.
- **XML:** the parser keeps prefixes, attribute order, quote characters, entities as written, comments, processing instructions, CDATA and whitespace. An unmodified start tag is written back from its source text. Elements are matched by namespace URI and local name. A `DOCTYPE` is `corrupt`. New elements take the prefix the part uses for that namespace.
- **Children order:** inserted elements go in schema order (`CT_Worksheet`, `CT_Workbook`, `CT_Stylesheet`); the order tables live next to the code that inserts.

### 4.3 Cells

| Read | Value in the tables |
| --- | --- |
| `t="s"`, `t="inlineStr"`, `t="str"` | string; rich text runs joined; `_xHHHH_` decoded |
| no `t`, number | number; in a date column it is a serial (plus 1462 when `date1904`) |
| `t="b"`, `t="e"` | boolean; the error text |
| `t="d"` | the ISO date string |
| with `<f>` | the cached `<v>`, empty when there is none; the cell joins `formulas` |

Numbers and booleans in user columns join `typed` with their display text: General, fixed decimals, thousands, percent, currency and date/time codes of `numFmt`; any other code shows as General.

| Written | As |
| --- | --- |
| text | `t="inlineStr"`, `<t xml:space="preserve">`; characters XML cannot hold and literal `_xHHHH_` patterns escaped; more than 32,767 characters is `SchemaInvalid` |
| date | serial (minus 1462 when `date1904`); a cell whose style has no date format gets `yyyy-mm-dd` added to it, one that has keeps it |
| empty | the `<c>` keeps its style and loses value, type and formula |

A written cell keeps its style. A new row takes each cell's style from the row that was row 2.

A cell's hyperlink follows a change of its text (`src/xlsx/hyperlinks.ts`) when the cell is in the `Link` column, or when the link pointed at the address the old text spelled out. It is retargeted to the new text if that is an `http`, `https` or `mailto` address of at most 2,079 characters, and removed otherwise; a link to a place inside the file is removed. A link over several cells is cut around the changed one, and relationships are never edited in place because several links may share one.

### 4.4 The tracker's look

| Item | In the file |
| --- | --- |
| Tabs | `Tracker`, `Statuses`, `Categories`, `Settings`; a missing one is added after the last sheet |
| Header row | bold, grey fill, solid bottom border; frozen pane at `A2` |
| Filter | `autoFilter` over the header and job rows, with the hidden name `_xlnm._FilterDatabase`; added to a new file, grown with the data |
| Column widths | set on a new file only |
| Status dropdown (single mode) | list validation on `D2:D1048576` (the Status column), `formula1` `Statuses!$A$2:$A$500`, `showErrorMessage="0"` |
| Category dropdown | the same on `Statuses!B2:B500` with `Categories!$A$2:$A$500` |
| Ours | a list validation on those columns whose `formula1` is `[']<tab>[']!$A$<n>[:$A[$<m>]]` and whose `showErrorMessage` is off. History mode removes ours; `n ≠ 2`, or a range that stops short of the last row, rewrites it |
| Colour rules | one `<cfRule type="expression">` per coloured category, `sqref` `A1:<last header column>1048576`, a `dxf` with a solid fill, placed before the user's rules (lower `priority`); rules whose formula `isOurFormula` are replaced |
| Category colour | the static fill of `Categories` column B (rgb, theme with tint, indexed); no fill or white counts as none; the cell's text is ignored (initial PRD §5.2). A seeded tab gets `categoriesNamesTable()` and fills, never hex text |

### 4.5 Colour-rule formula for files

`fileRuleFormula(spec, column)` returns the formulas of one rule spec, without a leading `=`, each of one of these forms:

```
AND(N("stillhunt:v1")=0,ROW()>1,ISNUMBER(FIND(","&L&",",LIST)))
AND(N("stillhunt:v1")=0,ROW()>1,OR(ISNUMBER(FIND(","&L&",",LIST)),AND(L<>"",ISERROR(FIND(","&L&",",KNOWN)))))
```

`L` is the latest label: `TRIM(RIGHT(SUBSTITUTE(N,",",REPT(" ",120)),240))`, with `N` the normalised cell of the Sheets formula (`norm` in `formulas.ts`). `LIST` and `KNOWN` are `,a,b,c,` in lower case with `"` doubled, cut into literals of at most 255 characters joined by `&`. A spec with no labels keeps only the fallback branch; a formula over 8,192 characters splits its labels over several rules. It uses no array constant, which conditional formats do not allow. `matchesSpec` stays the oracle for both dialects.

The `Formatting version` of a file is `formattingVersion(labels, statusColumn, categories, width, "file1")`. Without the last argument the hash is what it is for Google Sheets.

## 5. Reading and saving (`src/backends/excel`)

Every method reads the file; the backend holds no document between calls.

**Read:** handle from the store (none → `FileNotHere`) → `queryPermission({ mode: "readwrite" })` (not `granted` → `FileAccess`) → `getFile` → bytes (`NotReadableError`: again, three times) → `openWorkbook` → main tab (`Tracker` in any case, else the first worksheet) → `jobEnd` → `checkCompatible` → `TrackerDocument`.

**`load`:** read; when there is a `Status` column and the `Formatting version` is stale or a side tab is blank or missing, run the formatting pass (as `ops.ensureFormatting`, with the file formatting of §4.4); sort (`ops.sortDocument`); if either changed something, replace once. A failed tidy write is a failed load: unlike Sheets, the file is the only copy and an unwritable file is a file problem (PRD §7.2). `stamp` is that of the file as left.

**Writes** (`insertRow`, `setStatus`, `updateCells`, `undoStatus`, `setStatusMode`, `addLabels`, `setSetting`): read → the same op from `backends/ops` → sort where the memory backend sorts → `RowMap` → `move` → write changed cells → replace. A no-op op (same status, existing labels) writes nothing. `setStatusMode` also adds the Status dropdown (single, when the column has no validation) or removes ours (history), as `SheetsBackend` does; the formatting version does not cover the mode. `updateCells` sees `formulas` and `typed` from the same read; `FormulaCell` and `TypedCell` are rethrown with "file" wording.

Side tabs are written cell by cell, only where the trimmed text changed (initial §1 rule 6).

**Replace:**

```
w = handle.createWritable()
w.write(bytes)
if stamp(handle.getFile()) != stamp read: w.abort(), start again from Read (3 times, then FileProblem "another program is using it")
w.close()
```

Any failure calls `abort`. After a change that moved rows or wrote cells, `calcChain.xml` is removed when the package has formulas, and `workbook.xml` gets `<calcPr fullCalcOnLoad="1">`.

**`ensureSchema`, `ensureFormatting`:** apply their pass and replace only when the resulting package differs from the one read, so opening a tracker that is already in order writes nothing. Both passes are deterministic and reuse identical styles.

**`create`:** `blank.ts` package with four empty tabs in the order `Tracker`, `Statuses`, `Categories`, `Settings` (initial PRD §5.1) → `ops.ensureSchema`, with the seeded `Categories` written as above → status mode → formatting pass → replace. The config name is `handle.name`.

**`inspect`:** read without tidying; returns `TrackerPreview` with `canEdit: true`. Its errors carry the set-up wording of PRD §4.4 (§11).

**`adopt`:** when `current` is an Excel config with the same `name`, and this browser has no handle for `current.id` or that handle's file is gone (`probe` answers `missing`), move the new handle to `current.id` and return the config with that id: the same tracker, opened on a second computer or found again. Otherwise return `next`: it is another file, a switch for every computer of the profile.

## 6. Compatibility and references (`src/xlsx`)

`jobEnd` is the last row of the main tab with a value in `Company`, `Title`, `Status` or `Updated on` (1 when there is none). Rows below it have no status and no date, so the sort leaves them where they are.

### 6.1 Areas

`classifyArea(area, jobEnd)` for an area of the main tab, rows `a..b`; the first match wins. `mapArea` applies the row map.

| Class | Test | With the map |
| --- | --- | --- |
| `columns` | whole columns | unchanged |
| `single` | `a = b` | the new row of `a`; `a > jobEnd`: `a + inserted` |
| `header` | `b = 1` | unchanged |
| `covering` | `a ≤ 2` and `b ≥ max(jobEnd, 2)` | `a .. b + inserted`, capped at 1048576 |
| `below` | `a > jobEnd` | `a + inserted .. b + inserted` |
| `partial` | anything else | incompatible |

Absolute and relative references are rewritten alike. In the rules of the main tab, an area that mixes a fixed and a moving row is kept only when the fixed row is at most 2 or at least `jobEnd`. An insert grows such a fixed row by one when it is at or below `jobEnd` (as the start of the area, only below row 2), so a file Stillhunt has saved is still accepted.

A rule of another tab has one formula for every cell of its `sqref`, and each cell reads a relative row as many rows further down as it is below the first. Such a reference is kept only when the `sqref` is a single row, or when what every cell reads is header only, entirely below the job rows, or covering all of them. Anything else is refused: the cells would have to read rows that a sort scatters.

### 6.2 Formulas

The tokenizer knows string literals, quoted and unquoted sheet names, cell, column and row references, 3-D spans, external references `[n]`, structured references, names, functions (`LOG10(` is not a cell), error literals and array constants. A reference without a sheet name belongs to the formula's own sheet. External and structured references are left as they are. Shared formulas that touch the main tab are expanded into plain ones before any move.

Refused: a 3-D span that includes the main tab; a range operator with a function or name on either side of a main-tab reference (`A2:INDEX(…)`); a partial area.

### 6.3 What holds references

| Holder | Treatment |
| --- | --- |
| Cell formulas on every sheet, defined names | §6.2. A print area that is partial is left as written |
| Conditional format and validation formulas on every other sheet, sparkline data ranges on every sheet, drawing `textlink` | references to the main tab by §6.1; partial is refused |
| Hyperlink `location` on every sheet | references to the main tab by §6.1; partial is refused |
| Charts (`f` elements of chart and `chartex` parts) | §6.1 |
| Pivot cache `worksheetSource` on the main tab | §6.1; a pivot table placed on the main tab is refused |
| Tables on the main tab | must start at row 1 and be `covering`; `ref` and its `autoFilter` grow; a totals row is refused; a query table is refused |
| `autoFilter`, `sortState` (on its own or inside `autoFilter`), `_xlnm._FilterDatabase` | end grows to cover the job rows; never shrinks |
| Conditional formats, validations, `ignoredErrors`, `protectedRanges`, their `x14` forms | each row of `sqref` is mapped on its own and the result re-joined; the new row is in it when the old row 2 was. Relative references of the rule are re-anchored to the new first cell. Absolute references follow §6.1 |
| Comments, VML notes, threaded comments | follow their row |
| Hyperlinks | follow their rows, one element for each run the rows end up in; the new row joins only a link that starts at row 1 or 2 and reaches past both row 2 and `jobEnd` |
| Merged cells | within one row: follow it; across job rows: refused; header or below: shift |
| Drawing anchors on the main tab | from and to in one job row: follow it; otherwise unchanged |
| Sparklines on the main tab | location follows its row |
| Array formulas | one cell: follows; several job rows, or a data table: refused |

### 6.4 Main-tab elements and refusals

Kept untouched: `sheetPr`, `sheetViews`, `sheetFormatPr`, `cols`, `sheetCalcPr`, `sheetProtection`, `printOptions`, `pageMargins`, `pageSetup`, `headerFooter`, `rowBreaks`, `colBreaks`, `customProperties`, `cellWatches`, `legacyDrawingHF`, `picture`, `phoneticPr`, `drawingHF`, and `extLst` entries holding no formula or reference. `dimension` is recomputed. Rows carry their attributes (height, style, hidden) with them.

| Found | `<what>` |
| --- | --- |
| `_xmlsignatures` | a digital signature |
| VBA project or a macro-enabled content type | macros |
| macro or dialog sheet | a macro or dialog sheet |
| Strict OOXML namespace | the Strict Open XML format |
| `customSheetViews`, `scenarios`, `dataConsolidate` | custom views; what-if scenarios; a data consolidation |
| `oleObjects`, `controls` | embedded objects; form controls |
| `webPublishItems` | web publishing settings |
| query table, pivot table on the main tab | a data connection; a pivot table on the “Tracker” tab |
| no `Tracker` tab and a first worksheet named like a side tab, so that tab could not be added | a job table on a tab named “Settings” |
| a chart or macro sheet named like a missing side tab | a chart or macro on a tab named “Statuses” |
| any other element of the main sheet | a “<element>” part on the “Tracker” tab |
| a part Stillhunt does not know whose text refers to `Tracker!` | content that refers to the “Tracker” tab |
| partial formula | a formula in <Sheet>!<cell> that covers only some of the job rows |
| partial chart, name, table | a chart / the named range <name> / the table <name> that covers only some of the job rows |
| partial rule, link, sparkline, text box on the holder's tab | a conditional format / a validation rule / a link / a sparkline / a linked text box on the “<Sheet>” tab that covers only some of the job rows |
| partial pivot source | a pivot table source that covers only some of the job rows |
| relative rows in a rule of another tab that a move cannot keep (§6.1) | a conditional format / a validation rule on the “<Sheet>” tab with relative references to the “Tracker” tab |
| a 3-D span or computed range in any holder | <holder> that spans several tabs including “Tracker” / with a computed range over the “Tracker” tab |
| table with a totals row | the table <name> with a totals row |
| merged cells, array formula over job rows | cells merged across job rows (<range>); an array formula over several job rows |
| data table | a data table |

`Tracker` stands for the main tab's real name.

## 7. Errors in the file layer

| Step | Failure | Code and reason |
| --- | --- | --- |
| store | no handle | `FileNotHere` |
| `queryPermission` | not `granted` | `FileAccess` |
| `getFile`, read, write | `NotFoundError` | `FileProblem`: it was moved, renamed or deleted |
| read | `NotReadableError` three times | `FileProblem`: another program is using it |
| `createWritable`, `write`, `close` | `NoModificationAllowedError`, `InvalidStateError` | `FileProblem`: another program is using it |
| any | `NotAllowedError` with permission no longer `granted` | `FileAccess` |
| any | any other exception | `FileProblem`: it can't be changed |
| parse | `XlsxError` `notZip`, `corrupt`, `tooLarge` | `FileProblem`: it isn't a readable Excel file |
| parse | `encrypted` | `FileProblem`: it isn't a readable Excel file |
| compatibility | a phrase | `FileProblem`: it contains <what>, which Stillhunt can't keep safely |
| parse tracker | no `Company` or `Title` | the backend throws `SchemaInvalid`, as every backend does; `loadNow` of an immediate handle publishes it as `FileProblem`: it has no “Company” and “Title” columns |

The thrown message is the whole sentence, `Can't use “<name>”: <reason>.` `FileAccess`: `Allow access to “<name>” to see the latest copy and make changes.` `FileNotHere`: `Your tracker is the Excel file “<name>”. Open it on this computer.`

`probe` answers `no-access`, `missing` (no handle or `NotFoundError`) or the stamp, and never throws.

## 8. Service

- **Writes** (`tracker-service.ts`, `immediate.ts`): `write()` takes its place in an order chain before its first `await`, so calls are saved in the order they arrive. For an immediate handle: on the serial chain, check the stored config still matches the one the call was made for (else `SWITCHED`), `runOp`, `loadNow`, answer `done`. Never `queued`.
- **A failed immediate write:** a file code publishes `staleSnapshot` with that error and the probed stamp, without a load. Any other error (`Conflict`, `Duplicate`, …) reloads. When the calling document is gone (`runtime.getContexts({ documentIds })` is empty), the failure is appended to `sh:failed`, which the board shows.
- **Loads:** for an immediate handle `tracker.load` (a `live` load) ignores the 30 s cache; `page.load` keeps it. A write is followed by a load alone, with no separate formatting call: the load formats. `loadNow` stores `stamp` as `fileStamp`. It calls `probe()` **before** an immediate load or write and stores that value on a file error, so a change that lands during a failing read is seen by the next check.
- **`tracker.check`** (`watch.ts`): on the serial chain, `probe()`; load only when it differs from `snapshot.fileStamp`. A check already waiting is shared.
- **Connection:** `create` and `open` refuse to discard Sheets writes without `discardPending`, as before. After the backend work succeeds: `adopt`, store access `edit` and the config, clear `failed`, `prune(config)`, `backends.invalidate()`, load. Leaving Google Sheets for Excel then calls the injected `signOut`, best effort. `disconnect` calls `prune(null)`. `reconnect` is not used by Excel.
- **A failed create or open stores no config** and leaves the previous tracker connected; the unused handle goes at the next prune.
- **Site access** (`site-access.ts`): a snapshot is "waiting" also when it is an Excel tracker with an error, so a local site choice is not overwritten from a stale copy.

## 9. UI

- **`canWrite`:** also false for `backend === "excel"` with `error`. Every place that tests `readOnly` to show a write control uses `canWrite` instead: `BoardActions`, `Card`, `CardMenu`, `CardPanel`, `cell-rules`, `site-state`. Every place that shows view-only **wording** tests `readOnly` itself, and three of them test `!canWrite` today and change: the popup's `readonly` view (`popup/controller.svelte.ts`), `viewOnly` in `StorageSection` (with its Reconnect), and the view-only line of `JobSitesSection` through `site-state` (which hides the toggle on `!canWrite` and writes that line on `readOnly`).
- **First step:** `Onboarding` takes the page's snapshot as `current`. No tracker → storage choice. `unconfigured` (`app/router.ts`) is also true for `FileNotHere`, which starts at Create or open with the file line; switching → storage choice. Storage choice and sign-in share progress segment 1; the sign-in step and Create or open have **Back**. No page calls `auth` unless Google Sheets is chosen or connected.
- **Texts** are those of the PRD, verbatim: the two cards and "You can switch later in Settings." (§4.1); Create or open with its bold warning, no "Wrong Google account?", Back to the storage choice (§4.2). While switching, the storage choice adds "Your current tracker stays where it is. To bring its jobs along, open a copy of it as an existing tracker." and the expander "How to move a Google Sheet to Excel" (§6). With a tracker already connected it also shows "This changes the tracker on every computer that uses this Chrome profile." before a switch to Excel (§7.3).
- **New tracker form** (`NewFileStep`): status mode radios with history selected; a field labelled "File name", value `trackerTitle(now)` without `.xlsx`; the tip box; "Choose where to save"; "Back"; under the button the line about saving over a file (PRD §4.3). The name is trimmed, `\ / : * ? " < > |` and control characters become spaces, an empty name falls back to the default.
- **Done:** "All set", "Tracker: <file name>" with no link, `ExcelNotes`, "Open board".
- **Cards** are buttons named "Excel file …" and "Google Sheets …". Without `pickersAvailable()` the Excel card is disabled with the PRD §4 line and the tag moves to Google Sheets.
- **Excel flow** (`excel/flow.ts`): dialog → (`askAccess` for an opened file) → `handles.put(new uuid)` → `tracker.inspect` → `tracker.open`, or `tracker.create`. A closed dialog returns to the step it came from. A refusal shows its message with "Pick another". A tracker opens at once; otherwise the preview with "Use this file".
- **Permission** (`file-access.ts`): the handle is loaded when a page mounts and when `source.id` changes. The click handler calls `askAccess` before anything else; **Allow** on the board and in Settings then calls `tracker.refresh` (the popup's writes read the file themselves). While the request is pending the notice adds "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again."
- **Popup:** view order `added`, set-up, not here, file problem, then the Sheets views (`readonly` only when `snapshot.readOnly`), then form, which `FileAccess` reaches. The popup calls `tracker.load` on every open for Excel. With `FileAccess`, the job form's `beforeSubmit` hook (covers Enter) flushes the draft and asks; refused: "Stillhunt needs access to “<name>” to add this job." and the fields stay. "Open board" asks, then opens either way.
- **The add form's draft:** `job-form` drops it before sending, which suits a queue. For Excel it stores it with `sent: true` before the call and drops it only on `done`, so a popup closed during a failing save loses nothing. A `sent` draft whose job is in the snapshot is dropped when the form opens.
- **Failed saves:** the board's in-flight entry is dropped, so the card goes back, and a toast shows the message. After a file error `controller.svelte.ts` and `edits.ts` do not call `reload()`, which would clear the read-only state at once.
- **Notices** are `role="alert"` or `status`: board and Settings show the file problem as `Can't use “<name>”: <reason>. Showing the copy from 14:02.` (the last sentence only when there is a copy) with a "Set up again" link, or the access line with an "Allow" button.
- **File names** are shown whole, with `.xlsx`; where there is no room they are cut with an ellipsis and carry the full name as `title`.
- **Watching:** while `backend === "excel"` and the page is open, visible or not (PRD §5), `tracker.check` every second, one in flight; `tracker.load` each time the page becomes visible.
- **Settings:** `"<file name> · Excel file"`, the hint "On your computer, in the folder where you saved it.", no "Open sheet"; "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs." and `ExcelNotes`; the account section holds only "Disconnect" with "Stillhunt forgets this file. The file itself is not changed."
- **Words and links** (`tracker-words.ts`): the PRD §8.2 texts for Excel, the Google texts unchanged. `sheetUrl` already returns null for another backend, which hides the header, Settings, Done, card menu and panel links. Three controls do not use it and test the backend type: `AddedView` (only "Add another"), the popup's and `AddDialog`'s `onOpenSheet` passed to `JobForm` (only for `google-sheets`), and the popup controller's `openSheet`. The duplicate hints are those of PRD §8.1. `describeError` passes the three file codes through. "Couldn't reach your sheet" (`state/notice.ts`) is replaced by the file notice.
- **Formula note:** "Formula in the file. Updates when the file is opened in Excel or Google Sheets."

## 10. Content layer

`buttonState` adds, from `snapshot.error.code`: `FileAccess` → the normal "Tracker" button, description "Showing the copy from 14:05. Open Stillhunt to update it.", click calls `openBoard` (`ui.openBoard`); `FileNotHere` → the set-up state with the message; `FileProblem` → the existing `Tracker error` state. `SiteServices` and `pageServices()` gain `openBoard`. Cards keep their labels from the last copy.

## 11. Error wording at set-up

| Cause | Message |
| --- | --- |
| encrypted | “<name>” has a password, so Stillhunt can't read it. Remove the password in Excel, or pick another file. |
| not readable | “<name>” isn't an Excel file Stillhunt can read. In Excel, save it as .xlsx and try again. |
| incompatible | “<name>” contains <what>, which Stillhunt can't keep safely. Pick another file, or create a new tracker. |
| permission refused | Stillhunt needs to change this file to keep your tracker. ("Try again", "Pick another") |

## 12. Test cases

Unit tests sit beside their module; the file fake is `test/fakes/excel/`.

### 12.1 `src/xlsx`

| Case | Expected |
| --- | --- |
| zip: fixture round trip with no change | every entry's compressed bytes identical |
| zip: data descriptors, zip64, stored entries, UTF-8 names | read; written with plain headers |
| zip: bad CRC, truncated, too many entries, inflation over the cap | `corrupt` / `tooLarge` |
| zip: password-protected compound file; `.xls`; a PDF | `encrypted`; `notZip`; `notZip` |
| xml: each fixture part parsed and serialised | identical text |
| xml: `DOCTYPE`, unclosed tag | `corrupt` |
| formula: strings holding `A1`, `'Bob''s'!A1`, `LOG10(1)`, `Sheet1:Sheet3!A1`, `[1]Tracker!A1`, `Table1[Company]` | only real references found |
| row map: one test per row of §6.1, with and without insert and sort | the mapped area |
| row map: empty tracker (`jobEnd = 1`), `A2:A1000`, then two adds | `A2:A1002`: it counts both jobs |
| row map: a totals `SUM(H2:H10)` under 9 jobs | `H2:H11`, the total one row lower |
| row map: property test, random sorts over a compatible file | stays compatible; single references name the same job |
| compat: one fixture per row of §6.4 | that phrase; a clean fixture: null |
| move: comment, link, merge in one row, image in one row, CF on three rows, validation | each follows its jobs |
| styles: theme colour with tint, indexed, date format added twice | the colour; one new `xf` |
| cells: `=1+1` as a company name, `_x0041_`, control characters, emoji | read back exactly; no `<f>` |
| num-format: General, `0.00`, `#,##0`, `0%`, `$#,##0`, `dd/mm/yyyy`, unknown | the shown text |

### 12.2 Colour formula

| Case | Expected |
| --- | --- |
| seeded labels, 60 extra labels, labels with `"` | every formula ≤ 8,192 characters, every literal ≤ 255 |
| a table of status cells (empty, trailing commas, `;`, line breaks, double spaces, unknown latest) evaluated by a small evaluator of the functions used | the same answer as `matchesSpec` |
| `isOurFormula` on both dialects | true |
| Sheets formula and formatting hash | unchanged (existing tests) |

### 12.3 Backend

| Case | Expected |
| --- | --- |
| backend contract suite | passes; `ContractHarness` gains an optional `formattingVersion(labels, statusColumn, categories, width)` for the file dialect, and the Excel adapter reports category fills as hex text |
| create, both status modes | four tabs, seed, header style, filter, dropdown in single mode only, colour rules |
| open of a file Stillhunt made (`ensureSchema`, `ensureFormatting`, `load`) | no `createWritable` |
| a workbook downloaded from Google Sheets (fixture) | accepted, with its labels, colours and settings |
| load of a tidy file | no `createWritable` |
| load twice on an untidy file | one write |
| `setStatusMode` single → history → single | dropdown removed, then added; a user's validation untouched |
| load of a file without a `Status` column | loads, not formatted |
| load of a file without side tabs; with a stale Sheets-form rule | added; replaced by the file form, user rules kept after ours |
| save on a fixture with extra tabs, columns, formulas, formats, comments, links, user CF, a chart, a named range | all present and pointing at the same jobs |
| outside edit before a save | kept; the save applies on top, or `Conflict` with the file untouched |
| outside edit between read and close | redone; after three, `FileProblem` and the outside bytes stay |
| each failure of §7 injected at each step | that code; file bytes unchanged |
| `date1904` workbook | dates correct both ways |
| `adopt` | same name keeps the id when the old handle is absent or its file gone; same name with the old file still there, and another name, get the new id |

### 12.4 Service

| Case | Expected |
| --- | --- |
| ten writes without awaiting | saved in call order, queue never used |
| write failing with a file code | `failed`, stale snapshot with the error, no load, nothing queued |
| write failing with `Conflict` | `failed` and reloaded |
| caller document gone | entry in `sh:failed` |
| switch during a write | `SWITCHED`, neither file damaged |
| check: unchanged, changed, access lost, unreadable twice | load only on a change |
| Sheets to Excel with queued writes | `PendingWrites` until `discardPending`; then sign-out |
| disconnect | config and handles gone, file not touched |
| Excel tracker, any call | the Sheets provider is never built |

### 12.5 UI and content

Component tests: the storage choice (with and without pickers); closed dialog; preview and "Use this file"; each refusal; permission refused then "Try again"; Done notes; popup views for each file state; `beforeSubmit` refused keeps the text; board read-only with "Allow" and with "Set up again"; no write control when not writable; no Google wording and no "sheet" in any view of an Excel tracker; Settings section and Disconnect; content button states. The existing Google Sheets tests stay green with only the added storage-choice click.

### 12.6 Integration, end to end, performance

- **LibreOffice (Docker):** convert each file the backend writes (new, after moves, after edits on the rich fixture) to `.xlsx` and `.csv` headless; the conversion succeeds, our reader reads the result, and jobs, dates and formula targets match. Run by `npm run test:office`, opt-in locally, a CI job.
- **E2E** (`e2e/excel.spec.ts`): the two picker functions replaced with ones returning origin-private-file-system handles; permission answers driven by patching `FileSystemHandle.prototype` in page and worker. Create → add from popup and board → move → edit → check bytes → outside edit appears within 2 s → withdraw access → "Allow" → restart the browser → tracker still there. The fixture aborts any request to Google and fails the test if one is made. A second test opens a refused file, a previewed one and a Google Sheets download.
- **Random changes** (`backend.random.test.ts`): seeded sequences of adds, moves and edits on each fixture; every read accepts the file and no job or user cell is lost.
- **Performance** (`src/backends/excel/backend.perf.test.ts`): 2,000 rows with formulas and formats, `setStatus` plus reload under 500 ms.

## 13. Known gaps

- A status label longer than 120 characters is not coloured in a file.
- Dropdowns list the first 499 labels; Google Sheets, opening such a file, keeps the dropdown but treats it as the user's.
- Category colours set by conditional formatting are not read; only the cell's own fill.
- `INDIRECT` and `OFFSET` arithmetic is not rewritten.
- A protected main tab is written to all the same: protection is a setting of the spreadsheet program.
- `docProps/app.xml` does not list tabs Stillhunt adds.
- Two computers that open different files with the same name, the second never having had the first, share one identity in the Chrome profile; each keeps its own handle.
- A change by another program between the last stamp check and `close` is overwritten.
