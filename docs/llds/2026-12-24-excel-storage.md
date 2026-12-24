# Stillhunt: low-level design (Excel file storage)

Date: 2026-12-24. What to know before changing the code of this feature. Extends the earlier LLDs; where they differ, this file wins. Requirements: [PRD](../prds/2026-12-22-excel-storage.md). Architecture: [HLD](../hlds/2026-12-24-excel-storage.md).

## 1. Rules that must not be broken

1. **The file is the tracker** (HLD §3). Every Excel backend method re-reads the file, applies the pure ops from `src/backends/ops` to what it just read and saves once. No shadow store, no cached window, no write queue: `TrackerService.write` returns `writeDirect` for `type === "excel-file"` and `load` never joins the queue for it (tracker-service.ts).
2. **The backend never prompts and never touches the DOM** (HLD §4). It works through the `ExcelFile` seam (`file.ts`) the registry hands it: `read`/`write` plus the name. All `window` dialogs and Chrome access questions stay in `src/platform` and are driven by a page click (PRD §7.1).
3. **Rows never move under a reference** (PRD §5). Row moves in `mutate.ts` are physical and carry the file's own anchors — hyperlinks, merged cells, comments — with the rows; `workbook.ts`'s `positionRefKinds` finds formulas, charts and user defined names (Excel's own `_xlnm.` names do not count), and any move or sort that would shift rows under one of them is refused with the §4.4 message.
4. **Only an id is stored in `storage.sync`** (HLD §4). `sh:backend` keeps the Sheets key names (`type`, `sheetId`, `sheetName`); for Excel, `sheetId` is the IndexedDB registry id. The `FileSystemFileHandle` itself lives only in IndexedDB (`sh-files` store).
5. **Every file failure carries a plain reason** (PRD §7.2). Map new failures in `errors.ts` with a `REASON_*` constant; `fileProblemMessage` = `Can't use "<name>": <reason>.` with straight quotes. The snapshot stores `TrackerErrorInfo.reason`, and all page notices compose from it — never invent page-side wording per backend.
6. **The product name is never a literal** outside `src/config.ts` (initial HLD); UI text uses `${PRODUCT_NAME}`.
7. **Initial LLD rule 1 holds**: every `RpcMap` entry needs a validator in `validate.ts`, an entry in the hand-copied `EXPECTED` map in `tracker-rpc.test.ts`, and a handler in `worker.ts`; a method without a validator is never run. The worker's not-ready gate exempts only `ui.openOptions` and `ui.openBoard`.

## 2. Files

| File | Holds |
| --- | --- |
| `src/backends/excel-file/zip.ts`, `xml.ts`, `xlsx.ts` | The pure OOXML stack: ZIP reader/writer, minimal XML parser/serializer, package-level read/write of an `.xlsx` (HLD §6). |
| `src/backends/excel-file/workbook.ts` | Book ↔ rows, sheet order, the position-reference detection that guards moves (`positionRefKinds`). |
| `src/backends/excel-file/mutate.ts`, `format.ts`, `sheetfmt.ts`, `styles.ts`, `theme.ts` | Cell/row/sheet edits (row moves remap anchors), number formats, worksheet formatting (frozen bold header, filter), colour rules and styles, theme and indexed colour resolution. |
| `src/backends/excel-file/create.ts` | A new tracker (PRD §9): four tabs, seed, header style, filter, dropdowns, colour rules. |
| `src/backends/excel-file/inspect.ts` | The §4.4 preview of a picked file (tabs, shape, Stillhunt markers). |
| `src/backends/excel-file/errors.ts` | `REASON_MOVED`/`REASON_LOCKED`/`REASON_NOWRITABLE`/`REASON_UNREADABLE`, `fileProblemMessage`, the mapping from every thrown failure to a `TrackerError` with its reason. |
| `src/backends/excel-file/file.ts` | The `ExcelFile` seam: name, `read`, `write` — what the registry hands the backend. |
| `src/backends/excel-file/provider.ts` | `ExcelFileRegistry` seam + `lazyFile`: resolves a stored id to the seam; a gone handle is `NotFound`. |
| `src/backends/excel-file/backend.ts` | `TrackerBackend` on the file: every method re-reads, applies, saves once (rule 1). |
| `src/platform/file-picker.ts` | `showSaveFilePicker`/`showOpenFilePicker`, looked up on `window` at the click; `.xlsx` only; `suggestedName`; absence detected, never polyfilled. |
| `src/platform/file-handles.ts` | The IndexedDB registry (`sh-files`, store `handles`): `registerFile`, `registeredFile`, `removeRegisteredFile`, `queryRegistered`, `requestRegistered`. Comments cite PRD §5 and HLD §6.2. |
| `src/service/backend-config.ts` | `sh:backend` in storage.sync under the Sheets key names; `configKey` = `type:id`. |
| `src/service/backend-factory.ts` | Providers by `type`, one cached handle per config, `hasFile` (a provider without `hasFile` answers true). |
| `src/service/tracker-service.ts` | `writeDirect` for Excel (line: `if (config?.type === "excel-file") return this.writeDirect(op)`); Excel loads skip the cache join; `storage()` answers `hasFile` (PRD §7.3). |
| `src/service/connection.ts` | Create/open/reconnect/disconnect; signing out of Google when the switch leaves Sheets for the file (`signOutGoogle` dep). |
| `src/service/access.ts` | `sh:access`: `edit` \| `read-only` per connection (unchanged shape, new source of states). |
| `src/ui/shared/file-problem.ts` | `excelFileState` (access withdrawn vs problem), `fileProblemText` (curly quotes), `accessNoticeText`. |
| `src/ui/shared/excel-notes.ts` | `EXCEL_NOTES`, the three §4.5 notes shared by Done and Settings. |
| `src/ui/board/state/notice.ts` | `noticeOf` puts `fileAccess` (**Allow**) and `fileProblem` (**Set up again**) before `readOnly`. |
| `src/ui/onboarding/excel/` | `StorageStep`, `ExcelChoiceStep`, `ExcelFormStep`, `PermissionRefusedStep`, `flow.ts` (`createExcelFlow`), `steps.ts` (`chooseSaveLocation` appends `.xlsx`, `chooseWorkbook`; a closed dialog is null, not an error). |
| `src/content/page.ts`, `start-site.ts` | The job-site button: `withdrawn()` (`snap?.error?.code === "NoFileAccess"`) keeps the normal state and the hover names the copy's time; the click calls `env.openBoard()` → `ui.openBoard` RPC. |
| `src/service/worker.ts`, `src/entrypoints/background.ts` | `openBoard` dep (`openAppPage("board")`), the `ui.openBoard` handler, gate exemption. |

## 3. Details

- **Config shape**: the Excel tracker's name lives in `sheetName` and its registry id in `sheetId`, so profile sync and `configKey` (`type:id`) work unchanged. `TrackerConnection` signs Google out only on a Sheets → Excel switch, never the reverse.
- **`hasFile`**: `tracker.storage` returns `{ type, name, hasFile }`; `backend-factory.hasFile` asks the provider when it defines the method (Excel does: registry lookup), else true. This is what tells §7.3 ("never opened here") from a moved file.
- **Save once**: a save re-reads inside `backend.ts`, applies to what it finds and refuses on a conflict (board §7.5); the file is replaced whole. A locked or gone file maps in `errors.ts` before anything is written.
- **Tidy on read**: every read sorts, fixes the header/filter and restores colours, and writes only when something was out of place (E6). Reading twice in a row never writes twice.
- **Job-site hover**: with `loadedAt` null the "Showing the copy from" sentence is dropped and the hover is just `Open ${PRODUCT_NAME} to update it.`; with a time it is `${time-part} Open ${PRODUCT_NAME} to update it.`. The button keeps kind `loaded`, label "Tracker" (rendered as "↻ Tracker"), no error class.
- **`ui.openBoard`** is gate-exempt like `ui.openOptions` so the click works while storage is unprotected; the dep is optional (`openBoard?.()`) because many test call sites construct the worker without it.
- **Plain vs curly quotes**: `errors.ts` messages use straight quotes (`Can't use "<name>"`); `file-problem.ts` page text uses curly quotes. Keep them apart.
- **Notice order** (board and Settings): fileAccess → fileProblem → readOnly → other notices. The popup's form is kept for access-withdrawn (access is asked inside the Add/Open clicks) and replaced by the notice for a problem state.
- **Sheet links**: every UI that links to the sheet hides the link for an Excel tracker and shows the file name as plain text; long names are truncated with the full name as the tooltip (`title`), Excel only.
- **Public text guards**: `site/site.test.ts` pins the homepage and privacy wording; `test/guards/` pins the manifest and bundle. Changing §10 text means updating those pins in the same commit.

## 4. Testing notes

- The OOXML stack is tested unit-first (`zip`, `xml`, `xlsx`, `workbook`, `mutate`, `styles`, `theme`); backend behaviour is tested against a fake `ExcelFile` in `backend.test.ts` and a fake registry in `provider.test.ts`.
- `file-handles.test.ts` runs against the fake IndexedDB the suite provides; dialog code is tested through the injected `window` lookups, never the real APIs.
- Job-site states are tested in `page.test.ts` with a stub env (`openBoards` counter); the RPC contract pins live in `tracker-rpc.test.ts` (`EXPECTED`) and `validate.test.ts` ("covers every RPC method").
- Coverage floors: lines 94, branches 88 (`npm run coverage`). Test files ≤ 800 lines, non-test src ≤ 450, folder ≤ 12 non-test files.