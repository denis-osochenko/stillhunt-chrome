# Stillhunt: low-level design (Excel file storage)

Date: 2026-12-22. What to know before changing the code of this feature: files, interfaces, data formats, errors, tests. Extends the [initial LLD](2026-12-16-initial.md), the [board LLD](2026-12-18-board.md), the [job sites LLD](2026-12-19-job-sites.md), the [extension points LLD](2026-12-19-extension-points.md) and the [source layout LLD](2026-12-19-source-layout.md); where they differ, this file wins. Requirements: [PRD](../prds/2026-12-22-excel-storage.md). Architecture: [HLD](../hlds/2026-12-22-excel-storage.md). "HLD §n" cites that HLD.

## 1. Rules that must not be broken

1. **Only `file-store.ts` calls `getFile` or `createWritable`**, and only in the worker. Pages call `getFile` in one place, the file watch, and read `lastModified` and `size` only.
2. **Every write starts from a fresh read** and is committed only after the stamp check. Never write from a cached workbook without comparing the file's bytes with the cached ones.
3. **Any error between `createWritable` and `close` calls `abort`.** `close` is the last step that can fail; nothing that can throw stands between the stamp check and `close`.
4. **Never queue an Excel write.** A backend with `local: true` does not reach `WriteQueue.push` or `runDrain`.
5. **Copy what is not understood; refuse what cannot be copied safely.** A new kind of reference gets a rule in `references.ts` or an entry in `compatibility.ts`, never a silent pass.
6. **`requestPermission` and the two pickers run inside a click**, as the first awaited call. The worker never calls `requestPermission`.
7. **The pickers are read from `window` at the click.** No reference is kept, no other file API is used (`FileSystemObserver`, `isSameEntry`, `move`), and there is no switch for tests (PRD §14.3).
8. **No Google call without a Google choice**: `auth.*` and `pick.*` are used only in `google-steps.ts`, the Google branches of Settings, and the sign-out at the end of a switch.
9. **The file's name never reaches a content script.** `toPageSnapshot` builds the message of a file error from the reason alone.
10. **After a failed save the page does not load again** when the error is a file error (HLD §8).
11. **Formula text is never edited by pattern on the whole string.** It goes through the tokenizer; string literals and quoted tab names are left alone.

## 2. Files

### 2.1 Engine: `src/backends/ooxml/`

Imports `src/errors.ts` and its own files only.

| File | Holds |
| --- | --- |
| `zip.ts` | `readZip(bytes): ZipEntry[]`, `writeZip(entries): Promise<Uint8Array>`, `inflate`, `deflate`, `crc32`. |
| `xml.ts` | `scan(text): string[]` and `parseXml(text)`, a tree that keeps each tag raw; `attr`, `setAttr`, `escapeText`, `unescape`, `localName`. Lossless: what is not changed is written back as it was. |
| `path.ts` | `dirname`, `join` and `relative` of part names. |
| `package.ts` | `OoxmlPackage`: parts by name, `text(name)`, `set(name, text)`, `add`, `remove`, content types, relationships of a part, `toBytes()`. |
| `workbook.ts` | `openWorkbook(bytes): Promise<Workbook>`; tabs in order, defined names, `date1904`, `calcPr`; add a tab. |
| `sheet.ts` | `Sheet`: rows and cells of a tab, `value(row, col)`, `setCell`, `insertRow`, `applyRowMap`, `toXml()`. |
| `sheet-parts.ts` | The elements after `sheetData`: conditional formats, validations, links, filter, merges, extension list. |
| `strings.ts` | Shared strings to text (read only). |
| `styles.ts` | Fill colour of a cell format, number format of a cell format, derived formats, `dxf` entries. |
| `number-format.ts` | `shownText(value, format): string` for typed cells. |
| `formula.ts` | `tokenize(formula)`, `mapReferences(formula, home, fn)`. |
| `row-map.ts` | `RowMap`, `mapRow`, `mapRange`, `splitRanges`. |
| `a1.ts` | Column names, cell and area references as text and back. |
| `references.ts` | Walks every part that may refer to the Tracker tab: `checkReferences(wb, main, last)`, `moveReferences(wb, main, map)`, which moves the comments too. |
| `ref-walk.ts` | What the walk shares: refusals and their order, filters, a formula in a part. |
| `ref-map.ts` | A formula or an `sqref` moved by a row map, or the reason it can't be. |
| `ref-lists.ts` | The lists of a worksheet: conditional formats and validations, links, merges, filters. |
| `ref-parts.ts` | Defined names, charts, pivot sources and output, tables, linked shapes and pictures, form controls. |
| `comments.ts` | Classic comments, their VML shapes, threaded comments. |
| `compatibility.ts` | `unsupported(wb, main, last): string \| null`: the first refusal of §5, references included. |

### 2.2 Backend: `src/backends/excel-file/`

| File | Holds |
| --- | --- |
| `file-store.ts` | `FileStore`: read, save, new file, browser errors to reasons (§6). |
| `document.ts` | `readDocument(wb): TrackerState`, `applyChange(wb, change, state?): Workbook`. |
| `tracker-format.ts` | Plans and writes colour rules, dropdowns, header style, filter, formatting version. |
| `rule-formula.ts` | `excelRuleFormula(spec, column)` and its mirror `matchesExcelRule` (§4.6). |
| `template.ts` | `newWorkbook(statusMode): Promise<Uint8Array>`. |
| `backend.ts` | `ExcelBackend implements TrackerBackend`. |
| `inspect.ts` | `inspectWorkbook(wb): TrackerPreview`. |
| `provider.ts` | `excelFileProvider(files: ExcelFiles): BackendProvider`. |
| `types.ts` | `ExcelFiles`, `TrackerState`, `WorkbookChange`. |
| `side-tabs.ts` | `SIDE_TITLES`, `sideTitle(wb, side, main)`: the name of a side tab (§4.4). |

### 2.3 Files elsewhere

| File | Holds |
| --- | --- |
| `src/backends/ops/tabs.ts` | `MAIN_TITLE`, `STATUSES_TITLE`, `SETTINGS_TITLE`, `SideTab`, `pickMain(titles)`, `findTitle`. `google-sheets/mapping.ts` uses them from here. |
| `src/platform/file-handles.ts` | `fileHandles()`: `get`, `put`, `move`, `keepOnly` over IndexedDB. |
| `src/platform/file-pickers.ts` | `canPickFiles`, `pickNewFile`, `pickExistingFile`, `requestFileAccess`, `probeFile`. |
| `src/service/direct-write.ts` | `writeDirect(core, handle, op)`. |
| `src/ui/onboarding/storage/StorageStep.svelte` | PRD §4.1, with the text for a switch (PRD §6). |
| `src/ui/onboarding/storage/ChooseFileStep.svelte` | PRD §4.2. |
| `src/ui/onboarding/storage/NewFileStep.svelte` | PRD §4.3. |
| `src/ui/onboarding/storage/FileRefusedStep.svelte` | The refusals of PRD §4.4 and the refused access, one component with two bodies. |
| `src/ui/onboarding/storage/StatusModeField.svelte` | The status mode choice of a new tracker. |
| `src/ui/onboarding/storage/excel-steps.ts` | The Excel side of the flow: requests, picker calls, refusal texts, `suggestedName`. |
| `src/ui/shared/file/file-access.svelte.ts` | `createFileAccess(files, id)`: preloaded handle, `allow()`, `asking`. |
| `src/ui/shared/file/file-watch.ts` | `createFileWatch(deps)`: `start`, `stop` (§8). |
| `src/ui/shared/file/file-notice.ts` | `fileNotice(snapshot)`: text and action of PRD §7.1 and §7.2. |
| `src/ui/shared/file/file-words.ts` | `isFile(snapshot)`, `words(snapshot)`: "sheet" or "file" texts of PRD §8.2. |
| `src/ui/kit/FileNotes.svelte` | The three notes of PRD §4.5, used by the Done step and Settings. |

Folder caps (12 under `src/ui`, 20 elsewhere) hold: `onboarding/storage` 6, `shared/file` 4, `ui/kit` 11, `src/service` 17, `src/platform` 10, `backends/ops` 5. `backends/ooxml` is at its cap of 20.

### 2.4 Shared files the feature runs through

| File | What it holds for this feature |
| --- | --- |
| `src/backends/types.ts` | §3.1. |
| `src/errors.ts` | §6.1. |
| `src/config.ts`, `wxt.config.ts` | `MAX_FILE_NAME_LENGTH`; `import.meta.env?.` so that the e2e helpers can import the backend under Node; the manifest description. |
| `src/platform/rpc.ts`, `auth.ts` | An error keeps its `file` across the RPC; `hasAccount()`. |
| `src/service/types.ts`, `backend-factory.ts` | `BackendHandle.local`; `adopt` and `release` forwarded to the provider. |
| `src/service/tracker-service.ts` | `write` takes the direct path for a local backend; `load` never returns a cached copy for one; `inspect` takes the type; `configChanged()`. |
| `src/service/connection.ts` | `create` passes `fileId`; `open` adopts the picked id; both and `disconnect` release handles. |
| `src/service/stale-snapshot.ts`, `contract/snapshot.ts` | `fileStamp`, kept with the last good copy. |
| `src/service/contract/page-snapshot.ts` | The message of a file error without the name. |
| `src/service/contract/tracker-rpc.ts`, `outcomes.ts`, `page-services.ts`, `validate.ts`, `worker.ts` | HLD §11; the watch on `sh:backend`. |
| `src/service/backend-config.ts` | `watchBackendConfig(cb)`. |
| `src/service/site-access.ts` | `onSnapshot` skips a snapshot with a file error: an old copy says nothing about the site row. |
| `src/entrypoints/background.ts` | Both providers; `openBoard`. |
| `src/entrypoints/options/App.svelte`, `src/entrypoints/popup/App.svelte` | Build the `files` service. |
| `src/content/page.ts`, `start-site.ts` | The withdrawn-access state and `openBoard`. |
| `src/ui/shared/services.ts`, `can-write.ts`, `error-text.ts`, `sheet-url.ts` | `files: FileServices`, `auth.hasAccount`; `canWrite` false on a file error; copy for the file codes; `sheetUrl` stays null for a file. |
| `src/ui/onboarding/` | `types.ts`, `initial-state.ts`, `headings.ts`, `progress.ts`, `controller.svelte.ts`, `Onboarding.svelte`, and in `steps/`: `SignInStep`, `ChooseStep`, `ConfirmOpenStep`, `DoneStep`. |
| `src/ui/app/App.svelte`, `router.ts` | `FileNotHere` shows set-up; starts the file watch; **Set up again** from any view. |
| `src/ui/settings/` | `Settings.svelte`, `StorageSection`, `AccountSection`, and the descriptions of the five sections in PRD §8.2. |
| `src/ui/board/` | `state/notice.ts`, `state/controller.svelte.ts`, `state/edits.ts`, `NoticeLine.svelte`, `Board.svelte`, `AddDialog.svelte`, `toolbar/BoardActions.svelte`, `columns/Card.svelte`, `columns/CardMenu.svelte`, `panel/CardPanel.svelte`, `panel/PanelBand.svelte`, `panel/PanelField.svelte`, `panel/panel-text.ts`, `panel/cell-rules.ts`. |
| `src/ui/popup/` | `services.ts`, `controller.svelte.ts`, `Popup.svelte`, `AddedView.svelte`. |
| `src/ui/job-form/` | The duplicate hint is a prop of `JobForm`: the popup and the dialog have different texts for a file. The controller takes an `access` request and keeps the draft until the job is saved. |

## 3. Interfaces

### 3.1 Backends

```ts
// src/backends/types.ts
export const BACKEND_TYPES = ["excel-file", "google-sheets"] as const;

export interface LoadResult {
  // ...as before
  /** `<lastModified>:<size>` of the file the rows came from; absent for a backend without a file. */
  fileStamp?: string;
}

export interface BackendProvider {
  readonly type: BackendType;
  /** The storage is on this computer: writes are direct, loads are never served from a cache. */
  readonly local?: true;
  build(config: BackendConfig, opts?: { readOnly?: boolean }): TrackerBackend;
  create(opts: { title: string; statusMode: StatusMode; fileId?: string }): Promise<BackendConfig>;
  inspect(id: string): Promise<TrackerPreview>;
  canEdit?(id: string): Promise<boolean>;
  moveToFolder?(id: string, folderId: string): Promise<void>;
  /** The config to store for a picked file. `keepId`: the current tracker's file is not usable here. */
  adopt?(picked: BackendConfig, current: BackendConfig | null, keepId: boolean): Promise<BackendConfig>;
  /** Forgets everything local but this tracker. */
  release?(keep: BackendConfig | null): Promise<void>;
}
```

There is no default backend type: `tracker.inspect` carries the type, and nothing else needs one. The recommended choice is a matter of the storage step.

```ts
// src/backends/excel-file/types.ts
export interface ExcelFiles {
  get(id: string): Promise<FileSystemFileHandle | null>;
  move(from: string, to: string): Promise<void>;
  keepOnly(id: string | null): Promise<void>;
}
export interface TrackerState { doc: TrackerDocument; main: string; tabs: Partial<Record<SideTab, string>>; last: number }
export interface WorkbookChange {
  edits: CellEdit[];                        // main tab, rows as before the change
  insert?: { cells: Cell[]; dates: number[] };
  order?: number[] | null;                  // from sortDocument, after the insert
  tables?: Partial<TrackerTables>;          // side tabs and header, written by difference
  format?: FormatPlan;                      // from tracker-format.ts: what §4.5 finds out of place
}
```

`adopt` returns `{ ...picked, id: current.id }` and moves the handle to that id when `keepId` is true, `current` is an Excel file, and both names are equal; otherwise it returns `picked`. The service passes `keepId` when the stored snapshot's error is `FileNotHere` or `FileProblem`. A healthy tracker is never replaced by a namesake under its own id.

### 3.2 Engine

```ts
// src/backends/ooxml/row-map.ts — rows are 1-based sheet rows, row 1 is the header
export interface RowMap {
  /** The last job row before the change; 1 when there are no jobs. */
  last: number;
  /** order[i] is the old row that lands on row i + 2; null is the new row. */
  order: readonly (number | null)[];
}
export type RangeResult = { rows: [number, number] } | "split";
export function mapRow(map: RowMap, row: number): number;
export function mapRange(map: RowMap, first: number, last: number): RangeResult;

// src/backends/ooxml/formula.ts
export interface Reference { sheet: string; sheetTo?: string; prefix: string; from: CellRef; to?: CellRef; open?: true; text: string } // open: a `:` joins it to something it does not hold
/** `home` is the tab a reference without a tab name belongs to. `fn` returns the new text, or null to keep it. */
export function mapReferences(formula: string, home: string, fn: (r: Reference) => string | null): string;

// src/backends/ooxml/workbook.ts — a Workbook is a value: a change returns a new one that shares the untouched parts
export interface Workbook { readonly tabs: readonly Tab[]; sheet(name: string): Sheet; toBytes(): Promise<Uint8Array> }
```

### 3.3 File store

```ts
// src/backends/excel-file/file-store.ts
export class FileStore {
  constructor(handle: () => Promise<FileSystemFileHandle | null>, name: string, deps?: { sleep?(ms: number): Promise<void> });
  /** `mode` is the access asked for: "read" for a preview, else "readwrite". */
  read(mode?: "read" | "readwrite"): Promise<{ workbook: Workbook; stamp: string }>;
  /** Runs `plan` on a fresh read; saves what it returns. `workbook: null` writes nothing. Repeats when the file changed meanwhile. */
  update<T>(plan: (wb: Workbook) => { workbook: Workbook | null; result: T }): Promise<T>;
  writeNew(bytes: Uint8Array): Promise<void>;
  /** Runs `fn` on a workbook of this file, naming the file in its format errors. */
  describe<T>(fn: () => T): T;
}
```

`plan` is pure and may run up to three times. The store keeps the bytes and the parsed workbook of its last read or save. `read` always fetches the bytes and returns the kept workbook when they are equal.

### 3.4 Pages

```ts
// src/platform/file-pickers.ts, as `files` in Services and PopupServices
export interface FileServices {
  canPick(): boolean;                                                   // both picker functions exist
  pickNew(suggestedName: string): Promise<{ id: string; name: string } | null>;   // null: closed
  pickExisting(): Promise<{ id: string; name: string } | null>;
  /** First call of a click. True when Chrome grants reading and writing. False on a refusal or a missing click. */
  request(id: string): Promise<boolean>;
  /** Loads the handle so that `request` needs no wait. */
  preload(id: string): Promise<void>;
  probe(id: string): Promise<"denied" | "gone" | "none" | `ok:${string}`>;
}
```

- `pickNew` calls `showSaveFilePicker({ suggestedName, types: [XLSX], excludeAcceptAllOption: true })`; `pickExisting` calls `showOpenFilePicker({ types: [XLSX], excludeAcceptAllOption: true, multiple: false })`. `XLSX` is `{ description: "Excel file", accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } }`.
- An `AbortError` from a picker is the closed dialog and gives null. The handle is stored under `crypto.randomUUID()` before the function returns.
- `suggestedName(text)`: trim, drop a typed `.xlsx`, replace `\ / : * ? " < > |` and control characters with `-`, drop dots and spaces at the end, append `.xlsx`. An empty result disables the button, like an empty name today.
- `src/config.ts` gets `MAX_FILE_NAME_LENGTH = 255` for the validator of `tracker.open`; the form keeps `MAX_NAME_LENGTH`.

### 3.5 Service

```ts
// src/service/direct-write.ts
export async function writeDirect(core: DirectCore, handle: BackendHandle, op: WriteOp): Promise<WriteOutcome>;
```

For a local backend, `create`, `open` and `reconnect` do not format quietly: the load does it. `writeDirect` runs on the serial chain: `runOp`, then `loadNow`, then `done`. On an error: a file error stores the stale snapshot with it (`core.publishError`), any other error runs `loadNow` so the pages see what the file holds; both return `failed`. When the save succeeded and the load after it fails, the outcome is `done` and the snapshot carries the error: the change is in the file.

`configChanged()` compares `configKey` of the stored config with the stored snapshot's `backend` and `source.id` on the serial chain, and loads when they differ. The worker calls it from `watchBackendConfig`. A change made by this browser is already in the snapshot and causes no second load.

## 4. Data formats

### 4.1 Zip

- Read from the central directory. Accepted: methods 0 (stored) and 8 (deflate), data descriptors, zip64 sizes. Refused as `not-readable`: no end record, an encrypted entry, another method, two entries with one name, a wrong CRC in a part that is read, more than 200 MB unpacked in total by the directory's sizes.
- Written: unchanged entries keep their compressed bytes, method, CRC, time and attributes under a fresh local header without a data descriptor; changed parts are deflated with `CompressionStream("deflate-raw")`. `[Content_Types].xml` stays first.
- A file that starts with `D0 CF 11 E0 A1 B1 1A E1` is an OLE container: with a stream named `EncryptedPackage` it has a password (`password`), else `not-readable`. The name is searched as UTF-16LE in the directory sectors.

### 4.2 XML parts

- Decoded by byte order mark or declaration (UTF-8 or UTF-16), written as UTF-8 with a matching declaration. A `DOCTYPE` is `not-readable`; only the five named entities and character references are resolved.
- Elements are matched by local name, so a prefixed (`x:row`) or a Strict workbook reads the same; new elements take the prefix of their parent. Relationship types are matched by their last path segment for the same reason.
- `<row>` and `<c>` may omit `r`; the position is then the one after the previous sibling.
- Characters that XML cannot hold are written as `_xHHHH_`, and a literal text of that form as `_x005F_xHHHH_`; both are undone on reading.

### 4.3 Cells

| In the file | As a `Cell` |
| --- | --- |
| No `t`, or `t="n"` | Number. With `date1904` and a date format, plus 1462. |
| `t="s"` | The shared string's text; runs of rich text joined, phonetic text left out. |
| `t="inlineStr"`, `t="str"` | Text. |
| `t="b"` | Boolean. |
| `t="d"` | The date's serial number. |
| `t="e"` | The error's text, such as `#N/A`. |
| `<f>` present | The saved `<v>` by the rules above, blank without one; the cell is in `doc.formulas`. |

- A number or boolean in a user column goes into `doc.typed` with `shownText`: General, fixed decimals, thousands, percent, a literal prefix or suffix, and date and time patterns, with `,` and `.` as separators. A format outside this list shows the raw value. The text is only for reading and for the conflict check; it is never written.
- Text is written as `<c r="C5" s="7" t="inlineStr"><is><t xml:space="preserve">…</t></is></c>`. An emptied cell keeps its element and style.
- A date is written as a number. The cell keeps its format if that is a date format; else it gets a copy of its format with `yyyy-mm-dd` (one copy per source format, reused).
- A new row takes, column by column, the style of the first job row, else the column's style. It does not take the row's height or hidden state.
- When **Link** changes and the cell has a hyperlink whose target was the old text, the hyperlink gets a relationship to the new address, or is removed for an empty Link. A hyperlink to anything else stays.
- The Color cell of the Categories tab counts by its fill (`rgb`, theme colour with tint, or indexed, with the workbook's own palette). White or no fill is no colour. The cell's text is not read.

### 4.4 Tabs

The main tab is the worksheet named `Tracker` (any case), else the first worksheet; chart sheets are skipped. `Statuses`, `Categories` and `Settings` are found by name, as in Google Sheets. A missing tab is added after the last one, with its part, relationship, content type and `<sheet>` entry. When the main tab or a chart sheet holds one of the three names, that side tab is `<name> (2)`, both when looked for and when added: no two sheets share a name. The last job row is the last row of the main tab with a cell that is not blank, the rule of `sortOrder`.

### 4.5 Our formatting

| What | As |
| --- | --- |
| Colour rules | One `<conditionalFormatting sqref="A1:<last header column>1048576">` per rule of `ruleSpecs`, before the user's, with `<cfRule type="expression" dxfId priority>`. Ours have priorities 1 to n; the user's are raised by the same amount where they would collide, so their order stays. |
| Rule colour | A `dxf` with a solid fill, the colour in `fgColor` and `bgColor`. An equal entry is reused; entries are never removed, because others point at them by number. |
| Status dropdown (single mode) | `<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="D2:D1048576"><formula1>Statuses!$A$2:$A$1000</formula1>` on the Status column. |
| Category dropdown | The same on column B of Statuses, from `Categories!$A$2:$A$1000`. |
| Header | Bold, fill `#F1F3F4`, bottom border, row 1 frozen. Written for a new tab only. |
| Filter | `<autoFilter ref="A1:<last header column><last job row>">` and the hidden name `_xlnm._FilterDatabase`. Written for a new file. How it follows the jobs: §5. |
| Recalculation | `<calcPr fullCalcOnLoad="1">` when the workbook has a formula. `calcChain.xml` is removed with its relationship and content type. |

A dropdown is ours when it is a list from column A of the matching tab, whatever its row numbers, without an error message, in the plain or the `x14` form. Its source quotes a tab name that needs it. Ours that does not start at row 2 is put right. As in Google Sheets, the Status dropdown is added in single mode when the first job cell has no validation, taken away when the mode turns to history, and a user's own validation is never touched.

Rules of ours are "in place" when formula, colour, width and order equal the plan and they come before the user's. A Google Sheets export has them with a shorter range and the Sheets formula: the first read rewrites them once, and the file is then clean.

### 4.6 The colour rule formula

`T` is the normalised status text of `tracker/formulas.ts` (lower case, separators as single commas, a comma at both ends). The last label is taken once instead of comparing the end of `T` with every label:

```text
L    = TRIM(RIGHT(SUBSTITUTE(RIGHT(T,210),",",REPT(" ",210)),420))
rule = AND(N("stillhunt:v1")=0,ROW()>1,ISNUMBER(FIND(","&L&",",<labels>)))
In progress = AND(N("stillhunt:v1")=0,ROW()>1,L<>"",ISERROR(FIND(","&L&",",<known labels of other categories>)))
```

- `<labels>` is `",offer,accepted,"`: the labels as `wrapped()` in `formulas.ts` writes them, joined. Excel allows 255 characters in one literal, so the list is cut at label borders into literals of at most 250 characters joined with `&`.
- A label over 200 characters cannot match and is left out. A formula over 8,192 characters drops labels from the end of the list and logs a warning.
- `matchesExcelRule` mirrors the formula and must agree with `matchesSpec` for labels within these limits.

### 4.7 Stored shapes

| Where | Value |
| --- | --- |
| `sh:backend` | `{ "type": "excel-file", "sheetId": "<uuid>", "sheetName": "Job tracker 2026-12.xlsx" }` |
| `sh:snapshot` | `backend: "excel-file"`, `source: { id, name }`, `fileStamp: "1798155236946:18342"`; no `mainTabId`, `pendingWrites: 0`, `readOnly: false`. |
| IndexedDB `sh:files`, version 1, store `handles` | Key: the id. Value: the `FileSystemFileHandle`. |

## 5. References and refusals

`mapRange(map, a, b)` for rows `a` to `b` of the Tracker tab, with jobs in rows 2 to `last` and `n` = 1 when a row is inserted, else 0. The first line that fits wins:

| Case | Result |
| --- | --- |
| `b` = 1 | Unchanged. |
| `a` = `b`, a job row | The job's new row, also when it is the only job. |
| `a` ≤ 2 and `b` ≥ `last` | `a` to `b + n`, at most row 1048576. Covers all jobs, also when there are none. |
| `a` > `last` | `a + n` to `b + n`. |
| Else | `"split"`: only some of the jobs. |

A single reference (no colon) is one row: the job's new row, or `+ n` below the jobs. Whole columns (`A:C`) are unchanged. Whole rows (`5:5`) follow the table. A word is a cell only up to column XFD and row 1048576: past either (`YTD2024`) it is a name, and stays as written. `mapRange` is also the check: a file is compatible when no reference outside the first group below gives `"split"`.

| Where | On `"split"` |
| --- | --- |
| `conditionalFormatting`, `dataValidation`, `ignoredError`, `protectedRange`, their `x14` forms, sparkline cells (`sqref`) | The list of the jobs' new rows, joined into ranges. The first range holds the top row, so relative references in the formulas keep their anchor; those formulas move by the anchor's shift. |
| `hyperlink` | One element per range, with the same target. |
| Cell formulas in every tab, conditional format and validation formulas, sparkline data | Refused. |
| Defined names | Refused, except print areas, which describe a page and stay. References in a name without `$` before the row are relative to the cell that uses it and stay. |
| Charts (`f` and `sqref` in chart parts), pivot sources, tables | Refused. |
| Linked shapes and pictures of a tab's drawing (`textlink` of `sp`, `cellRange` of `cameraTool`) | Refused. |
| Form controls: `fmlaLink`, `fmlaRange`, `fmlaTxbx`, `fmlaGroup` in `ctrlProp` parts, the `x:Fmla…` elements of VML shapes (patched as text), `linkedCell` and `listFillRange` of a sheet's `controlPr` | Refused. |
| `autoFilter` of the Tracker tab, `_xlnm._FilterDatabase`, saved filter views (`….wvu.FilterData`) | Never refused: Excel does not extend a filter when a row is added below it. One that starts in row 1 ends at the last job row after an insert or a sort; any other stays. A `sortState` inside is dropped, since the order is ours. |

Two kinds of range are not read by the table:

- **One end fixed with `$`, the other not** (`$A$2:$A2`) counts places, not jobs. In a cell formula, one that starts and ends on the same job row is refused. In a rule or a name, an end at row 1 or 2 at the top stays, an end at or below the last job at the bottom and one below the jobs at the top move down with an insert, and a fixed place among the jobs is refused. The other end goes with the rule's cell when the rule is on the job rows of the Tracker tab, stays in a name, and otherwise is a place like the fixed one.
- **One end that is not a plain cell** (`A2:INDEX(…)`, `Tracker!A2:Tracker!A4`): where the range ends is unknown, so it is refused when the cell it does name is a job row, the first one included. Relative rows of a rule or a name are read as above.

A shared formula is written out as a plain formula in each of its cells when the Tracker tab is written. A one-cell array formula moves like a plain one. Pictures and charts that lie on the Tracker tab keep their place on the page. References to another workbook (`[1]Tracker!A1`) are not ours.

The output of a pivot table drawn on the Tracker tab (`location`, and above it the page fields with an empty row) is not job data, so no job may share its rows. One that reaches below row 1 and starts at or above the last job row is refused. One below the jobs moves down with an insert.

Refusals, and their words after "contains":

| Found | Words |
| --- | --- |
| A formula, on tab T, cell C | "a formula that uses only some of the job rows (T!C)" |
| A defined name N | "the named range “N”, which covers only some of the job rows" |
| A chart, pivot source, table | "a chart that uses only some of the job rows"; the same with "a pivot table", "a table" |
| A linked shape or picture, a form control | "a linked shape or picture that uses only some of the job rows"; the same with "a form control" |
| A pivot table drawn level with the jobs | "a pivot table beside the job rows" |
| `mergeCell` over more than one row with a job row | "merged cells across several job rows" |
| `f t="array"` over more than one row with a job row | "an array formula across several job rows" |
| `f t="dataTable"` on the Tracker tab | "a what-if data table" |
| A table on the Tracker tab with `totalsRowCount` | "a table with a total row" |
| `scenarios` on the Tracker tab | "saved scenarios" |
| `controls` or `oleObjects` on the Tracker tab | "form controls or embedded objects" |
| `vbaProject.bin` | "macros" |
| `_xmlsignatures/` | "a digital signature" |
| `xl/revisions/` | "change tracking" |
| A reference over several tabs (`Jan:Dec!A1`) that includes the Tracker tab | "a formula across several tabs (T!C)" |
| An element or extension of the Tracker tab, or a part that names the tab, outside the known lists | "content Stillhunt doesn't know (<part or element>)" |

The known lists are the children of `worksheet` in the file format's schema and the extensions by element name: `conditionalFormattings`, `dataValidations`, `sparklineGroups`, `slicerList`, `ignoredErrors`, `protectedRanges`. The first refusal in this order is reported.

## 6. Errors

### 6.1 Codes

```ts
// src/errors.ts
"FileAccess"   // Chrome withdrew access to the file
"FileNotHere"  // this browser has no handle for the tracker
"FileProblem"  // any other failure, with `file`

export const FILE_REASONS = ["missing", "busy", "not-writable", "not-readable", "password", "unsupported", "not-a-tracker"] as const;
export interface FileFault { reason: FileReason; what?: string }
// TrackerError and TrackerErrorInfo get `file?: FileFault`; toErrorInfo copies it
export const isFileError: (code: string | undefined) => boolean; // the three codes
export function fileReasonText(f: FileFault): string;
/** A FileProblem: with the name the full sentence, without it the reason alone. */
export function fileProblem(fault: FileFault, name?: string): TrackerError;
export const unknownContent: (what: string) => string; // the words for "content Stillhunt doesn't know"
```

None of the three is in `RETRYABLE`. The message is complete and has no full stop: `Can't use “Job tracker.xlsx”: another program is using it`. Pages add what follows.

| Reason | `fileReasonText` |
| --- | --- |
| `missing` | "it was moved, renamed or deleted" |
| `busy` | "another program is using it" |
| `not-writable` | "it can't be changed" |
| `not-readable`, `password` | "it isn't a readable Excel file" |
| `unsupported` | "it contains <what>, which Stillhunt can't keep safely" |
| `not-a-tracker` | "it has no Company and Title columns" |

### 6.2 From the browser

| Step | Error | Result |
| --- | --- | --- |
| Loading the handle | None stored | `FileNotHere` |
| `queryPermission({ mode })`, `readwrite` except for a preview | Not `granted` | `FileAccess` |
| `getFile`, reading the bytes | `NotFoundError` | `missing` |
| | `NotReadableError` | Read again after 100 ms, twice; then `busy`. A `File` taken before another program's save fails this way once (seen in Chromium 161). |
| | `NotAllowedError` | Ask `queryPermission` again: `FileAccess`, or `busy` when access is there |
| | Any other | `busy` |
| Parsing | `password`, `not-readable`, `unsupported` | As named |
| `createWritable`, `write`, `close` | `NotFoundError` | `missing` |
| | `NoModificationAllowedError` | `busy` |
| | `NotAllowedError` | As above: `FileAccess`, or `not-writable` |
| | Any other (`QuotaExceededError`, `AbortError`, `InvalidStateError`, …) | `not-writable` |
| Stamp check | Changed three times in a row | `busy` |

`load()` turns `SchemaInvalid` into `not-a-tracker`. The other codes (`Conflict`, `Duplicate`, `RowNotFound`, `AmbiguousRow`, `FormulaCell`, `TypedCell`, `SchemaInvalid` from an operation) pass through as in the other backends.

A tidy write that fails is a file problem, unlike in Google Sheets, where formatting is optional: the next save would fail too (PRD §7.2).

### 6.3 On screen

| Code | Board, Settings | Popup view | Job sites |
| --- | --- | --- | --- |
| `FileAccess` | "Allow access to “<name>” to see the latest copy and make changes." **Allow** | `form` | `loaded`: label "Tracker", "Showing the copy from 14:05. Open Stillhunt to update it."; a click opens the board |
| `FileProblem` | Message + ". Showing the copy from 14:02." **Set up again**; without a copy the second sentence is left out | `problem`: message, **Set up again** | `error`: "Tracker error: <reason>. Click to try again." |
| `FileNotHere` | Set-up at Create or open | `setup`: "Your tracker is the Excel file “<name>”. Open it on this computer." **Set up tracker** | `setup`, as without a tracker |

The notice of `FileAccess` has the role `status`; the notice of `FileProblem`, the refusals in set-up and a failed add have the role `alert`, except in the popup's form, whose one live region (`status`) announces the outcome as before.

Refusal texts in set-up are those of PRD §4.4 for `password`, `not-readable` and `unsupported`; other reasons show the message and **Pick another**. A picked file whose name does not end in `.xlsx` is `not-readable` without being read. When saving a new file fails, the step says so with **Try again**, which goes back to the form; the empty file stays where the user put it.

## 7. Flows

### 7.1 Backend operations

`load()`: read; check compatibility; build the document; parse it; plan the tidy pass (`sortDocument`, blank or missing tabs with `withSeedTabs` and `seededSettings`, formatting); with an empty plan return, else save through `update` and return the new state. Rows get `withFormulas` and `withTyped` as in the other backends. With `tidyOnLoad: false` (tests) it only sorts.

Each write is one `store.update`: check compatibility, build the document, call the operation in `ops/`, turn `edits`, the inserted row and `sortDocument`'s order into one `WorkbookChange`, and apply it. An operation that changes nothing returns `workbook: null`.

- `insertRow` puts the new row straight at its sorted place: the operation inserts at row 2, `sortDocument` gives the final order, and the two become one `RowMap` whose `order` holds one null.
- `updateCells` re-sorts only when Updated on changes (`resortsRows`). A row renamed by Company or Title keeps its place.
- `ensureSchema` adds missing columns after the widest row and missing tabs. `ensureFormatting` writes the formatting plan. Both write nothing when nothing is missing.

`create({ fileId, statusMode })`: load the handle, write `newWorkbook(statusMode)`, return `{ type, id: fileId, name: handle.name }`. Without `fileId`: `BadRequest`.

`inspect(id)` needs read access only, which the picker gave: read, check compatibility, preview. `canEdit` is always true. It writes nothing.

### 7.2 Set-up

New steps: `storage`, `chooseFile`, `newFile`, `fileRefused`, `accessRefused`. `confirmOpen`, `working`, `discard`, `sites`, `done` and `error` are shared; `ui.storage: "excel-file" | "google-sheets" | null` tells which branch is active and what **Back** and `backTo` lead to.

- First step: `chooseFile` when the snapshot's error is `FileNotHere`, else `storage`. `checking` starts false; `google.checkSession` runs when the Google card is pressed and leads to `newOrExisting` or `signIn`.
- `progressStep`: `storage` and `signIn` are 1; the other new steps are 2.
- `chooseFile` keeps the names of today's choices, "Create a new tracker" and "Open an existing tracker".
- The two storage cards are `<button>`s whose text starts with "Excel file" and "Google Sheets", so their accessible names do too; the tag comes after the name. The name field is labelled "File name"; `.xlsx` stands beside it and is not part of the value.
- **Pick another** opens the file dialog again in the same click; closing it leads to `chooseFile`. **Back** in `newFile` leads to `chooseFile`; in `chooseFile`, `signIn` and `newOrExisting` it leads to `storage`.
- When a tracker is connected, `storage` shows the switch texts of PRD §6 and `chooseFile` the warning of PRD §7.3.
- `accessRefused` heading: "Allow changes to “<name>”"; `fileRefused` heading: "Can't use this file"; `newFile`: "New tracker"; `storage`: "Where should your tracker live?".
- After `tracker.create` or `tracker.open` for a file: if the previous snapshot's backend was `google-sheets` or `sh:account` is stored, call `auth.signOut()`, ignoring its errors. `auth.changed` is not sent; it would reload the new tracker for nothing.
- Queued Google writes block a switch as before (`PendingWrites`, the discard step).

### 7.3 Popup

`init` shows the stored copy, preloads the handle, then calls `tracker.load` for a file tracker. `submit` for a file: `request(id)` first; false gives "Stillhunt needs access to “<name>” to add this job. Try again and allow it." and keeps the draft; true sends the job. The draft is dropped only on `done`, so a popup that closes during Chrome's question or during the save keeps it. A save that finished after the popup closed is caught by the duplicate check when the draft is sent again.

After an add: no **Open sheet**; **Add another** is the filled button at the right (PRD §8.1, 5).

### 7.4 Places that name or open the tracker

| PRD §8.1 | Component | For a file |
| --- | --- | --- |
| 1 | `Board.svelte` header | Name as text, cut with an ellipsis, full name in `title` |
| 2 | `Settings.svelte` | No **Open sheet** (`sheetUrl` is null) |
| 3 | `StorageSection.svelte` | "<name> · Excel file", "On your computer, in the folder where you saved it.", the backup line, `FileNotes` |
| 4 | `DoneStep.svelte` | "Tracker: <name>", `FileNotes`, **Open board** |
| 5 | `AddedView.svelte` | **Add another** only, filled |
| 6, 7 | `JobForm.svelte` in the popup and in `AddDialog.svelte` | The hints of PRD §8.1, no **Open sheet** |
| 8 | `Popup.svelte` | View `problem` in place of `readonly` |
| 9 | `CardMenu.svelte` | No **Open row in sheet** (`rowUrl` is null) |
| 10 | `PanelBand.svelte` | No link; ✕ stays at the far right |

Wherever a file name is shown, also in the popup header and the notices, one too long for its place is cut with an ellipsis and has the full name in `title`.

`AccountSection.svelte` for a file is titled "Disconnect" and has one button, **Disconnect**, with "Stillhunt forgets this file. The file itself is not changed." It calls `tracker.disconnect` and never `auth.signOut`.

All components that hide writing controls ask `canWrite(snapshot)` instead of `snapshot.readOnly`; `readOnly` alone means a view-only Google Sheet.

## 8. Details

- **File watch.** `probe` runs every 1,000 ms and at once when the page becomes visible, which also asks for a load. The baseline is the clean snapshot's `fileStamp`; after a snapshot with an error it is the first probe taken after it. A probe that differs from the baseline asks for one load and becomes the baseline. So a file problem is not asked about again until something about the file changes, and a failed save keeps its message. The watch does nothing for Google Sheets.
- **Own saves** change the stamp too. A probe that sees the new time before the snapshot arrives costs one extra load, which finds equal bytes.
- **Page data for job sites.** `toPageSnapshot` keeps the rows of the last good copy with the error, as for Google Sheets. For `FileProblem` the message is `fileReasonText`; for the other two codes it is a fixed text.
- **`page.load` without force** reads the file when there is access. The 5 s limit on forced loads from a content script stays.
- **`canWrite` and job sites in Settings.** Without access the section is read-only; a grant given or removed in Chrome's own settings still works.
- **Handle store.** Every call opens the database, runs one transaction and closes it. `keepOnly(id)` deletes all other keys. A set-up left in the middle leaves a handle behind until the next open, create or disconnect.
- **IndexedDB in unit tests.** Node has none: `file-handles.ts` takes the factory as a parameter, and its real behaviour is covered by e2e.
- **The writable is opened without a mode.** `mode: "exclusive"` would guard against a second writer in the browser, but there is none (rule 1), and it fails while any other writable is open.

## 9. Tests

Helpers: `test/helpers/workbook.ts` (builds an `.xlsx` from XML parts and reads one back, with the dev dependency `fflate`, so the engine is not checked by itself), `test/helpers/rich-workbook.ts` (a workbook with comments, a chart, links and extra tabs), `test/helpers/excel-backend.ts`, `test/fakes/excel/file-handle.ts` (a handle with settable permission, an error at any step, a hook before `close`, a log of calls), `test/fakes/excel/files.ts` (`ExcelFiles` and `FileServices` in memory), `test/fixtures/excel/<name>/` (parts as text, one folder per workbook; small variants are built inside their tests). `packageProblems(bytes)` in the workbook helper lists missing parts, content types and relationship targets, rows or cells out of order, elements out of schema order, and duplicate ids; every test that writes a file expects none.

### 9.1 Unit and contract

| Subject | Cases |
| --- | --- |
| `zip` | Round trip; untouched entry has equal compressed bytes; stored, deflated, data descriptor, zip64; each refusal of §4.1; cut-off file; random bytes. |
| `xml` | Join of tokens equals input for every fixture; prefixes, comments, CDATA, self-closing, entities, `_xHHHH_` both ways, UTF-16, DOCTYPE refused. |
| `sheet` | Every row of §4.3; missing `r`; edit, clear, insert, reorder; styles and row attributes move; new column; untouched rows copied. |
| `styles`, `number-format` | rgb, theme and tint, indexed, own palette, white; derived date format reused; `dxf` reused; the listed formats and the raw fallback. |
| `formula` | Strings with references inside, quoted tab names, `$` in each place, functions that look like cells (`LOG10(`), structured references, whole rows and columns, other workbook, several tabs, errors. |
| `row-map` | Every line of the table in §5, with and without an insert; no jobs, one job, insert first and last. |
| `references` | For each place in §5: follows, stays, grows, splits or refuses, on a sort and on an insert. Property test: random orders on a sheet where each row's formula names its job; after the move each still reads the same job. |
| `comments` | Text and author stay with the job; VML row and anchor; threaded comment. |
| `compatibility` | One small workbook per refusal with its words; a workbook with none of them. |
| `rule-formula` | Agrees with `matchesSpec` on generated cells for 16, 36 and 216 labels; length under 8,192; literal length; quotes. |
| `template` | Both modes: no package problems, contents per initial §5, `load()` on it writes nothing. |
| `backend` | `runBackendContract("excel-file", …)`; tidy: unsorted, missing tab, changed Categories fill, removed rule, drifted dropdown, each once and then clean; user rules, order and comments kept; Google Sheets export fixture opens with labels, colours and settings. |
| `file-store` | Each line of §6.2; change before `close` leads to a second try with the other program's data kept; three changes give `busy`; failure at `write` and at `close` leaves the bytes; equal bytes reuse the workbook. |
| `provider` | `create` without id; `adopt` in each combination; `release`; names from the handle. |
| Service | Direct write never touches the queue; five writes at once are saved in order; load never from cache; error states and recovery; `configChanged`; handles released; Google path unchanged. |
| `page-snapshot`, `page.ts` | No file name in any page error; the three states; the click opens the board. |
| Onboarding | Every arrow of HLD §10; both picker functions missing; no `auth` call on the Excel path; sign-out after a switch only; `suggestedName`. |
| Notices, words, popup, Settings | Each row of §6.3 and §7.4 for both types; advice after 0.3 s; refused access keeps the draft; the board does not load after a file error. |

### 9.2 Acceptance

`e2e/excel.spec.ts` and `e2e/excel-problems.spec.ts`, with `e2e/pages/excel-file.ts`: it replaces the two picker functions, holds the test file in the origin private file system, reads and changes it from the test, and replaces `queryPermission` and `requestPermission` on `FileSystemHandle.prototype` in the pages and in the worker to withdraw access. The fixture in `e2e/pages/excel-test.ts` fails a test that made a Google request or asked for a token.

| PRD | Checked by |
| --- | --- |
| M1, M2 | e2e: create in both modes without a sign-in; read the file: tabs, seed, style, filter, dropdowns, rules. Every part parses with the browser's XML parser. |
| M3 | e2e: the picker rejects with `AbortError` in both places. |
| M4 | e2e: open a tracker and a Google Sheets export; preview a plain file, bytes equal until **Use this file**. |
| M5 | e2e: password and damaged file, message and equal bytes. |
| M6 | e2e: add from popup and board, move, edit; read the file's row, dates and history. |
| M7 | e2e: unsorted file is sorted; clean file keeps its bytes. Unit: each tidy case. |
| M8 | Unit: `references`, `comments`, `compatibility`. e2e: one workbook with extra tab, column, formula, comment, link, own colour rule and chart, moved through the board. |
| M9 | e2e: change the file from the test, seen within 2 s; conflicting move refused with the text of PRD §8.2. Unit: change before `close`. |
| M10 | e2e: five status changes from the card menu without waiting; service test for the order. |
| M11 | e2e: withdraw access; board notice and **Allow**; popup add allowed and refused. |
| M12 | e2e: remove, damage and restore the file; a failing save. Unit: every reason. |
| M13 | e2e: close the browser and start it again with the same profile. |
| M14 | e2e: record every request of pages and worker (a wrapped `fetch` in the worker) through the whole Excel spec; no Google host. Unit: no `auth` or `pick` call. |
| M15 | The existing unit, contract and e2e suites, changed only for the new first step of set-up. |

`src/backends/excel-file/backend.perf.test.ts`: 2,000 rows, 9 columns, notes of 200 characters, one status change with the re-sort and the load after it: at most 300 ms, in `npm run perf`.

## 10. Known gaps

- Chrome's real dialogs, its access question, and "Allow on every visit" cannot be reached by Playwright. The fake permission covers our side only.
- No test opens a file in Excel, and the fixtures that stand for files saved by Excel and Google Sheets are written by hand. §11 covers both.
- A reference built from text or position is not tracked (HLD §5.3).
- A link in a new job's Link cell is plain text in Excel. Google Sheets makes links of web addresses by itself.
- Shown text of numbers uses `,` and `.` whatever the system's settings.
- A pivot table keeps its saved values until it is refreshed in Excel.

## 11. Manual checks

Before a release, on Windows and on a Mac, with Excel (PRD §13):

1. Create a tracker in each mode. Open it in Excel: no repair message; colours, dropdowns, filter, frozen header. Change a row, save, and see it on the board.
2. The same with Google Sheets: upload, look, download as Excel, open in Stillhunt.
3. Download an existing Google Sheets tracker and open it: labels, colours, settings; then open the saved file in Excel.
4. With the file open in Excel, move a card, refresh, and save in Excel. Each works or shows PRD §7.2; the file opens afterwards.
5. A workbook made in Excel with a chart, a pivot table, comments (both kinds), a named range and formulas: move ten cards, add two jobs, and compare every one in Excel.
6. Close all Stillhunt tabs, restart the browser, use **Allow** and the popup's **Add to tracker**. See whether "Allow on every visit" is offered and lasts.
7. Pick an existing tracker: does the access question come right after the file dialog, or through **Try again** (HLD §10)?
8. Two profiles with sync: switch on one, look at the other.
9. Brave with default settings: the Excel card is disabled.
