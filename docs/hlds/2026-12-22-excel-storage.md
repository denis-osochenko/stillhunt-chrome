# Stillhunt: high-level design (Excel file storage)

Date: 2026-12-22. How the [Excel file storage PRD](../prds/2026-12-22-excel-storage.md) is built. Extends the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md), the [board HLD](2026-12-18-board.md), the [extension points HLD](2026-12-19-extension-points.md) and the [job sites HLD](2026-12-19-job-sites.md); where they differ, this file wins. Sections cited as "PRD §n" are in the Excel PRD. In code comments this file is "Excel HLD".

## 1. Overview

The tracker is one of two backends behind the same `TrackerBackend` interface: a Google Sheet or an `.xlsx` file. The user picks the file on an extension page; the page stores the handle Chrome gives for it in IndexedDB and asks Chrome for access when the user clicks. The worker reads and writes the file through that handle. Nothing else touches the file, so all rules about it live in one place.

```mermaid
flowchart LR
  subgraph Page["Extension pages"]
    Setup["Set-up, Settings, board, popup"] --> TF["platform/tracker-files.ts: dialogs, permission"]
    Watch["ui/file/watch.ts"]
  end
  TF -- "put handle" --> IDB[("IndexedDB: handles")]
  Setup -- "RPC tracker.*" --> TS
  Watch -- "RPC tracker.check, each second" --> TS
  subgraph Worker["Service worker"]
    TS["TrackerService"] --> XB["ExcelBackend"]
    XB --> LF["LocalFile"]
  end
  IDB -- "get handle" --> LF
  LF -- "getFile, createWritable" --> File[("tracker.xlsx")]
  TS -- "snapshot" --> Store[("storage.local")]
  Store --> Setup
```

## 2. Key decisions

| # | Decision | Why |
| --- | --- | --- |
| E1 | The worker does all file reading and writing; pages only show the dialogs and ask for access. | One writer means changes run in order. The worker holds access while any extension page is open, and it is the only place all pages and job sites share. |
| E2 | Handles live in IndexedDB under a random id made when the file is chosen. The id is the tracker's id in the config. | Only IndexedDB can store a handle. Chrome gives no path, so a file has no identity of its own. |
| E3 | Own zip, XML and workbook code (`src/backends/excel/`), no library. | The libraries for this rewrite the whole workbook from their own model and drop what they do not know (charts, comments, extension lists). Here a part that is not changed is copied byte for byte, and a changed part keeps every element it did not have to touch. |
| E4 | A file with something a sort could damage is refused when it is chosen and on every read, with the reason (§4.4). | PRD §3: never damage silently. |
| E5 | Changes to an Excel tracker are written directly, never queued (§5.2). | PRD §5: saved at once or failed. A queue would write into a file the user has meanwhile changed. |
| E6 | A stamp (`<lastModified>-<size>`) tells one version of the file from another. It guards every save and decides whether a read is needed. | It costs no read of the contents, so looking once a second is cheap. |
| E7 | Same-named tracker on another computer keeps the synced id (§3.2). | The config syncs through the Chrome profile, the handle does not. A new id would make the first computer ask for its file again. |
| E8 | All file problems are one state: a stale snapshot with an error (§6). | PRD §3: one answer to every file problem. |

## 3. The file and its handle

### 3.1 Page side

`platform/tracker-files.ts` is the only code that calls the file dialogs and `requestPermission`. It looks the dialogs up on `window` at each click. `chooseNew(name)` and `chooseExisting()` store the handle under a new UUID and return `{ fileId, name }`, or null when the dialog was closed. `requestAccess(fileId, onAsk?)` returns whether the file may be changed; it must be the first call of the click handler. `onAsk` runs when no answer came within 300 ms: Chrome is showing its own question, so the page adds the "Allow on every visit" advice.

`platform/file-handles.ts` is the store: database `sh:files`, object store `handles`, key the file id. It opens a connection per call, so a sleeping worker leaves nothing open.

### 3.2 Which file is the tracker

The config in `storage.sync` (`sh:backend`) is `{ type: "excel", fileId, fileName }`. In memory both types are `{ type, id, name? }`; the codec in `service/backend-config.ts` is the only code that knows the stored names of each type.

- **No handle for the configured id** (another computer of the profile): every call fails with `FileNotHere`, and the pages show set-up at Create or open (PRD §7.3).
- **Claim.** After a file was opened and checked, the provider may keep the configured id instead of the new one. It does when the configured tracker is an Excel file with the same name and this computer has no handle for it: the new handle is stored under the configured id.
- **Release.** After a create, open or disconnect, every handle but the current tracker's is deleted.

## 4. Backend

### 4.1 Layers

| Layer | Files in `src/backends/excel/` | Knows |
| --- | --- | --- |
| Container | `zip.ts`, `xml.ts` | Zip entries and a lossless XML tree. The worker has no `DOMParser`. |
| Workbook | `workbook.ts`, `worksheet.ts`, `styles.ts`, `refs.ts` | Parts and relations, cells, formats, references in formulas. |
| Moves | `row-move.ts`, `references.ts`, `reference-mover.ts`, `compatible.ts` | Where rows go, everything that points at them, what cannot be kept. |
| Tracker | `tracker-file.ts`, `tidy.ts`, `color-rules.ts`, `dropdowns.ts`, `provision.ts` | The four tabs, and what a read puts right. |
| Backend | `backend.ts`, `provider.ts`, `local-file.ts`, `problems.ts` | One read, change and save; the reasons a file cannot be used. |

The rules of the tracker itself (statuses, conflicts, sorting, schema, settings) are the shared pure functions in `backends/ops/` that the other backends use. `TrackerFile` shows them the tabs as tables and writes their cell edits back.

### 4.2 One save

```mermaid
sequenceDiagram
  participant S as TrackerService
  participant B as ExcelBackend
  participant F as LocalFile
  S->>B: setStatus(ref, label, expected)
  B->>F: read()
  F-->>B: bytes, stamp
  Note over B: parse, check compatible, apply the op, tidy
  B->>F: write(new bytes, stamp)
  Note over F: createWritable, write the copy, compare the stamp again
  alt the file is unchanged
    F-->>B: new stamp
    B-->>S: result
  else another program saved meanwhile
    F-->>B: null, nothing written
    Note over B: start over from the new content, at most 3 times
  end
```

`createWritable` writes to a copy and Chrome swaps it in on `close`, so a failed save leaves the old file. The stamp is compared as late as possible, just before `close`. A change that conflicts with the other program's is refused by the same `expected` check as in Google Sheets, against the content just read.

### 4.3 What every read puts right

`load()` runs `tidy`: missing tabs with their seed, our colour rules, the row ranges of our dropdowns, the formatting version, the row order. The file is written only when something changed, in one save. A file that is not a tracker any more (no `Company` or `Title`) is reported, not repaired.

- **Colour rules** are conditional formats told from the user's by the marker in the formula, as in Google Sheets, over all columns and rows to the last. The user's own rules keep their place and win.
- **Dropdowns** are list validations on `Status` (single mode) and on the Category column of `Statuses`, over the filled rows of their source tab. They accept other text. A dropdown the user removed stays removed.

### 4.4 Rows that move

A sort or an insert is a `RowMove`: old row to new row. `moveRows` applies it to the cells and to everything that names a row of the tracker tab: formulas on every tab, shared formulas (written out), named ranges, conditional formats, validations, links, comments and their boxes, charts, tables, filters, pivot sources, protected ranges.

- A reference to one job follows it. A range over all jobs keeps covering all, a new one included.
- A range over some of the jobs is kept while they stay together. In a chosen file it is refused at once; in the connected tracker a save that would tear it apart is refused.
- A reference over several tabs (`Jan:Mar!D4`) with the tracker tab among them is refused, also when it does not name that tab: a row cannot move in one of the tabs only. Whole columns and the header row are kept.
- `OFFSET` counts places, not jobs: from the first row of the list it stays there; from a later job it is refused.
- What cannot be kept is an error with the thing's name: cells merged across rows, a formula that fills several rows, a pivot table or a table with a totals row on the tracker tab, a chart sheet with the name of a side tab, a digital signature, tracked changes.

### 4.5 Values

- Numbers and dates of the user's columns are shown as the cell's format shows them, close enough to recognise. `Added on` and `Updated on` are real dates.
- Nothing is calculated. A formula cell shows the saved result, and a save sets `fullCalcOnLoad`, so Excel and Google Sheets recalculate on opening.
- Text is written as inline strings: the shared string table stays as it is.

### 4.6 New tracker

`newTracker(statusMode)` builds an empty workbook and passes it through the code that opens a file, so a created and an opened tracker get the same tabs, seed, rules and dropdowns.

### 4.7 Rows with the same company and title

In Google Sheets such rows have one key and cannot be written. In a file they can (PRD §8.2), so `parseDocument` gives each a key of its own when the document asks for it (`twinKeys`): the usual key plus a hash of the row's content, with a count for equal rows. A sort does not change it. A row that another program changed is not found and the write is refused, so it never lands on the other row.

An edit changes the key, so every write returns the row's new one. The board follows it: `followTwin` on each new snapshot, and the returned key after a write. `jobKey` gives the company and title part, which decides what is a duplicate.

## 5. Reading and saving

A provider with `direct: true` changes how `TrackerService` treats the tracker. Google Sheets keeps the queue and cache of the initial HLD §7.

### 5.1 Reads

A direct tracker's stored snapshot carries `fileStamp`, the version it was read from.

| Call | Direct tracker |
| --- | --- |
| `tracker.refresh`: page opened, page shown again, Refresh | Always reads the file. |
| `tracker.check`: once a second from an open page | Reads the stamp. The same stamp: nothing happens. Another: a normal read. |
| `tracker.load`, `page.load` | The stored copy while the stamp is the same, however old; else a read. |

The popup, the board and Settings run the check (`ui/file/watch.ts`), so a change by another program shows within 2 s. The check does nothing for Google Sheets.

### 5.2 Writes

`write` runs the change on the service's one promise chain: read, apply, save. The outcome is `done` or `failed`, never `queued`. When several changes wait, only the last one re-reads the file and publishes the snapshot, so ten quick moves cost ten saves and one extra read. A change made for a tracker that was switched away meanwhile fails.

### 5.3 After a failure

- Refused because of the row (`Conflict`, `Duplicate`, `RowNotFound`): the file is read and the snapshot shows what it holds now.
- Refused because of the file: the stored copy, read again first when the file holds a newer version, gets the error and becomes read-only. It stays that way until a page is opened or shown, the user presses Refresh, or the file's stamp changes, because the same file can be read but still not written.
- A failed read of contents (password, damaged, not compatible) keeps the stamp of the bytes that were read, which comes with the error, so the same file is not read every second. A file that cannot be reached has no stamp and is tried on every check; the same failure is not published twice.

## 6. States

| Error code | Meaning | Board, Settings | Popup | Job sites |
| --- | --- | --- | --- | --- |
| `FileAccess` | Chrome wants a click | Read-only, **Allow** | Form; **Add** and **Open board** ask | Last copy, normal button, opens the board |
| `FileProblem`, `FileUnreadable`, `FilePassword`, `FileUnsupported` | The file cannot be used; the message is the reason | Read-only, reason, **Set up again** | Reason, **Set up again**, no form | Last copy, `Tracker error` |
| `FileNotHere` | Never opened on this computer | Set-up | **Set up tracker** | **Set up tracker** |

`canWrite(snapshot)` (`ui/shared/can-write.ts`) is false for an Excel tracker with any error; every control that writes asks it. `fileState(snapshot)` (`ui/file/text.ts`) gives the notice's text and kind, `trackerNoun` the word "file" or "sheet".

## 7. Set-up

The step machine starts at `storage`. Google is asked for nothing before its card is chosen; the sign-in steps are the ones of the initial HLD. The Excel steps are one flow, `ui/onboarding/storage/excel-flow.ts`:

```mermaid
stateDiagram-v2
  [*] --> storage
  storage --> newOrExisting: Excel file
  storage --> signIn: Google Sheets
  newOrExisting --> newFile: Create a new tracker
  newFile --> working: saved in the dialog
  newOrExisting --> working: file picked, inspect
  working --> newOrExisting: refused file, with the reason
  working --> confirmOpen: not a tracker yet
  working --> fileAccess: Chrome refused the change permission
  confirmOpen --> working: Use this file
  fileAccess --> working: Try again
  working --> sites: connected
  sites --> done
```

`inspect` needs read access only and writes nothing. The permission to change the file is asked just before it is opened as a tracker. Finishing with an Excel file signs out of Google when the previous tracker was a Google Sheet or the user signed in during the same set-up.

## 8. RPC, storage and permissions

| RPC | Callers | Does |
| --- | --- | --- |
| `tracker.check` | page | §5.1. |
| `tracker.inspect { type, fileId }`, `tracker.open`, `tracker.create` | page | As before; the `excel` file id must be a UUID, and `tracker.create` needs one. |
| `ui.openBoard` | page, content | Opens the board; returns nothing. |

| Key | Area | Holds |
| --- | --- | --- |
| `sh:backend` | `sync` | `{ type: "excel", fileId, fileName }` or `{ type: "google-sheets", sheetId, sheetName }` |
| `sh:files` | IndexedDB of the extension | file id → `FileSystemFileHandle` |
| `sh:snapshot` | `local` | adds `fileStamp` |

The manifest needs no new permission. No request leaves the browser for an Excel tracker: the Google client is built but never called.

## 9. Testing

- The backend contract suite runs on `ExcelBackend` over `FakeDisk` (`test/fakes/excel/file-handle.ts`), a disk whose access, failures and outside changes the test controls.
- `service/direct.test.ts` runs the real service, factory, provider and backend over `FakeDisk`.
- `e2e/excel.spec.ts` drives the built extension with real handles from the extension's private file system.
- With Excel, with Google Sheets and with Chrome's own dialogs the checks of PRD §13 are done by hand before a release.
