# Stillhunt: low-level design (Excel file storage)

Date: 2026-12-22. What to know before changing the Excel storage. Extends the [initial LLD](2026-12-16-initial.md) and the [source layout](2026-12-19-source-layout.md); where they differ, this file wins. Read the [high-level design](../hlds/2026-12-22-excel-storage.md) first.

## 1. Where the code is

```text
src/backends/xlsx/    the .xlsx codec: no browser API, bytes in, bytes out
  workbook.ts         readWorkbook, writeWorkbook (null when nothing changed), createWorkbook
  read.ts create.ts write.ts  the three paths of the codec
  package.ts sheets.ts sheet-read.ts sheet-rows.ts worksheet.ts  parts and sheet XML
  styles.ts palette.ts ours.ts shared-formulas.ts refs.ts sheet-refs.ts    colour rules (theme, indexed and rgb colours), formulas, row moves
  unsupported.ts      the refusals (what the tracker cannot keep)
  zip.ts xml.ts xml-parse.ts cell-values.ts                      containers, XML, cell values
src/backends/excel/   the Excel tracker backend
  backend.ts          ExcelBackend: each call reads, runs the memory engine, writes when changed
  file.ts             TrackerFile over a browser file handle; the DOM errors mapped to File* codes
  provider.ts         BackendProvider for type "excel"; looks up handles through FileHandleStore
  codec.ts            the codec the backend uses (injectable in tests)
  seed.ts             the document of a new tracker
  inspect.ts          the preview of an existing file, naming the tab the tracker is read from
  tracker-id.ts       the file's tracker id: the Settings row "Tracker id" (readTrackerId, adoptTrackerId)
src/platform/file-handles.ts  IndexedDB store of file handles (database stillhunt-files)
src/file-system.d.ts  permission methods on file handles, missing from the TypeScript DOM lib
src/ui/shared/excel-files.ts  options page: the pickers (looked up on click), store, allowAccess
src/ui/shared/excel-tracker.ts the pages' view of an Excel tracker: state, texts, the 2 s watch
src/ui/onboarding/excel/      the Excel set-up steps and their flow
```

The memory engine (`src/backends/memory.ts`, `src/backends/ops/`) holds every business rule; the Excel backend does not duplicate them.

## 2. Contracts

Engine (`src/backends/xlsx/workbook.ts`):

- `readWorkbook(bytes)` returns `{ doc, mainTab }`: the `TrackerDocument` and the name of the tab the tracker is read from. It throws `FileEncrypted` (a password), `FileNotExcel` (not a zip package, or a legacy container without the encryption streams) or `FileUnsupported` (the message names the thing: a chart, a pivot table, a macro, a link to another file, a named range on the tracker tab, a table on the tracker tab, a print area or print titles of the tracker tab, a worksheet with XML namespace prefixes, a sheet whose cells have no addresses, a 1904 date system).
- A number or boolean on the tracker tab is read with the text the sheet shows, for the memory engine's typed cells: TRUE or FALSE for a boolean, yyyy-mm-dd for a number in a date style, and the General text (11 significant digits) for any other number. Other number formats (percent, currency, custom date patterns) show as General.
- `writeWorkbook(wb, doc)` writes the document into the parts it read. It returns `null` when the document equals what was read, so an unchanged file is not written: a file whose only difference is the missing `fullCalcOnLoad` flag is not written either, because the flag is set only in a write that happens anyway. Rows may have moved: formula text moves with its row, and references to rows of the tracker tab are shifted; a formula that cannot be shifted is refused. A tab name in a reference is read whatever its letters (Excel does not quote names of non-ASCII letters), and a quoted name doubles its apostrophes. A date written into a styled cell keeps the cell's fill, font, border and alignment; only its number format changes.
- When a formula cell moves, changes or goes, `xl/calcChain.xml` is removed with its relationship and its content-type override, and Excel rebuilds the chain. A write that leaves every formula where it was keeps the chain byte for byte.
- A category colour is `#RRGGBB` (or its six digits); other text in the colour column is refused with `SchemaInvalid`. The header row of the Categories tab is text in every column.
- A user's conditional format moves with its rows: its range is remapped like a cell range, and a range that runs past the data (the whole table) grows over the rows added. Its formulas may refer to rows of the tracker only by relative references on the top row of its range (each row evaluates it against its own data); the formula moves by the rows its top row moves, so a rule over one job's row follows the job. Any other reference to a moved row is refused. A rule in the worksheet's extension list moves with its range, as a classic rule does.
- Text with a character XML cannot hold (a control character other than tab, line feed or carriage return) is refused with `SchemaInvalid` before the cell changes, so the file is left as it was.
- `createWorkbook(doc)` returns a new package: the four tabs (Tracker, Statuses, Categories, Settings), the header style, the filter, the Status dropdown, the colour rules, and `fullCalcOnLoad` so that Excel recalculates on opening.

Backend (`ExcelBackend`): every method runs one at a time. The method reads the file, runs the memory backend's method on the document, writes the file back if the document changed, and returns the memory backend's result. A conflict is the memory backend's `Conflict`, with the current values.

`ExcelBackend.checkKeepable()` runs the tidy that opening makes (schema, formatting, sort) in memory and hands the result to the codec's writer, discarding the bytes. It also writes in memory, and discards, the data rows reversed and one blank job inserted at the top, so references that cannot survive a move are refused even in a file that is already sorted. `tracker.open` and `tracker.inspectExcel` call it first, so a file the codec cannot keep is refused with nothing written.

Files (`TrackerFile` in `file.ts`): `read()` and `write(bytes)` replace or read the whole file. Errors: `FileMissing` (not found), `FileInUse` (locked, or a write refused for a reason that looks like a lock), `FileNotWritable`, `FileAccess` (the grant is not `granted`). The service worker never requests permission; the page does, inside a click, through `ensureAccess`.

Handles (`platform/file-handles.ts`): `saveHandle(id, handle)`, `loadHandle(id)` (null when absent), `deleteHandle(id)`. The id is the tracker's config id (`BackendConfig.id`), and it is the file's tracker id (see the paragraph below). The config is stored in `storage.sync` with the usual keys, so a second computer sees the same config but has no handle until the user opens the file there; the handle it stores then is under the same id.

Tracker id (`tracker-id.ts`, `excel PRD §7.3`): a random id kept in the Settings tab as the row "Tracker id". It is not a user setting: it is not in `SETTING_KEYS`, so `setSetting` cannot write it and the Google path neither reads nor writes it. Creation writes the id into the new file (`provision`). Opening runs the open's tidy (`ensureSchema`, with the id set on the backend): a file without the row gets the row, once, as its only added row; a file that holds the same id is not written; a file that holds another id is refused with `SchemaInvalid` before anything is written. `TrackerPreview.trackerId` returns the file's id, absent when the file has none.

Service (`src/service/`): `BACKEND_TYPES` includes `"excel"`. Excel writes skip the queue, so `pending` and `failed` stay empty. A failed write returns `{ status: "failed", error }` and the snapshot is reloaded. A refused save leaves the snapshot read-only with its error until a successful load.

RPC additions (`src/service/contract/tracker-rpc.ts`, page callers only):

| Method | Parameters | Result |
| --- | --- | --- |
| `tracker.inspectExcel` | `{ fileId }` | `TrackerPreview`, reads only; refuses a file the codec cannot keep |
| `tracker.createExcel` | `{ fileId, name, statusMode, discardPending? }` | `TrackerSnapshot`, writes a new tracker and connects it |
| `tracker.open` | `{ type: "excel", fileId, name, discardPending? }` | `TrackerSnapshot` |

`tracker.disconnect`, `tracker.reconnect` and `tracker.refresh` work for both backends.

Error codes (`src/errors.ts`): `FileEncrypted`, `FileNotExcel`, `FileUnsupported`, `FileMissing`, `FileInUse`, `FileNotWritable`, `FileAccess`. Their user copy is in `src/ui/shared/error-text.ts`; `fileReason` in `excel-tracker.ts` gives the plain reason of PRD §7.2.

## 3. Pages

- `services.files` (`ExcelFiles`) is the only way a page reaches the pickers and the handle store. It looks the picker functions up at each call, so tests replace them on `window`.
- Set-up runs at `#setup` (`SETUP_HASH`, `goToSetup()`), and when no tracker is stored. A new file's handle is stored under a new tracker id before `tracker.createExcel`. A picked existing file is stored under a temporary id; once `tracker.inspectExcel` returns the file's tracker id, the handle is stored under that id and the temporary one is dropped (`files.store`, `files.forget`). A file without one keeps the temporary id, which `tracker.open` writes into it. The Excel path asks for file access inside the click right after the file is stored and before `tracker.inspectExcel`, and again before `tracker.open`. Its queued changes follow the Google path: the discard step (`askDiscard`) runs before a save dialog empties a file, or when the worker refuses with `PendingWrites`.
- The popup asks for file access inside each add and each open-board click of an Excel tracker, whatever its stored copy says (a read clears a stored withdrawal only when the copy shows one). Without a handle on this computer (`files.hasHandle`) it shows the set-up line of §7.3 with **Set up tracker**, not a file problem.
- The job-site Tracker button opens the board when access is withdrawn (`trackerButtonView`), and the settings otherwise.
- `excel-tracker.ts` decides whether a snapshot is an Excel tracker (`snapshot.backend === "excel"`), what the file's state is (read-only copy, access withdrawn, or a file problem), and runs the 2 s watch: while an Excel tracker is open and the page is visible, `tracker.refresh` every 2 s, one read at a time. The watch never calls Google.

## 4. Tests

- Codec: unit tests per module, and `workbook.integration.test.ts` builds packages in the test with `test/helpers/xlsx.ts`, changes them and checks that unrelated parts survive byte for byte.
- Backend: the shared backend contract (`test/contracts/backend/`) runs against `ExcelBackend` over an in-memory `TrackerFile` (`test/fakes/excel-file.ts`), with the failure modes (missing, locked, read-only, access withdrawn). IndexedDB is faked in `test/fakes/fake-indexeddb.ts`.
- Service: `src/service/tracker-service.excel.test.ts`.
- UI: component and flow tests for set-up, board, popup, Settings and the job-site button against `fakeServices` and `fakeExcelFiles`.

## 5. Known limits

- Only synthetic packages were tested. No file has been opened in Excel or LibreOffice; the structural checks of PRD §13 are not done.
- A handle of a refused or failed create stays in IndexedDB; nothing deletes it yet. A file picked and then left (Back) keeps the handle under its temporary or tracker id in the same way.
- A copy of a file (Save As) carries the same tracker id. Opening the copy on a computer stores its handle under that id, so the computer's handle for the original moves to the copy.
- The 2 s watch re-renders the board every 2 s while an Excel tracker is open; it has not been measured with 2,000 rows.
- Chrome's "Allow on every visit" is offered as advice; whether Chrome keeps the grant across restarts is for the release check.
