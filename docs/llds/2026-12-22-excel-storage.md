# Stillhunt: low-level design (Excel file storage)

Date: 2026-12-22. What to know before changing the Excel storage. Extends the [initial LLD](2026-12-16-initial.md) and the [source layout](2026-12-19-source-layout.md); where they differ, this file wins. Read the [high-level design](../hlds/2026-12-22-excel-storage.md) first.

## 1. Where the code is

```text
src/backends/xlsx/    the .xlsx codec: no browser API, bytes in, bytes out
  workbook.ts         readWorkbook, writeWorkbook (null when nothing changed), createWorkbook
  read.ts create.ts write.ts  the three paths of the codec
  package.ts sheets.ts sheet-read.ts sheet-rows.ts worksheet.ts  parts and sheet XML
  styles.ts ours.ts shared-formulas.ts refs.ts sheet-refs.ts    colour rules, formulas, row moves
  unsupported.ts      the refusals (what the tracker cannot keep)
  zip.ts xml.ts xml-parse.ts cell-values.ts                      containers, XML, cell values
src/backends/excel/   the Excel tracker backend
  backend.ts          ExcelBackend: each call reads, runs the memory engine, writes when changed
  file.ts             TrackerFile over a browser file handle; the DOM errors mapped to File* codes
  provider.ts         BackendProvider for type "excel"; looks up handles through FileHandleStore
  codec.ts            the codec the backend uses (injectable in tests)
  seed.ts             the document of a new tracker
  inspect.ts          the preview of an existing file; MAIN_TAB is "Tracker"
src/platform/file-handles.ts  IndexedDB store of file handles (database stillhunt-files)
src/file-system.d.ts  permission methods on file handles, missing from the TypeScript DOM lib
src/ui/shared/excel-files.ts  options page: the pickers (looked up on click), store, allowAccess
src/ui/shared/excel-tracker.ts the pages' view of an Excel tracker: state, texts, the 2 s watch
src/ui/onboarding/excel/      the Excel set-up steps and their flow
```

The memory engine (`src/backends/memory.ts`, `src/backends/ops/`) holds every business rule; the Excel backend does not duplicate them.

## 2. Contracts

Engine (`src/backends/xlsx/workbook.ts`):

- `readWorkbook(bytes)` returns `{ doc }`, a `TrackerDocument`. It throws `FileEncrypted` (a password), `FileNotExcel` (not a zip package, or a legacy container without the encryption streams) or `FileUnsupported` (the message names the thing: a chart, a pivot table, a macro, a link to another file, a named range on the tracker tab, a 1904 date system).
- `writeWorkbook(wb, doc)` writes the document into the parts it read. It returns `null` when the document equals what was read, so an unchanged file is not written. Rows may have moved: formula text moves with its row, and references to rows of the tracker tab are shifted; a formula that cannot be shifted is refused.
- `createWorkbook(doc)` returns a new package: the four tabs (Tracker, Statuses, Categories, Settings), the header style, the filter, the Status dropdown, the colour rules, and `fullCalcOnLoad` so that Excel recalculates on opening.

Backend (`ExcelBackend`): every method runs one at a time. The method reads the file, runs the memory backend's method on the document, writes the file back if the document changed, and returns the memory backend's result. A conflict is the memory backend's `Conflict`, with the current values.

Files (`TrackerFile` in `file.ts`): `read()` and `write(bytes)` replace or read the whole file. Errors: `FileMissing` (not found), `FileInUse` (locked, or a write refused for a reason that looks like a lock), `FileNotWritable`, `FileAccess` (the grant is not `granted`). The service worker never requests permission; the page does, inside a click, through `ensureAccess`.

Handles (`platform/file-handles.ts`): `saveHandle(id, handle)`, `loadHandle(id)` (null when absent), `deleteHandle(id)`. The id is the tracker's config id (`BackendConfig.id`); the config is stored in `storage.sync` with the usual keys, so a second computer sees the same config but has no handle until the user opens the file there.

Service (`src/service/`): `BACKEND_TYPES` includes `"excel"`. Excel writes skip the queue, so `pending` and `failed` stay empty. A failed write returns `{ status: "failed", error }` and the snapshot is reloaded. A refused save leaves the snapshot read-only with its error until a successful load.

RPC additions (`src/service/contract/tracker-rpc.ts`, page callers only):

| Method | Parameters | Result |
| --- | --- | --- |
| `tracker.inspectExcel` | `{ fileId }` | `TrackerPreview`, reads only |
| `tracker.createExcel` | `{ fileId, name, statusMode, discardPending? }` | `TrackerSnapshot`, writes a new tracker and connects it |
| `tracker.open` | `{ type: "excel", fileId, name, discardPending? }` | `TrackerSnapshot` |

`tracker.disconnect`, `tracker.reconnect` and `tracker.refresh` work for both backends.

Error codes (`src/errors.ts`): `FileEncrypted`, `FileNotExcel`, `FileUnsupported`, `FileMissing`, `FileInUse`, `FileNotWritable`, `FileAccess`. Their user copy is in `src/ui/shared/error-text.ts`; `fileReason` in `excel-tracker.ts` gives the plain reason of PRD §7.2.

## 3. Pages

- `services.files` (`ExcelFiles`) is the only way a page reaches the pickers and the handle store. It looks the picker functions up at each call, so tests replace them on `window`.
- Set-up runs at `#setup` (`SETUP_HASH`, `goToSetup()`), and when no tracker is stored. The Excel path asks for file access inside the click that opens the file, then calls `tracker.open`.
- `excel-tracker.ts` decides whether a snapshot is an Excel tracker (`snapshot.backend === "excel"`), what the file's state is (read-only copy, access withdrawn, or a file problem), and runs the 2 s watch: while an Excel tracker is open and the page is visible, `tracker.refresh` every 2 s, one read at a time. The watch never calls Google.

## 4. Tests

- Codec: unit tests per module, and `workbook.integration.test.ts` builds packages in the test with `test/helpers/xlsx.ts`, changes them and checks that unrelated parts survive byte for byte.
- Backend: the shared backend contract (`test/contracts/backend/`) runs against `ExcelBackend` over an in-memory `TrackerFile` (`test/fakes/excel-file.ts`), with the failure modes (missing, locked, read-only, access withdrawn). IndexedDB is faked in `test/fakes/fake-indexeddb.ts`.
- Service: `src/service/tracker-service.excel.test.ts`.
- UI: component and flow tests for set-up, board, popup, Settings and the job-site button against `fakeServices` and `fakeExcelFiles`.

## 5. Known limits

- Only synthetic packages were tested. No file has been opened in Excel or LibreOffice; the structural checks of PRD §13 are not done.
- A handle of a refused or failed create stays in IndexedDB; nothing deletes it yet.
- The 2 s watch re-renders the board every 2 s while an Excel tracker is open; it has not been measured with 2,000 rows.
- Chrome's "Allow on every visit" is offered as advice; whether Chrome keeps the grant across restarts is for the release check.
