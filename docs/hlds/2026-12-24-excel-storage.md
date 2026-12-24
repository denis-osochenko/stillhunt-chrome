# Stillhunt: high-level design (Excel file storage)

Date: 2026-12-24. How the [Excel storage PRD](../prds/2026-12-22-excel-storage.md) is built. Extends the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md), the [board HLD](2026-12-18-board.md) and the [job sites HLD](2026-12-19-job-sites.md); where they differ, this file wins. Sections cited as "PRD §n" are in the Excel storage PRD.

## 1. Overview

The tracker lives in one of two stores, behind the same `TrackerBackend` interface: a Google Sheet through the Google APIs, or an `.xlsx` file on the user's computer, read and written directly through the file handle Chrome's file dialogs return. The file backend holds no shadow store and no queue: every method re-reads the file, applies its change to what it finds and saves once, or fails and says why (PRD §3, §5).

```mermaid
flowchart LR
  UI["Extension pages: onboarding, settings, popup, board"] -- "click: file dialogs, access questions" --> FH["File handles: IndexedDB registry"]
  UI -- "RPC tracker.*, ui.openBoard" --> SW["Background service worker: TrackerService"]
  SW -- "reads config (storage.sync)" --> CFG[("sh:backend")]
  SW -- "builds provider by type" --> BE["ExcelBackend or Sheets backend"]
  BE -- "read, tidy, write, save once" --> FH
  FH -- "FileSystemFileHandle" --> FILE[("The .xlsx file")]
  SW -- "writes snapshot" --> STORE[("storage.local")]
  STORE -. "storage.onChanged" .-> UI
```

The worker stays the one owner of tracker state (initial HLD §7). What changes is the backend: `BackendConfig.type` picks a provider (`google-sheets` or `excel-file`), and the Excel provider works only through the bytes seam the platform's registry offers, so nothing in `src/backends` prompts Chrome or touches the DOM.

## 2. Key decisions

| # | Decision | Why |
| --- | --- | --- |
| E1 | The file is the tracker: every Excel method re-reads, applies the pure ops and writes only the cells that changed, then saves once (PRD §3, §5). | One store, no merge. A change is saved at once or it fails; nothing waits to be saved later. |
| E2 | Excel changes go through `writeDirect`, never the write queue (PRD §3). | The queue exists so Sheets writes survive a busy minute; a file write either lands or reports, and a queued retry could clobber a later edit. |
| E3 | The chosen `FileSystemFileHandle` lives in IndexedDB (`sh-files`); storage holds only its opaque id (PRD §14.3). | Chrome keeps no file handle across restarts; IndexedDB does. The id in `storage.sync` syncs the choice; the handle itself is this device's. |
| E4 | Access is asked for only on a click, by the page, and the backend never prompts (PRD §7.1, §14.3). | Chrome's question must ride a user gesture; the worker has no gesture to hang it on. |
| E5 | Row moves are physical and carry the file's anchors along; a move or sort that would shift rows under a formula, chart or user defined name is refused (PRD §5). | References, charts and named ranges keep pointing at the same jobs; rows never move underneath them. |
| E6 | Every read tidies the file (sort, colours, missing tabs) and writes only when something was out of place (PRD §5). | The same read on both backends; a clean file is never touched. |
| E7 | One error state for all file problems, with a plain reason; only withdrawn access is treated apart (PRD §3, §7). | "Any error reading or writing makes Stillhunt read-only, says why, and offers set-up again"; access withdrawal is routine and one click fixes it. |
| E8 | `tracker.storage` answers what the profile knows and whether this computer has the file (`hasFile`) (PRD §7.3). | A load error on a computer that never opened the file looks like a moved file; the registry answers which it is. |

## 3. The backend (`src/backends/excel-file`)

`xlsx.ts` reads and writes the OOXML container (zip plus XML); `workbook.ts` turns a book into rows and back and finds the position references that guard moves; `mutate.ts` is the low-level cell, row and sheet edits, and row moves carry the file's hyperlinks, merges and comments along; `format.ts`, `styles.ts` and `theme.ts` keep dates, dropdowns, header style, colour rules and colour resolution; `create.ts` builds a new tracker (the four tabs, seed, header style, filter, dropdowns and colour rules, PRD §9); `inspect.ts` previews a picked file (PRD §4.4); `errors.ts` maps every failure to a `TrackerError` with its plain reason (PRD §7.2); `provider.ts` is the registry seam; `backend.ts` implements `TrackerBackend` on top.

`ExcelBackend.load` re-reads the file, parses, tidies and returns the snapshot; `setStatus`, `updateCells`, `insertRow`, `addLabels` and the rest apply the pure ops from `src/backends/ops` to what was just read and save once. A save reads first, applies to what it finds and refuses on a conflict (board §7.5); the file is replaced whole or not at all. Everything in the file that is not Stillhunt's — extra tabs, columns, formulas, formats, comments — is kept, and a workbook holding something Stillhunt could not keep unchanged is refused with the §4.4 message.

## 4. Files, registry and access (`src/platform`)

`file-picker.ts` wraps the system dialogs: `showSaveFilePicker` and `showOpenFilePicker`, looked up on `window` at the moment of the click, `.xlsx` only, the proposed name in `suggestedName`; a browser without them is detected there (PRD §4.1, §14.3). `file-handles.ts` is the registry: `registerFile` stores the handle in IndexedDB and returns its id, `registeredFile` resolves an id to the bytes seam (`read`/`write` plus the name), `removeRegisteredFile` forgets it, and `queryRegistered`/`requestRegistered` ask Chrome's change-access question — always from a page click (PRD §7.1). Nothing in the backend prompts; a missing handle or a refused permission surfaces as the file's error state.

## 5. The service layer (`src/service`)

The config keeps its Sheets shape in `storage.sync` under `sh:backend` (`type`, `sheetId`, `sheetName`) so the file's name and the storage type sync through the Chrome profile (PRD §10); for an Excel tracker `sheetId` is the registry id. The backend factory picks the provider by type, caches one handle per config and answers `hasFile` (E8). `TrackerService.write` sends an Excel op straight to the backend (E2) and an Excel load never joins a cached window; the queue stays the Sheets story. `TrackerConnection` drives create, open, reconnect and disconnect; finishing a switch from Google Sheets to Excel signs out of Google, and switching back asks for the sign-in again (PRD §6). `tracker.disconnect` forgets the registered file; the file itself is not changed (PRD §6). Errors carry the plain reason (`TrackerErrorInfo.reason`) into the stored snapshot, so every page composes its notice from the same words (PRD §7.2).

## 6. Onboarding, Settings, board and popup

Set-up starts at the storage choice (PRD §4.1): `StorageStep` offers the Excel file (recommended) or Google Sheets, and on a switch says the current tracker stays where it is and that the change applies to every computer using the profile (PRD §7.3). The Excel branch (`src/ui/onboarding/excel/`) runs the save or open dialog (`flow.ts`, `steps.ts`), Chrome's change-access question (`PermissionRefusedStep` on a refusal), then create or open (PRD §4.2–§4.4); a closed dialog returns to the step before and changes nothing (PRD M3). The Done step and Settings show the same three notes (`src/ui/shared/excel-notes.ts`, PRD §4.5, §6).

The pages share the file's states through `src/ui/shared/file-problem.ts`: `excelFileState` maps a snapshot's error to *access withdrawn* (`NoFileAccess`) or *problem* (anything else, with the plain reason and the copy's time), and `fileProblemText`/`accessNoticeText` compose the two notices. The board and Settings show the notice read-only with **Allow** or **Set up again** ahead of the view-only notice (PRD §7.1, §7.2, §8.1). The popup keeps the form when access is withdrawn and asks for access as part of the **Add to tracker** and **Open board** clicks; a refusal fails the add and keeps what was typed (PRD §7.1). A problem-kind state replaces the popup's form with the message and **Set up again** (PRD §7.2). A computer that never opened the file sees the §7.3 line with **Set up tracker**, from `tracker.storage`'s `hasFile` (PRD §7.3).

For an Excel tracker the file name shows as plain text everywhere it tells the user which tracker they are looking at, every link that opens the sheet is hidden, and a name too long for its place is cut short with the full name as the tooltip (PRD §8). The popup's added view keeps one filled **Add another**; the duplicate hint names the board instead of the sheet; the view-only screen is not used, so the popup never ends without an action (PRD §8.1).

## 7. Job sites

A job site shows the last good copy and reads the file only while Stillhunt has access (PRD §5). When Chrome withdrew access the Tracker button stays in its normal state, its hover says "Showing the copy from 14:05. Open Stillhunt to update it." and its click opens the board through the `ui.openBoard` RPC (PRD §7.1). Any other file problem shows **Tracker error** with the reason, and a click retries (PRD §7.2); a later read that succeeds makes Stillhunt editable again.

## 8. Public text

One line: "Stillhunt organises your job search in a spreadsheet you own, an Excel file or a Google Sheet, and shows it on the job sites you browse." The manifest description, the store listing name, the README, the homepage and the privacy policy say the same: set-up starts with the storage choice, a Google account is needed only for Google Sheets, backing up and syncing an Excel file is up to the user, and the Google sections of the policy apply to Google Sheets only (PRD §10).