# Stillhunt: low-level design (Excel file storage)

Date: 2026-12-22. What to know before changing the code of this feature. Extends the earlier LLDs; where they differ, this file wins. Requirements: [PRD](../prds/2026-12-22-excel-storage.md). Architecture: [HLD](../hlds/2026-12-22-excel-storage.md). "M1"–"M15" are the must-haves of PRD §14.1.

## 1. Rules that must not be broken

1. **Only the worker reads and writes the file**, on `TrackerService`'s chain. Pages call `requestPermission` and the pickers, nothing else on a handle.
2. **Never write from memory.** Every save starts with a new `getFile` and ends with the stamp check of §5 before `close`. No cached workbook reaches a write.
3. **Never `close` after an error.** Every path between `createWritable` and `close` that fails calls `abort`.
4. **A part Stillhunt does not change keeps its compressed bytes.** Never parse and print a whole part; splice text (§4.3).
5. **A read that fails, or finds content of §7, writes nothing.** Neither does a check with nothing out of place (M7).
6. **Unknown content that names the main tab refuses the file** (§7, last row). A new kind of reference is added to the table of §6.3 first, with its preservation test.
7. **Every write goes through the queue** (§10.1). A file error is thrown "unsent": nothing was written, so the try is not counted.
8. **`requestPermission` and the pickers run at the start of the click handler.** Only the read of the handle and, in the popup, the write of the draft come before: Chrome takes them only for a few seconds after a click, and never after a network call or an RPC to the worker.
9. **Pickers are looked up on `window` at the click** (PRD §14.3), never saved in a constant at load. Only `src/platform/file-picker.ts` names them.
10. **No `identity` call and no request on any path of an Excel tracker** (M14). The silent Google check runs only after the click on Google Sheets.
11. **The rule formula stays under 8,192 characters and each text in it under 255.** Excel calls a file that breaks either limit damaged.
12. **Google Sheets behaves as before** (M15): `ruleFormula`, `RULE_VERSION`, the queue and the 30 s cache do not change for it.

## 2. Files

### 2.1 New

| File | Holds |
| --- | --- |
| `src/backends/excel/provider.ts` | `excelProvider({ handles, now, sleep })`: the `BackendProvider`; one `TrackerFile` per id |
| `src/backends/excel/backend.ts` | `ExcelBackend implements TrackerBackend`: each method is an operation from `backends/ops/` run through `change` (§5) |
| `src/backends/excel/tracker-file.ts` | `TrackerFile`: `read`, `replace`, `probe`, `changed`; exceptions to errors (§9.2) |
| `src/backends/excel/book.ts` | `Book`: a workbook opened from bytes, its `TrackerDocument`, `apply(plan)`, `bytes()` |
| `src/backends/excel/read-tracker.ts` | Tabs to `TrackerDocument`: tables, formula and typed cells, category colours, My details as the file shows it |
| `src/backends/excel/new-tab.ts` | `blankTab(width, look)`: the XML of a new tab with a frozen header; the header fill |
| `src/backends/excel/twins.ts` | `TwinKeys`: a key for each of several rows of one job (§5) |
| `src/backends/excel/tidy.ts` | `tidy(book)`: §4.3 of the HLD |
| `src/backends/excel/rule-parts.ts` | Our conditional formatting as XML; finds, compares and replaces it |
| `src/backends/excel/dropdowns.ts` | Our data validations as XML; the same |
| `src/backends/excel/content-check.ts` | `checkContent(book)`: throws for content of §7 |
| `src/backends/excel/template.ts` | `newTrackerBytes(statusMode)` |
| `src/backends/excel/inspect.ts` | `inspectBook(book)` → `TrackerPreview` with `canEdit: true` |
| `src/backends/excel/problem.ts` | `fileProblem(name, reason, what?)`, `noAccess(name)`, `notHere(name)` |
| `src/backends/excel/ooxml/error.ts` | `OoxmlError`, `unreadable()`, `unsupported()` |
| `src/backends/excel/ooxml/zip.ts` | `readZip(bytes)` → entries with raw data; `writeZip(entries)` |
| `src/backends/excel/ooxml/xml.ts` | `parseXml(text)` → elements with their offsets, `escape`, `unescape`, `splice(text, edits)` |
| `src/backends/excel/ooxml/package.ts` | Parts by path, relationships, content types; `addPart`, `addExternal`, `setRelationshipType`, `dropPart` |
| `src/backends/excel/ooxml/workbook.ts` | The tabs, styles and strings of a package; `addSheet`; `commit` writes what changed into the parts |
| `src/backends/excel/ooxml/worksheet.ts` | Rows and cells of one tab with their offsets; cell and row edits; block order (§4.3) |
| `src/backends/excel/ooxml/cells.ts` | Cell element to value and back; `_xHHHH_` escapes |
| `src/backends/excel/ooxml/strings.ts` | Shared strings, read only |
| `src/backends/excel/ooxml/styles.ts` | Number format and fill of a style; `withNumberFormat`, `withFill`, `dxf` add entries; `describe` and `styleLike` take a style to its look and back |
| `src/backends/excel/ooxml/colors.ts` | rgb, indexed, theme and tint to `#RRGGBB` |
| `src/backends/excel/ooxml/number-format.ts` | `displayText(value, format, date1904)` |
| `src/backends/excel/ooxml/refs.ts` | A1 cells, areas and `sqref` lists; column letters |
| `src/backends/excel/ooxml/formula.ts` | `tokens(formula)`, `mapRefs(formula, host, fn)` |
| `src/backends/excel/ooxml/row-map.ts` | `RowPlan`, what a change of rows does; `RowMap`, the one of a sort and an add, with `mapRow`, `mapSpan`, `mapList` (§6); `line.ts` and `line-map.ts` delete and insert one row (§6.4) |
| `src/backends/excel/ooxml/move-parts.ts` | `RowMover`: applies a `RowPlan` to every place of §6.3; `line/strays.ts`: `checkStrays`, references nobody rewrites (§7). Its pieces: `move-formulas.ts` (formulas, areas and `sqref` elements), `move-sheet.ts` (one tab) |
| `src/backends/excel/ooxml/line/` | `copyLine`, `pasteLine` (`line-copy.ts`): one row as text and back (§6.5). Its pieces: `line-data.ts` (shape of the text), `cells.ts`, `rich.ts`, `links.ts`, `comments.ts`, `vml.ts`, `style-node.ts` |
| `src/backends/ops/tabs.ts`, `sorting.ts`, `table-diff.ts`, `preview.ts` | Shared by both backends: tab titles, `pickMain`, `findTab`; `orderOf`, `finalRowNumber`, `sortedDocument`; `tableDiff` (cells whose trimmed text differs); `previewOf` |
| `src/tracker/file-rules.ts` | `fileRuleFormulas(spec, statusCol): string[]` (§8.1) |
| `src/platform/file-handles.ts` | `FileHandles`, `browserFileHandles()` |
| `src/platform/file-picker.ts` | `canOpenFiles`, `pickNewFile`, `pickExistingFile`, `askAccess` |
| `src/file-system-access.d.ts` | Types TypeScript's DOM library lacks: the pickers, `queryPermission`, `requestPermission` |
| `src/ui/storage/types.ts`, `index.ts` | `StorageUi`, `StorageSettingsUi`, `Words`; `STORAGES`, `storageOf(type)` (extension points LLD §3) |
| `src/ui/storage/settings.ts` | `SETTINGS_PARTS`, `settingsPartsOf(type)`: the parts only Settings shows |
| `src/ui/storage/setup.ts` | `SETUP_PARTS`, `setupPartsOf(type)`, `storageWithStep(step)`: each storage's set-up (extension points LLD §3) |
| `src/ui/storage/words.ts`, `shared-words.ts`, `copy-note.ts` | `wordsFor(type)` (§9.4); the pieces of texts both entries use |
| `src/ui/storage/excel/entry.ts`, `words.ts` | The Excel entry and its texts |
| `src/ui/storage/google-sheets/entry.ts`, `words.ts`, `link.ts`, `AccountSection.svelte` | The Google Sheets entry, its texts, `sheetUrlOf(id)`, its Account section |
| `src/ui/storage/excel/problem-text.ts` | `allowText(snapshot, asking)`, `problemText(snapshot)`, `refusalText(name, file, message)`, `notHereText(name)` |
| `src/ui/storage/excel/services.ts` | `FileServices`, `browserFileServices()` |
| `src/ui/storage/access.svelte.ts` | `createFileAccess(files)` → `{ asking, ask(fileId) }` |
| `src/ui/storage/watch.ts` | `watchFile(...)` (§11.1) |
| `src/ui/storage/FileNotice.svelte`, `excel/FileNotes.svelte` | The notice of Settings for the ways out `allow` and `setUpAgain`; the three notes of PRD §4.5 |
| `src/ui/storage/excel/flow.svelte.ts` | Excel set-up: pick, access, inspect, create, open |
| `src/ui/storage/excel/file-name.ts` | `suggestedFileName(name)` |
| `src/ui/onboarding/steps/StorageStep.svelte`, `ui/storage/excel/ExcelChooseStep.svelte`, `NewFileStep.svelte`, `FileRefusedStep.svelte` | The storage choice and the Excel steps; the last one shows both "needs to change this file" and the refusals |
| `src/ui/settings/sections/TrackerName.svelte` | The tracker's name, link and storage type |
| `src/ui/storage/excel/ExcelTracker.svelte`, `DisconnectSection.svelte` | The Excel lines of the Tracker section; its section in place of Account |
| `src/ui/kit/StatusModePicker.svelte` | The status mode radio group with its examples as a prop, used by both "New tracker" steps |
| `src/ui/kit/ChoiceCard.svelte` | One of the two big buttons of a choice: the storage step and both "Create or open" steps |
| `src/ui/shared/clock.ts` | `clock(ms)`, the `HH:MM` of notices |

### 2.2 Changed

| File | Change |
| --- | --- |
| `src/backends/types.ts` | §3.1; `DEFAULT_BACKEND` goes |
| `src/backends/google-sheets/{backend,format-requests,formatting,inspect,mapping,move-rows,provision,requests,sheet-state,side-tabs,sorting}.ts` | Take the shared pieces from `ops/` |
| `src/tracker/{formulas,page-view}.ts` | `quoted`, `wrapped` and `norm` are exported for `file-rules.ts`; the snapshot's error may carry `file` |
| `src/config.ts`, `src/errors.ts`, `src/platform/rpc.ts` | `MAX_FILE_NAME_LENGTH`; §9.1; `callRpc` rebuilds the error with `file` |
| `src/platform/app-page.ts` | `openAppPage(view, { onboarding, restart })`: with `restart`, an open tab is sent to `?onboarding=1` (a reload) instead of only getting a new hash |
| `src/service/{backend-factory,types,connection,tracker-service,validate,worker,site-access}.ts` | §10 |
| `src/service/contract/{tracker-rpc,outcomes,page-services,page-snapshot}.ts` | §3.3 |
| `src/entrypoints/background.ts`, `options/App.svelte`, `popup/App.svelte` | The Excel provider, `keepOnly` at start, `ui.openBoard`; `files` in the page services |
| `src/content/{page,start-site}.ts` | §12 |
| `src/ui/shared/{can-write,error-text,services,site-state,sheet-url}.ts` | `canWrite` is false for file errors; the three codes pass their message through; `Services.files`; words of the "applies to this browser only" line; the links come from the storage's entry |
| `src/ui/onboarding/*`, `src/ui/storage/**` | Steps `storage`, `excelChoose`, `excelNew`, `excelAccess`, `excelRefused`; no `checkSession` at start; progress and headings |
| `src/ui/app/{App.svelte,router.ts}` | `unconfigured` is true for `FileNotHere`; set-up gets its start step and the current tracker; the file watch |
| `src/ui/settings/{Settings.svelte,sections/*}` | §11.5 |
| `src/ui/board/**` | §11.4 |
| `src/ui/popup/*`, `src/ui/job-form/*` | §11.3 |
| `eslint.config.js` | Zones: the two backends apart; `excel/ooxml` imports nothing from `src/` outside itself |
| `wxt.config.ts`, `package.json`, `README.md`, `CONTRIBUTING.md`, `docs/branding.md`, `site/index.html`, `site/privacy.html` | PRD §10. `test/guards/repo-files.test.ts` forbids "local file" in `branding.md`. |

`src/ui/storage/`, `ui/storage/google-sheets/`, `ui/storage/excel/` and `src/ui/settings/sections/` are at the cap of 12 files.

## 3. Interfaces

### 3.1 Backend (`src/backends/types.ts`)

```ts
export const BACKEND_TYPES = ["google-sheets", "excel"] as const;

export interface BackendProvider {
  readonly type: BackendType;
  /** false: writes run at once and are never queued. Absent: queued. */
  readonly queued?: false;
  build(config: BackendConfig, opts?: { readOnly?: boolean }): TrackerBackend;
  /** `fileId`: the file the page picked; required by Excel, unknown to Google Sheets. */
  create(opts: { title: string; statusMode: StatusMode; fileId?: string }): Promise<BackendConfig>;
  inspect(id: string): Promise<TrackerPreview>;
  canEdit?(id: string): Promise<boolean>;
  moveToFolder?(id: string, folderId: string): Promise<void>;
  /** Whether the file or the access to it differs from the last read or save attempt. Absent: not watched. */
  changed?(id: string): Promise<boolean>;
  /** Whether both ids lead to one and the same file; undefined when this browser cannot compare them. */
  sameFile?(id: string, other: string): Promise<boolean | undefined>;
  /** Moves what this browser holds for `from` to `to`. */
  rekey?(from: string, to: string): Promise<void>;
  /** Drops what this browser holds for every tracker but `id`. */
  keepOnly?(id: string | null): Promise<void>;
}
```

The Excel provider has no `canEdit` and no `moveToFolder`: a file that cannot be changed is a file problem, never a view-only tracker, so `sh:access` stays `edit` and the read-only steps are not reached. It remembers the ids that have no handle here: `changed` answers true for them once, until a read has said `FileNotHere`.

### 3.2 File and workbook (`src/backends/excel/`)

```ts
/** The four methods PRD §14.3 allows, the name, and `isSameEntry`, which reads nothing. */
export type TrackerFileHandle = Pick<
  FileSystemFileHandle,
  "name" | "getFile" | "createWritable" | "queryPermission" | "requestPermission"
> &
  Partial<Pick<FileSystemFileHandle, "isSameEntry">>;

/** What the provider needs from the platform. */
export interface HandleStore {
  read(id: string): Promise<TrackerFileHandle | null>;
  rekey(from: string, to: string): Promise<void>;
  keepOnly(id: string | null): Promise<void>;
}

export interface FileStamp { lastModified: number; size: number }

export class TrackerFile {
  read(): Promise<{ bytes: Uint8Array; stamp: FileStamp; name: string }>;
  /** false: the file is not the one `expected` describes; nothing was written. */
  replace(bytes: Uint8Array, expected: FileStamp): Promise<boolean>;
  /** Whether `probe()` answers other than what the last `read` or `replace` left, or a lock has ended (§5); true when there was none. */
  changed(): Promise<boolean>;
}

/** What one operation changes, in the rows as read. Tidying is not part of it. */
export interface Plan {
  edits?: readonly CellEdit[];
  /** One job; it becomes the last data row and is then sorted into place. */
  newRow?: readonly Cell[];
  /** The whole header row after columns were added. */
  header?: readonly Cell[];
  /** New side tables; only cells whose text differs are written, a missing tab is added. */
  sides?: Partial<Record<SideTab, Cell[][]>>;
  /** One change to My details (my-details LLD §3.3); a missing tab is added. */
  details?: DetailsEdit;
}

export class Book {
  static open(bytes: Uint8Array): Promise<Book>;
  readonly doc: TrackerDocument;
  /** The tab `My details`, any case; never the job list. */
  readonly details: TabRef | undefined;
  readonly changed: boolean;
  apply(plan: Plan): void;
  /** Sorts by `order` (src/tracker/sort.ts) through the row map. */
  move(order: readonly number[]): void;
  bytes(): Promise<Uint8Array>;
}
```

The side tabs are those of `SIDE_TITLES` (`ops/tabs.ts`), shared with Google Sheets. `My details` is not one of them: it is read with them, and only `changeDetail` writes or makes it. `Workbook.addSheet` throws for a name a tab already has, compared without case.

`ooxml/` throws `OoxmlError { kind: "unreadable" | "password" | "unsupported"; what?: string }`; `backend.ts` turns it into the error of §9 with the file name, also when it comes only while a change is written.

### 3.3 RPC and service

| Method | Callers | Params | Result |
| --- | --- | --- | --- |
| `tracker.create` | page | `CreateParams` + `fileId?: string`, required when `type` is `excel` | `CreateResult` |
| `tracker.open` | page | `OpenParams` unchanged | `TrackerSnapshot` |
| `tracker.inspect` | page | `{ type: BackendType; fileId: string }` | `TrackerPreview` |
| `tracker.poll` | page | none | none |
| `ui.openBoard` | page, content | none | none |

`validate.ts`: a random UUID passes the existing `FILE_ID` pattern. The `name` of an Excel `tracker.open` may have `MAX_FILE_NAME_LENGTH` = 255 characters (in `src/config.ts`), the longest file name; for Google Sheets it is `MAX_NAME_LENGTH` = 200. `ui.openBoard` returns nothing, so opening it to `content` shows a web page nothing. It stays behind the fail-closed gate: only `ui.openOptions` is outside.

```ts
// src/ui/storage/excel/services.ts
export interface FileServices {
  /** Both pickers exist (PRD §4.1). */
  supported(): boolean;
  /** null: the dialog was closed. Throws only for a real failure. */
  pickNew(suggestedName: string): Promise<PickedFile | null>;
  pickExisting(): Promise<PickedFile | null>;
  /** Asks Chrome; first call of a click. False when refused, or when there is no handle. */
  ask(fileId: string): Promise<boolean>;
}
```

`PickedFile` is the existing `{ fileId, name }`: the service stores the handle under `crypto.randomUUID()` before it returns.

## 4. Reading a workbook

### 4.1 ZIP

- Read the end record from the last 65,557 bytes, then the central directory. Sizes and offsets come from there, never from the local headers.
- Refuse as unreadable: no end record, more than one disk, ZIP64, the encryption flag, a method other than 0 and 8, two names equal but for case, a name with `..` or a leading `/`, a CRC that does not match.
- Limits: 10,000 entries, 200 MB unpacked in total, counted while unpacking. Beyond: unsupported, "too much data".
- Bytes that start with `D0 CF 11 E0` are an old compound file: password when its directory holds `EncryptedPackage`, else unreadable (`.xls`).
- Writing keeps the order of entries. An untouched entry keeps its data, method, time and flags. A touched one gets method 8 (or 0 when that is smaller), the present time, the UTF-8 flag and no data descriptor.

### 4.2 Parts

- Start at `_rels/.rels`, then the workbook part, then its relationships. Never assume `xl/workbook.xml` or `sheet1.xml`: targets may be absolute or relative.
- The workbook's content type must be the one of `.xlsx`. Macro, template and binary types are unreadable. So is the "strict" namespace; saving again in Excel as `.xlsx` fixes it, which is what the message says.
- Text is UTF-8 or, by its byte order mark, UTF-16; a changed part is written as UTF-8. A `<!DOCTYPE` anywhere makes the file unreadable: no entity is ever expanded.
- Elements may carry a prefix (`<x:row>`). The scanner compares local names and writes new elements with the prefix of the root.

### 4.3 Worksheets

- `r` on rows and cells is optional in the format; a missing one is the next position. Write it whenever the element is written.
- A cell edit replaces that one `<c>`; its `s` stays unless a date format is needed. `sheetData` is rebuilt from the row slices only when rows move.
- New elements go to their place in the schema order; Excel calls a file with the wrong order damaged: `sheetPr`, `dimension`, `sheetViews`, `sheetFormatPr`, `cols`, `sheetData`, `sheetCalcPr`, `sheetProtection`, `protectedRanges`, `scenarios`, `autoFilter`, `sortState`, `dataConsolidate`, `customSheetViews`, `mergeCells`, `phoneticPr`, `conditionalFormatting`, `dataValidations`, `hyperlinks`, `printOptions`, `pageMargins`, `pageSetup`, `headerFooter`, `rowBreaks`, `colBreaks`, `customProperties`, `cellWatches`, `ignoredErrors`, `smartTags`, `drawing`, `legacyDrawing`, `legacyDrawingHF`, `picture`, `oleObjects`, `controls`, `webPublishItems`, `tableParts`, `extLst`.

### 4.4 Values

| In the file | Read as |
| --- | --- |
| `t="s"` | The shared string: all `t` of plain and rich text joined, `rPh` (phonetic) skipped |
| `t="inlineStr"`, `t="str"` | The text |
| `t="b"` | A boolean |
| `t="e"` | The error text, for example `#N/A` |
| No `t`, or `n` | A number. In a date column of ours a serial; with `date1904` add 1,462 |
| `t="d"` | The date part of the ISO text |
| With `<f>` | The saved `<v>` by the same rules; the cell is added to `formulas` |
| No value | `""` |

- Text escapes: XML entities, then `_xHHHH_`. Writing reverses both; characters XML cannot hold are written as `_xHHHH_`, and a literal `_x0041_` as `_x005F_x0041_`.
- `typed` holds the display text of number, date and boolean cells in the user's columns. `displayText` covers General, digits with thousands, decimals and percent, currency literals and date and time codes, with the first section for positive and the second for negative numbers. Any other format shows the plain number.
- **Category colours:** the solid fill's `fgColor` of the style of column B in `Categories`, as hex text into the `categories` table, over whatever text the cell has. `rgb` ignores the alpha; `indexed` uses the workbook's palette, else the standard one; `theme` counts `lt1, dk1, lt2, dk2, accent1…`; `tint` changes the lightness (HLS). No fill, another pattern or white: no colour.

### 4.5 Values written

| Value | As |
| --- | --- |
| Text | `<c r s t="inlineStr"><is><t xml:space="preserve">…</t></is></c>`; the shared strings stay as they are. A text that looks like a formula or number stays text. |
| Date | A serial number (less 1,462 with `date1904`). A cell whose format is not a date gets `yyyy-mm-dd` on top of its own style. |
| Empty | The cell without a value, style kept |

- **My details.** The written cells are text cells and keep their format; a formula there is replaced, and a link whose address was the old text goes. An appended row takes the formats of the row above, unless that is the header; in the user's own columns it gets the format only, and a formula waiting in the new row stays when there is nothing to write over it.
- A tab made for My details is added last, with the header style and the text format `@` for both columns, as column style and on each seeded cell. A blank tab that exists keeps its place and look; its seeded cells below row 1 get the text format on top of their style.
- `delete` and `insert` of a detail are §6.4, with the copy of the row of §6.5 (`removedLine`, `DetailsEdit.data`).
- A new job's cells take the styles of the first job's row, column by column, or the column's style when there are no jobs: what Google does for an inserted row.
- Editing a cell with a hyperlink whose address is the cell's old text removes that hyperlink; any other hyperlink stays.
- `<calcPr fullCalcOnLoad="1">` is set on a write when any tab has a formula. When rows move, the `calcChain` part goes with its relationship and content type; Excel builds a new one.

## 5. Saving

`ExcelBackend.change(op)`; `load`, `ensureSchema` and `ensureFormatting` are the same with an empty operation:

```text
for attempt 1..3:
  { bytes, stamp, name } = file.read()          // access, missing, locked: throws (§9.2)
  book = Book.open(bytes)                       // unreadable, password: throws
  checkContent(book)                            // unsupported: throws
  { plan, result } = op(book.doc)               // Conflict, RowNotFound, Duplicate, ...: throws
  book.apply(plan)
  tidy(book)                                    // seed tabs, order, rules, dropdowns, version
  if not book.changed: return result
  bytes = await book.bytes()
  await opts.sending(attempt)                   // changeDetail only
  if file.replace(bytes, stamp): return result
throw locked
```

- `op` is a function of `src/backends/ops/`. Its `FormulaCell` and `TypedCell` messages speak of the sheet; `ExcelBackend` replaces them with the same sentences about the file, so Google Sheets keeps its texts.
- `changeDetail` takes its edit from `ops/details-ops.ts` with `opts.tried`, so a try after a lost answer writes nothing. `opts.sending` gets the attempt of each try right before the file is replaced. `RowNotFound` for a detail says "file".
- **A removed detail.** `Book` takes a copy of the row (`copyLine`) before `deleteLine`, and `opts.sending` gets it as `attempt.removed.data` unless it is longer than `REMOVED_DATA_MAX`. A `restore` makes a blank row and pastes the copy; without one it can read, it writes the name and the value with the formats of the row above. An `OoxmlError` of a change of a detail refuses that change with `SchemaInvalid`, not the file: "Can't remove “<name>”: the file contains <what>, which Stillhunt can't keep safely. Delete the row in Excel." Undo says "Can't put “<name>” back: ".
- `insertRow` gives the new row, `changeDetail` a `DetailsEdit`, the others `CellEdit`s or a side table; `ref`s in results get the row number after the sort (`finalRowNumber`). A new job is written last and then moved to where the shared operation puts it: above the others of its day.
- `replace`: `createWritable()` → `write` → `getFile()` and compare with `expected` → `close()`. A difference or `NotFoundError` there: `abort()` and `false`. After `close`, `getFile()` again for the stamp of our own file, so `changed()` does not see our save as a change.
- **Twin rows** (several rows of one job) get a key each, the job's key and a mark, in the `keys` of the document `op` and `load` see. `jobKey` gives the job part; duplicate checks and the board's mark compare that, and `renamedKey` keeps a row's key while its job stays.
  - `TwinKeys` lives as long as the backend. It remembers what each twin row held: an unchanged row keeps its key wherever it moves, and the row just written keeps its key with its new content. So quick changes made with one `ref` reach one row.
  - A new mark is a hash of all the row's cells, formulas by their saved value; rows equal in every cell are numbered and interchangeable.
  - A twin row another program changed gets a new key, so an old `ref` fails with `RowNotFound`. A `ref` by job alone that now matches several rows fails with `AmbiguousRow`.
  - After the worker restarts, keys come from the content again: a `ref` to a row written before the restart finds no row until the page has loaded anew. A renamed twin leaves the other row with the job's plain key, and an old `ref` to that row fails the same way.
- `createWritable` succeeds on a deleted file, and `close` would create it anew: the comparison is what stops that.
- One retry on `NotReadableError` and one on an unreadable ZIP, 200 ms later: another program may be in the middle of writing.
- `inspect` runs `read`, `Book.open` and `checkContent` only, with `queryPermission({ mode: "read" })`.
- `probe()` uses `queryPermission` and `getFile` only and gives a key: `lastModified:size`, or the code and reason of what stopped it. It never opens the content. A `read` stores the key of the file it read or, when it failed, of what stopped it; a `replace` that worked, the key of the new file; one that failed keeps the key of the file that was read. `changed()` compares with it. So a file that comes back, changes or gets its access back is read at once.
- A lock, a write protection and a full disk change neither time nor size when they end, so after a `locked` or `notWritable` failure `changed()` also tries the blocked step, until a read succeeds. A blocked read: it reads again. A blocked `createWritable`: it opens one and aborts it. A blocked `write` or `close` can only be tried by saving, so it answers true after 2 polls, then 4, 8 and so on up to 64, until a save succeeds. That read makes the page editable again and writes only if the file needs tidying. A healthy file is never tried.

## 6. The row map

### 6.1 Definition

Data rows are 2 to `L`, the last non-blank row (as in `sortOrder`). An operation gives `order: (number | "new")[]`: which present data row, or the new one, stands at each data position. `L′` is `L`, or `L + 1` with a new job. Rows above 2 and below `L` do not move, except below a block of totals. A row takes its height, `hidden` and other attributes along.

**Totals.** A block below the jobs is totals, not jobs, when the row after the last job has no value and no formula, the rows behind it have no title and no typed date in `Added on` or `Updated on`, and one of their formulas reads a row above the blank one. `read-tracker.ts` leaves the block out of the table. A new job then moves every row below the jobs down by one, so the blank row stays. Without that blank row, or with a title in the block, the rows count as data.

### 6.2 Areas

For an area with the rows `t` to `b` in the main tab; columns never change.

| Case | Result |
| --- | --- |
| The header, or whole columns | Unchanged |
| Below the data rows, one row | Unchanged; one row further down when totals are pushed |
| Below the data rows (`t > max(2, L)`), several rows | With totals as above; else unsupported (`sqref` lists: unchanged), because later jobs would grow into it |
| One data row (`t = b`) | The row's new number |
| All data rows (`t ≤ 2`, `b ≥ L`) | `t` stays; `b` becomes `L′` when it was `L`, else stays (pushed with the totals) |
| Some of several data rows | `sqref` lists: split into the new rows, neighbours joined, rows outside the data kept. Everything else: unsupported. |

For formulas the one-row case is tested first, so a reference to the only job follows that job; lists (`sqref`, tables, filters) test "all data rows" first and grow. `autoFilter` and tables that hold only the header (`b = 1 = L`) count as all data rows and grow. A filter that starts at the header or the first job and ends before the last job is stretched to all jobs when rows move: programs write a filter with the rows it had when it was set, and a filter that hides nothing loses nothing.

A single reference that is one side of `:` with something other than a reference (`A2:INDEX(…)`) is unsupported when it lies in the data rows.

### 6.3 Where it applies

| Place | Kind |
| --- | --- |
| Main tab: `row@r`, `c@r`, `dimension` | Rows |
| Main tab: `mergeCell`, `hyperlink`, `autoFilter`, `sortState` and its conditions, `cellWatch` | Area |
| Main tab: `conditionalFormatting`, `dataValidation`, `ignoredError`, `protectedRange`, and in `extLst` the 2010 forms of the first two and sparklines | `sqref`, with formulas |
| Main tab: `f` with `t="array"` (its `ref`); shared formulas are first written out per cell | Area |
| All tabs: cell formulas, validation and formatting formulas, `location` of a hyperlink without a relationship (with one it is the `#fragment` of an address elsewhere), sparkline sources | Formula |
| Workbook: `definedName` | Formula |
| Tables on the main tab: `table@ref`, its filter and sort | Area |
| Pivot sources `worksheetSource@ref` with our tab | Area |
| Charts `c:f`, `c15:sqref` (the full ranges of a filtered chart) and chart extensions `cx:f` | Formula |
| Comments `comment@ref`, threaded comments `@ref` | Cell |
| Comment shapes (VML) `x:Row` | Row, counted from 0 |

- **Formulas in `sqref` elements** are relative to the top left cell of all areas together. Areas are written from top to bottom, so that this is also the first area. Absolute rows go through the map. Relative rows of the main tab that are the first cell's own row move with that cell. A relative reference to another row is a concrete row in a rule that covers one row, or no row the jobs can reach: it goes through the map, and so does a later or earlier job. In a rule over all jobs it is a position and moves with the first cell. In any other rule it is unsupported. References to other tabs and files never move in a rule; in a rule over some of several rows a relative row in one is unsupported.
- **`OFFSET`.** A single cell or row that starts an `OFFSET` (with `$`, or outside the main tab) is a place to count from, not a job: on row 1 or 2 it stays, on a later row the jobs can reach it is unsupported.
- **Hyperlinks** over several jobs are split into one element per run of rows; a new job does not get the link.
- **Formula tokens:** strings, quoted tab names (`''` inside), structured references in brackets, errors and names are never touched. References to external books (`[1]Tab!B2`) do not move with the jobs, but shift like any other where a shared formula is written out. A reference without a tab name belongs to the tab the formula stands in.

### 6.4 One line

`deleteLine` and `insertLine` (`ooxml/line.ts`) change one row of any worksheet, as Excel does it. They use the movers of §6.3 with a `LineMap` (`ooxml/line-map.ts`): both maps are a `RowPlan`, and a `follows` plan has an answer for every area, so it never refuses for what a sort cannot order. Every reference follows its cell, with `$` or without, and an `OFFSET` or an open range is only a reference.

| Place | Delete | Insert |
| --- | --- | --- |
| Rows below, with height, format, comments and note shapes | Up by one | From the row down by one |
| Reference to a cell below | Follows | Follows |
| Range that includes the row | One shorter; a merge (also one left with one cell), rule, validation or link over this row only goes | Grows by one with the row strictly inside; one that starts at the row moves |
| Reference to this row only | `#REF!` in formulas, names, charts and link targets; a sparkline loses its data, a group its date axis | – |
| Comment, note, watched cell, sparkline on the row | Goes | – |
| Names, table column formulas | A row without `$` in a name is an offset and stays; a column keeps the formula most of its cells read | Likewise |
| Filter | Goes, with its hidden name, when its header goes | Moves or grows |
| `dimension`, frozen rows, selection, manual page breaks, also those of custom views with their filter | Follow; the last frozen row takes the split along, one selection per pane; the selected place stays where it is; breaks that come together are one | Follow |
| Table without a header row | Its first row is data | A row at its first moves it |
| Pivot table | Its page fields and the blank row under them are part of it | Likewise |

**Rules and validations.** Each cell goes on reading the cells it read, so cells on two sides of the line may stop sharing a formula (`A2=A1` under a deleted row reads `#REF!` in one cell only). `followRows` cuts the areas where a cell or a cell it reads changes sides, and writes one copy of the rule per formula, each for its own top row and leftmost column. In a conditional format only the rules that stop reading alike are split; a colour scale, data bar, icon set and the rules on top, average, unique and duplicate values compare their whole range and are never split (`ooxml/line/follow-rule.ts`). Priorities are then numbered again in their order; a further copy gets a new 2010 `id`, no `xr:uid` and no link to a 2010 form. A rule of another tab is treated alike, its cells staying put. Shared formulas are written out per cell.

**Refused** with `OoxmlError` `unsupported`; the workbook is then half changed and is not written. The content check of §7 for parts nobody rewrites runs first (`ooxml/line/strays.ts`), here for any reference to a row that moves.

| Found | `<what>` |
| --- | --- |
| Delete of a table's header row | "a table's header row" |
| Delete of a table's only data row | "a table with no other row" |
| Delete of a table's totals row | "a table with a totals row" |
| An array formula or data table cut by the row, or the input of a data table on a deleted row | "a formula that fills several rows" |
| A pivot table cut by the row, or the header of its source deleted | "a pivot table that the row runs through" |
| A reference across several tabs, this one included, to the row or below | "a formula across several tabs" |
| Insert while the sheet's last row has content | "content in the last row of the sheet" |
| Scenarios, data consolidation or form controls on a row that moves | "a scenario or form control tied to a row" |
| `_xmlsignatures` | "a digital signature" |
| Anything else that §7 calls unknown | "content that points at this tab in a way it doesn't know" |

### 6.5 A line kept for Undo

`ooxml/line/`: `copyLine` gives everything on one row as JSON, and `pasteLine` writes it onto a blank row. The text waits in `storage.local` while other programs may save the file, so it holds no style number, shared string number, relationship id or part path, and `line-data.ts` checks all of its shape before anything is changed. A text of another shape or version (`v`) gives `false` and changes nothing.

| On the row | How it is kept |
| --- | --- |
| Cell formats and the row's own format | Font, fill, border, number format, alignment, protection, `quotePrefix`, with theme and indexed colours as RGB. An equal format of the file is used, else one is added. |
| Values | By type: text with its rich runs, number, boolean, error, date |
| Formulas | As text, a shared one as its cell reads it. Relative rows move by the distance between the old and the new row. The last result is kept with them. |
| Row | `ht`, `customHeight`, `hidden`, `outlineLevel`, `collapsed`, `thickTop`, `thickBot` |
| Merged cells and links | Those on this row alone. A link to a place on its own row moves with it. |
| Notes | Author, rich text, and of the box its anchor, style, fill and whether it shows |
| Threads | Replies, mentions, persons. An id another comment of the tab has is replaced. |

Missing parts (comments, drawing, threaded comments, persons) are made. A cell that has a comment or lies under a merge or a link already keeps what it has.

Not kept: phonetic hints, a cell's named style and metadata (`cm`, `vm`: a dynamic array formula comes back as a plain array formula, a picture in a cell as its fallback value), data table formulas (their value stays), the box's inner text settings, and formatting rules, validations, ignored errors and protected ranges that cover this row alone.



## 7. Content that refuses a file

`<what>` completes "contains <what>, which Stillhunt can't keep safely" (PRD §4.4, §7.2). `content-check.ts` runs at every read: `RowMover` with a map that moves nothing finds the first seven rows, the check itself the others. A reference to whole columns, or to all jobs and rows below them, needs no change and never refuses a file. "Some of the jobs" includes what later adds would turn into that (§6.2): an accepted file takes any number of adds.

| Found | `<what>` |
| --- | --- |
| A formula or name over some of the jobs, over several rows below them, or with `OFFSET` from a later job (§6.2, §6.3); a rule over several jobs that reads another row | "a formula that covers only some of the jobs" |
| A chart over some of the jobs | "a chart that covers only some of the jobs" |
| A pivot table or table over some of the jobs; a filter that starts among them | "a table that covers only some of the jobs" |
| A merge over several rows that touches a job or rows the jobs grow into | "cells merged across several jobs" |
| An array formula, spill range or data table over several rows that touches a job or rows the jobs grow into | "a formula that fills several jobs" |
| A reference across several tabs (`First:Last!A5`) that includes the main tab, named or between the ends, and touches the jobs | "a formula across several tabs" |
| A table with a totals row on the main tab | "a table with a totals row" |
| Scenarios that change, data consolidation that reads, or form controls linked to a job or a row that can become one | "a scenario or form control tied to a job" |
| `_xmlsignatures` | "a digital signature" |
| The main tab has a side tab's name or `My details`, compared without case, and no other worksheet has it | "a job list in a tab named “Settings”" (or `Statuses`, `Categories`, `My details`) |
| A chart or dialog sheet has one of those names and no worksheet has it | "a chart or dialog in a tab named “Settings”" (likewise) |
| More than §4.1 allows | "too much data" |
| Any other XML part, also a drawing, with a reference to the jobs by the main tab's name in an attribute or text; a text box or picture of the main tab that shows a job without naming the tab (`textlink`, `cellRange`); a relationship to a job (`Target="#Tracker!A3"`), of a cell or a shape; an extension of the main tab (`extLst`) not named in §6.3 whose `ref` or `sqref` lies in the data rows | "content that points at the jobs in a way it doesn't know" |

Accepted without a look: images, themes, printer settings, document properties, custom XML, external links, sheet protection, and all other tabs apart from their references.

## 8. What Stillhunt draws

### 8.1 Colour rules

- `fileRuleFormulas(spec, col)` returns one formula in most cases. With `n` the normalised status cell of `ruleFormula`, the last label is `TRIM(RIGHT(SUBSTITUTE(RIGHT(n,202),",",REPT(" ",202)),404))`, and the test is `ISNUMBER(FIND(","&last&",", list))` with `list` = `,label 1,label 2,` in lower case. `AND(MARKER,ROW()>1,…)` stands around it, and the fallback of In progress is `AND(last<>"",NOT(…known…))`.
- `RIGHT(n,202)` keeps the text under Excel's 32,767 characters for any history. A last label over 200 characters matches nothing.
- The list is written in pieces of up to 120 characters joined with `&`, so no text passes 255 also when all its quotes are doubled. A label that holds a comma, semicolon or line break is left out: it can never be the last label of a cell.
- A formula over 8,000 characters is split: labels into several rules, the fallback into its own. A fallback that is too long alone is left out.
- XML: one `<conditionalFormatting sqref="A1:<last header column>1048576">` with one `<cfRule type="expression" dxfId priority>` per formula, priorities after the user's highest. The `dxf` has a solid fill with the colour as `fgColor` and `bgColor`; an equal one is reused.
- Out of place: the list of (formula, colour, area) differs from the expected one. Formulas are compared without spaces outside texts, because Excel and Google write them again in their own way. `isOurFormula` also finds the Sheets formula of a downloaded file, which is then replaced.

### 8.2 Dropdowns

- `<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="D2:D1048576"><formula1>Statuses!$A$2:$A$17</formula1>`, the last row being the last label. Status only in single mode, Category always.
- Ours: a list whose only source is column A of `Statuses` or `Categories`, on the Status or Category column, whatever its rows (Google writes `$A$2:$A$1000`). All other validations are the user's; our `sqref` leaves their cells out, because two validations on a cell damage a file.

### 8.3 New file

Header cells: fill `#F1F3F4`, bold, bottom border; row 1 frozen; column widths as in Sheets; date columns with a `yyyy-mm-dd` column style; `autoFilter` `A1:H1` with its hidden `_xlnm._FilterDatabase` name; `Categories` fills from `SEED_CATEGORIES`; settings from `settingsTable({ statusMode, ...SEED_SETTINGS })` plus `Formatting version`; `My details` last, with `seedDetailsTable()`. Parts: `[Content_Types].xml`, `_rels/.rels`, `docProps/core.xml`, `docProps/app.xml`, workbook, its relationships, styles, theme, five sheets.

## 9. Errors and texts

### 9.1 Codes

```ts
export type FileReason =
  | "missing" | "locked" | "notWritable" | "unreadable" | "password" | "unsupported" | "notTracker";

export interface TrackerErrorInfo {
  code: TrackerErrorCode; // + "FileAccess" | "FileProblem" | "FileNotHere"
  message: string;
  current?: CellValues;
  /** FileProblem only. */
  file?: { reason: FileReason; what?: string };
}
```

`toErrorInfo`, `callRpc` and `toPageSnapshot` hand `file` on; it survives JSON. What the three codes mean to the queue and the pages comes from `wayOut` and `isShut` (extension points LLD §3): `FileAccess` allow, `FileNotHere` open here, `FileProblem` set up again.

### 9.2 From the browser to a reason

| Where | Exception or state | Error |
| --- | --- | --- |
| Handle store | No handle for the id | `FileNotHere` |
| `queryPermission` | Not `granted` | `FileAccess` |
| Any call | `NotAllowedError`, `SecurityError`, and `queryPermission` now says other than `granted` | `FileAccess` |
| Any call | The same, still `granted` | `notWritable` |
| `getFile`, reading | `NotFoundError` | `missing` |
| Reading | `NotReadableError` after the retry | `locked` |
| `createWritable`, `write`, `close` | `NoModificationAllowedError`, `InvalidStateError`, `AbortError`, or three changed files | `locked` |
| `createWritable`, `write`, `close` | Anything else, also a full disk | `notWritable` |
| `Book.open`, `checkContent`, a change being written | `OoxmlError` | `unreadable`, `password`, `unsupported` with `what` |
| Every read and change but `ensureSchema`, after reading | No `Company` or `Title` | `notTracker` |

### 9.3 Texts of the reasons

| Reason | In the notice (PRD §7.2) | At set-up (PRD §4.4) |
| --- | --- | --- |
| `missing` | "it was moved, renamed or deleted" | The notice sentence |
| `locked` | "another program is using it" | The notice sentence |
| `notWritable` | "it can't be changed" | The notice sentence |
| `unreadable` | "it isn't a readable Excel file" | "“<name>” isn't an Excel file Stillhunt can read. In Excel, save it as .xlsx and try again." |
| `password` | "it has a password" | "“<name>” has a password, so Stillhunt can't read it. Remove the password in Excel, or pick another file." |
| `unsupported` | "it contains <what>, which Stillhunt can't keep safely" | "“<name>” contains <what>, which Stillhunt can't keep safely. Pick another file, or create a new tracker." |
| `notTracker` | "it has no Company and Title columns" | Not reached: the file is previewed |

- `message` of a `FileProblem` is "Can't use “<name>”: <reason>." `problemText` adds "Showing the copy from HH:MM." when there is a copy.
- `FileAccess`: "Allow access to “<name>” to see the latest copy and make changes." with **Allow**, and while Chrome asks: "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again."
- `FileNotHere`: "Your tracker is the Excel file “<name>”. Open it on this computer."
- The product name comes from `PRODUCT_NAME`; `test/guards/product-name.test.ts` refuses it anywhere else in `src/`.

### 9.4 Words per storage type

Each storage UI entry has a `words` object with the keys of `Words` (`ui/storage/types.ts`), so a missing text is a type error; `wordsFor(type)` returns it. The keys cover PRD §8.1 (hints of rows 6 and 7), §8.2 and the texts outside those tables that speak about the tracker: "Couldn't reach your file.", "Use this file", "Formula in the file. Updates when the file is opened in Excel or Google Sheets.", the site line for a choice that is not saved, the link labels ("Open file", "Open sheet"), the popup's lines over a view-only tracker and a lapsed sign-in, and the popup's status after access was refused.

## 10. Service

### 10.1 The queue on a file

The queue and the drain are those of every storage (board LLD §3, my-details LLD §5). What a file adds:

- **Unsent.** `problem.ts` throws all three file errors with `unsent`, so the drain holds the entry instead of counting a try. Only the age of 7 days ends it.
- **Shut.** When a drain stops at an error for which `isShut` holds, it publishes the last good copy with that error (`PublishedCopy.shut`) instead of loading. A file that another program locks can often still be read: a load would take the reason away, and would tell `TrackerFile` that the lock is over, so nothing would try again. For the same reason `load` answers with that copy as long as changes wait.
- **Trying again.** `poll` calls `catchUp`: the queue if something waits, else a load. **Allow**, Refresh and a page that opens go through `retry`, a new worker does at its start.

### 10.2 Loads and poll

- `load({ maxAgeMs, live })`: the page methods pass `live: true`, which skips the stored copy for a provider with `changed`. `page.load` does not. A `live` caller joins only a running load that is `live` or has `maxAgeMs: 0`.
- `poll()`: no tracker, or a provider without `changed`: nothing. Else on the chain `if (await backends.changed(config)) await this.catchUp(handle)`. A poll that arrives while one is waiting is dropped.

### 10.3 Connection

- `create`: `backends.create(type, { title, statusMode, fileId })`; the config's name is the handle's name. The rest is as for Sheets.
- `open`: `joined` decides the id before anything is written. The current config's id is kept when that is also Excel with the same name and `backends.sameFile` (`isSameEntry` on the two stored handles) says it is the same file. When it says another file, the id is kept only if the current one is `missing`, so moved. When there is nothing to compare, it is kept if the current tracker is `FileNotHere`, `FileProblem` or `FileAccess`. The problem is that of its snapshot, else of a look at the file. In every other case the picked id is stored. A kept id gets `backends.rekey(picked, current)` and a new handle object, after `ensureSchema` succeeded. It is the same tracker, so its waiting changes, failures and removed rows stay and run on the new handle; any other file asks about them first (`PendingWrites`).
- Both call `backends.keepOnly(config)` after the config is stored; `disconnect` calls `keepOnly(null)`. A failure there is logged only. A failed open leaves the present tracker and its handle as they were.
- At worker start, handles that are not the config's and older than a day are removed.
- `inspect` passes the type through.

### 10.4 Site access

`onSnapshot` does nothing while `isShut(snapshot.error)`: a site choice that cannot reach the file is kept, as for a view-only sheet, and a stale copy never revokes access.

## 11. Pages

### 11.1 Watch

`watchFile({ rpc, backend, doc, every: 1000 })`, started by `App.svelte` and the popup, stopped on destroy. While the entry of `backend()` is `watched` (Excel): `tracker.poll` every second, never two at once, errors ignored; `tracker.load` when the page becomes visible. The board's own 30 s rule on becoming visible holds for a storage that is not watched.

### 11.2 Access

`ask(fileId)` reads the handle, calls `requestPermission({ mode: "readwrite" })` and resolves to a boolean; an exception is `false`. `asking` turns true after 300 ms without an answer.

### 11.3 Popup and add form

- `init` also calls `tracker.load` for a watched storage, after the stored copy is on screen.
- `View` gets `problem` (`FileProblem`). `FileNotHere` is `setup` with its line. `FileAccess` is `form`.
- The popup picks its view and its notice from `wayOut`, and takes their texts and buttons from the entry. It asks for access before an add when the entry has `asksAccess`.
- `createJobForm` gets two options. `prepare(): Promise<string | null>` runs in `submit` right after the draft was written and may return a failure text; the popup asks for access there. `keepDraft: true` drops the draft only after `done` or `queued`; for Excel a popup that closes during Chrome's question or the save loses nothing.
- Refused: the status is `failed` with "Stillhunt needs access to “<name>” to add this job. Click Add to tracker again and allow it."
- **Open board** calls `ask()` when the snapshot has `FileAccess`, then opens the board whatever the answer.
- **Set up again** calls `openAppPage("settings", { onboarding: true, restart: true })`; **Set up tracker** does not restart, so a set-up in progress in the open tab survives.

### 11.4 Board

- `noticeOf` takes text and button from the entry: `signIn`, `fileAccess` (way out `allow`) and `fileProblem` (`setUpAgain`), then `readFailed` for any other error, with the entry's `wait` text.
- The controller exposes `writable = canWrite(snapshot)`. `BoardActions`, `Card`, `CardMenu`, `CardPanel` and `canSetUpdated` use it instead of `snapshot.readOnly`.
- After a failed write with a file error the controller does not call `reload()`: that read could clear the notice before anyone saw it (§10.1 has published the state).
- `ui/shared/sheet-url.ts` asks the entry's `link`, and answers null while the sign-in has lapsed. `sheetUrl` is null for Excel, so `Board`, `CardMenu` and `CardPanel` hide their links; the header shows the name as text.

### 11.5 Settings

- `Settings.svelte` shows `FileNotice` above the sections, and last the `accountSection` of the storage's settings parts: `DisconnectSection` for Excel, `AccountSection` for Google Sheets.
- `StorageSection` is shared: name and type come from `TrackerName`, and `trackerBlock` of the settings parts (`ExcelTracker` for Excel) follows. The sign-in line and **Sign in** follow the way out `signIn`, **Reconnect** a view-only tracker.
- `TrackerName` shows the type for both storages ("· Excel file", "· Google Sheets"); `ExcelTracker` holds the hint of PRD §8.1 row 3, the backup line of PRD §6 and `FileNotes`.
- **Disconnect** is `tracker.disconnect` with `discardPending: false`: while changes wait the worker refuses it with `PendingWrites`, and the section asks before it sends `true`.
- `createSaveMessage` (`ui/settings/save-message.svelte.ts`) is the status line of the sections that save a setting: "Not saved yet" goes when nothing waits any more.
- After `tracker.disconnect` the worker's handler gives back the job sites as for Sheets. No `signOut`.

### 11.6 Set-up

- The texts of the steps, their buttons and notes are those of PRD §4.1–§4.5 and §6, word for word; `DoneStep` shows the storage's `doneNotes` (`FileNotes` for Excel) and the link of its entry (none for Excel).
- `createOnboarding(services, { start, current })`: `start` is `storage`, or the storage's `openHere` (`excelChoose`) for `FileNotHere`; `current` is the connected tracker or null and drives the switch texts.
- Set-up reads `start` and `current` once, so `App.svelte` shows it only from the worker's `tracker.load`, never from a stored snapshot: that one can be older than the settings Chrome has synced.
- `services.connection.subscribe` reports a change of `sh:backend`. While set-up is `untouched` (no tracker known, on `storage`, nothing chosen yet), the page loads again: a `FileNotHere` tracker is taken over by `follow` (Create or open), any other connected one ends set-up. A set-up the user has gone into stays as it is.
- Steps and segments: `storage`, `signIn` → 1; choosing, naming, `confirmOpen`, `excelAccess`, `excelRefused`, `working`, `discard` → 2; `sites`, `done` → 3. The caption is "Step n of 3: storage, tracker, done".
- `pickNew` passes `types: [{ description: "Excel file", accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } }]`; `pickExisting` also `excludeAcceptAllOption: true` and `multiple: false`.
- `AbortError` from a picker is a closed dialog: the step stays as it was, with what was typed.
- `suggestedFileName`: trims, replaces ``\ / : * ? " < > |`` and control characters with `-`, drops dots and spaces at the end, removes a typed `.xlsx`, cuts to 200 characters, adds `.xlsx`. An empty name disables the button.
- **Back** goes from `excelChoose`, `signIn` and Create or open (Google) to `storage`, and from `excelNew`, `excelAccess` and `excelRefused` to `excelChoose`. **Cancel** stays while switching.
- Names on screen (PRD §14.2): the storage cards are buttons named by their title, "Excel file" and "Google Sheets"; the field's label is "File name" and `.xlsx` stands beside it as text; the message of `FileRefusedStep` and `FileNotice` has the role `alert`.
- `make` sends `tracker.create`. When a try ended with an error that does not prove that nothing was written (`WROTE_NOTHING`), the next one calls `tracker.inspect` first and opens the file if it is a tracker.
- After `pickExisting` the flow calls `ask` at once. `false` leads to `excelAccess`; **Try again** calls `ask` from its own click, **Pick another** the picker.
- A `FileProblem` from inspect, create or open leads to `excelRefused` with `refusalText`; other errors keep the existing error step.
- When a tracker of another storage replaces `current`, the controller calls `leave()` of the flow left; the Google flow's calls `auth.signOut()`; a failure there is logged and does not fail the switch. That is the only Google call on the path, and it belongs to the Sheets tracker being left.

## 12. Job sites

`buttonState` in `src/content/page.ts`: `FileAccess` is `loaded` with "Showing the copy from HH:MM. Open Stillhunt to update it."; the click calls `env.openBoard()`. `FileProblem` takes the existing error branch with its message. `FileNotHere` counts as `notConfigured`. The content script imports no new module; the codes are compared as text.

## 13. Test cases

### 13.1 Helpers

| Helper | Does |
| --- | --- |
| `test/fakes/excel/fake-file.ts` | A `TrackerFileHandle` over bytes in memory: swap-on-close, permission, failures by method and exception name, a hook between read and close, counts of writes |
| `test/fakes/excel/handle-store.ts` | The handles as a map |
| `test/fakes/excel/make-book.ts` | Builds `.xlsx` bytes from tables and raw XML for extra parts, in the styles of Excel and of Google (shared strings, prefixes, absolute targets) |
| `test/fakes/excel/zip.ts` | Writes ZIP files for the builder, also broken ones |
| `test/fakes/excel/tracker-book.ts` | A tracker as another program would have written it; what Google Sheets gives for a download |
| `test/helpers/excel-formula.ts` | The small evaluator of rule formulas |
| `test/helpers/check-xlsx.ts` | The file check: ZIP through `node:zlib` (not our reader), CRC, well-formed XML, every relationship target and content type, style and `dxf` indexes in range, block order of §4.3, no overlapping validations, formula limits, unique names, `sheetId`s and priorities |
| `e2e/pages/excel-file.ts` | Replaces the pickers before the page loads, returns handles of the browser's private file system, reads and changes the file from outside |

The private file system's handles store in IndexedDB, open in the worker, survive a restart and always say `granted`. Withdrawn access is a test-side replacement of `queryPermission` and `requestPermission` on `FileSystemFileHandle.prototype` in the page and in the worker; a locked file, of `createWritable` in the worker. A file that stays held across a restart of the worker is held for real, by an exclusive writable of the outside page; the worker is ended through the DevTools protocol (`ServiceWorker.stopAllWorkers`).

### 13.2 Cases by file

| Test | Cases |
| --- | --- |
| `ooxml/zip.test.ts` | Stored and deflated; order and bytes of untouched entries; each refusal of §4.1; the limits stop while unpacking; a file with a comment at the end |
| `ooxml/xml.test.ts` | Attributes in both quotes, comments, CDATA, prefixes, self-closing; escapes both ways; `<!DOCTYPE` refused; several splices in one text |
| `ooxml/package.test.ts` | Workbook at another path, absolute targets; macro, template and strict files refused; add and drop a part |
| `ooxml/cells.test.ts`, `strings.test.ts` | Every row of §4.4; rich text, phonetics, `_xHHHH_`; text like `=1+1`, `007`, emoji and control characters written and read back |
| `ooxml/number-format.test.ts`, `colors.test.ts`, `styles.test.ts` | Each supported format; the fallback; `date1904`; theme order, tint, palette, alpha, white; entries added once |
| `ooxml/refs.test.ts`, `formula.test.ts` | `$`, whole rows and columns, quoted names with `''`, structured, external, 3-D, strings with references in them, `A2:INDEX(…)` |
| `ooxml/row-map.test.ts` | Each row of §6.2, for a sort, an insert and both; one job; no jobs; split and joined areas |
| `ooxml/line.test.ts`, `ooxml/line-map.test.ts` | §6.4: each place and refusal, split rules; 200 random books whose formulas and rules read the same cells after a delete and an insert, judged by `test/fakes/excel/line-eval.ts` |
| `ooxml/move-parts.test.ts` | One case per row of §6.3, with the formula base of a split area |
| `ooxml/line/line-copy.test.ts`, `comments.test.ts` | Each row of §6.5 copied, pasted and copied again, into a blank file and into the file it left; renumbered styles; refused and hostile texts |
| `tracker/file-rules.test.ts` | Agrees with `matchesSpec` over the cells of `formulas.test.ts` through a small evaluator of the functions used; length for 16, 60 and 200 labels; the split; quotes; no text over 255 |
| `backends/excel/book.test.ts`, `rule-parts.test.ts`, `dropdowns.test.ts` | Reading and each kind of write (§3.2), a file check after each; our rules and dropdowns found, compared and replaced beside the user's |
| `backends/excel/template.test.ts` | Both modes: file check, tabs, seed, text columns of My details, dropdowns; reading it writes nothing |
| `backends/excel/backend.test.ts` | `runBackendContract`; a file check after each write |
| `backends/excel/backend.details.test.ts` | My details beyond the contract: a hand-made tab, a made and a blank one, formats of written cells, the attempt before each save, the refusals |
| `backends/excel/book.preserve.test.ts` | One file per kind of §6.3 plus pictures, extra tabs, pivot, protection, custom XML: add, sort and edit; untouched parts byte-equal, references at their job |
| `backends/excel/content-check.test.ts` | One file per row of §7: its `<what>`, no write; the near miss of each row is accepted |
| `backends/excel/tidy.test.ts` | Each row of HLD §4.3 alone causes one write; a second read none; a downloaded Google Sheet: labels, colours and settings kept, rules replaced once; a file without `Company` not written |
| `backends/excel/provider.test.ts` | Create, no handle, one file state per id, `rekey`, `keepOnly` |
| `backends/excel/tracker-file.test.ts` | Each row of §9.2; change or deletion between read and close; three changes in a row; `abort` on every failure; the file equal after each; own save not seen as a change |
| `tracker-service.excel.test.ts` | §10.1 table; ten quick changes in order (M10); a page's load reads, a job site's uses the copy; poll only on change; a change that waits: locked file, withdrawn access, restart, 7 days, the same file picked again; the id kept and new (§10.3); a failed open keeps the tracker |
| `service/site-access.test.ts`, `validate.test.ts`, `backend-config.test.ts`, `connection.test.ts` | §10.4; new params and wrong ones; round trip of the Excel config; `keepOnly` at each end |
| `platform/file-handles.test.ts`, `file-picker.test.ts`, `app-page.test.ts` | Store calls against a small in-memory IndexedDB fake; late lookup of the pickers, closed dialog, options passed; `restart` |
| `ui/storage/**/*.test.ts` | Every text of §9.3 and §9.4 word for word; `asking` after 300 ms; watch starts, stops, never overlaps |
| `ui/storage/excel/*.test.ts`, `controller*.test.ts`, `Onboarding*.test.ts`, `StorageStep.test.ts` | Both storage paths; no `getToken` before Google Sheets is chosen; closed dialogs; refused access; each refusal; switch texts; sign-out only when leaving Sheets; no pickers; start at Create or open |
| `ui/popup`, `ui/job-form`, `ui/board`, `ui/settings`, `ui/app` tests | One case per cell of the state table of HLD §5.3; the ten rows of PRD §8.1 for both types; draft kept on refusal and on closing; failed save keeps its notice |
| `content/page.test.ts` | Three codes: label, hover text, click |
| `test/guards/lint-rules.test.ts`, `manifest.test.ts`, `site/site.test.ts`, `repo-files.test.ts` | New zones; description and unchanged permissions; public text |
| `backends/excel/backend.perf.test.ts` | `setStatus` plus load with 2,000 rows under 500 ms (`npm run perf`) |

### 13.3 End to end

`e2e/excel.spec.ts`, `e2e/excel-problems.spec.ts` and `e2e/excel-details.spec.ts`, against the built extension:

| Must-have | Scenario |
| --- | --- |
| M1, M2 | Set-up from the storage choice in both modes; the file on disk opens in the file check |
| M3 | Both dialogs closed: the same step, the typed name still there, no file |
| M4 | A tracker file opens at once with its labels and colours; a plain file is previewed, its bytes unchanged until **Use this file** |
| M5 | A file with a password and a text file: the message, the same bytes |
| M6 | Popup add, board add, card move with history, panel edit: row, dates and status in the file |
| M7 | A shuffled file without `Settings` is sorted and completed; a second opening leaves time and bytes as they are |
| M8 | A file with an extra tab, a user column, formulas, a comment, a link, own formatting, a named range and a chart survives M6; a chart over some jobs is refused |
| M9 | The file changed from outside shows on the board within 2 s and survives the next move; a conflicting change gives the message |
| M10 | Five moves without waiting: all in the file |
| M11 | Withdrawn access: notice, **Allow**, editing again; popup refused: text kept; popup allowed: added |
| M12 | File deleted, damaged, locked: read-only, reason, **Set up again**; restored: editable; a failed save: message, same bytes |
| M13 | A second browser start with the same profile shows the board and saves |
| M14 | Every request of the browser is recorded in all of the above: none to Google, no `identity` call |
| M15 | The existing specs, with **Google Sheets** chosen first in set-up |
| M12, waiting | A job added and a detail changed while the file is held wait, also after the worker restarted, and are saved when it is let go |
| M16 | Edit, add, Remove and Undo in Settings: text cells in the file, a row with a fill, a note and an own column back whole; a Remove the file cannot take refused; the popup copies, without **Edit**, without access and with the file gone, and Settings shows text |

## 14. Manual checks

PRD §13, before a release. Use a tracker with 20 jobs, a chart, a note, a user column with a formula and a rule of the user's own.

1. **"Allow on every visit"** (Chrome, installed from the store): create a tracker, close all tabs, open the popup and add a job; restart Chrome and open the board. Note where Chrome asks, choose "Allow on every visit", repeat.
2. **Picking a file:** Chrome asks for permission to change the file right after the dialog, not only after **Try again**.
3. **Open in Excel, on Windows and on a Mac:** with the file open, move a card and use Refresh. It works, or the notice "another program is using it" appears; after closing Excel, Refresh makes the board editable. The file opens in Excel without a repair message each time.
4. **Round trip in Excel:** a new file shows colours, dropdowns, filter and frozen header; change a status there, save, and Stillhunt shows it. Repeat with a file edited by Stillhunt.
5. **Round trip in Google Sheets:** the same through upload and File > Download. A tracker made by Stillhunt in Google Sheets, downloaded, opens with its labels, colours and settings.
6. **Synced folder** (Drive, OneDrive, iCloud Drive): ten quick moves leave one file and no conflict copy.
7. **Brave:** the Excel card is disabled and Google Sheets carries the tag.
8. **Second computer** with the same Chrome profile: Create or open with the file's name; opening the synced file does not disconnect the first.

Save each file that Excel, Google Sheets or LibreOffice wrote in these checks as a fixture under `test/fixtures/excel/` (invented jobs only) and add it to the preservation test.

## 15. Known gaps

- A range written by hand up to the last job (`B2:B50`) covers only some jobs once a job is added under it in Excel. Stillhunt then refuses the file; `B:B` or a table avoids it. Jobs added in Stillhunt keep the range right.
- Chrome's replacement of a file gives it a new identity on disk: labels or tags of the system's file manager may go, as with other programs that save this way.
- Exotic number formats show the plain number (§4.4).
- The site button's hover text has the time of the last read, not the reason why Chrome withdrew access.
- A file with the right name but other content, opened on a second computer, joins as the same tracker: Chrome shows Stillhunt no folder to tell them apart.
