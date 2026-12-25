# Stillhunt: high-level design (Excel file storage)

Date: 2026-12-22. How the [Excel storage PRD](../prds/2026-12-22-excel-storage.md) is built on top of the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md), the [board HLD](2026-12-18-board.md), the [job sites HLD](2026-12-19-job-sites.md) and the [extension points HLD](2026-12-19-extension-points.md). Where they differ, this file wins, and it also wins over the note on local files in the [extension points LLD](../llds/2026-12-19-extension-points.md) §3. "Initial §n" and "board §n" cite those HLDs; "PRD §n" and "M1"–"M15" cite the Excel storage PRD; "§n" cites this file. Code for this feature cites `excel HLD §n`. Files, interfaces and test cases: [LLD](../llds/2026-12-22-excel-storage.md).

## 1. Overview

The Excel file is a second storage backend next to Google Sheets, behind the same `BackendProvider` and `TrackerBackend` interfaces. Pages pick the file and ask Chrome for access; the service worker does every read and write of its content. Nothing is queued: a change is read, checked, applied and saved in one step, or it fails.

| Capability | Where |
| --- | --- |
| Read and write `.xlsx`, keeping everything that is not Stillhunt's | `src/backends/ooxml/` (knows the file format, not the tracker) |
| The tracker in a workbook: tables, colour rules, dropdowns, a new file | `src/backends/excel-file/` |
| One read-check-write path for a file handle, and the reasons a file fails | `src/backends/excel-file/file-store.ts` |
| Handles kept between sessions, in IndexedDB | `src/platform/file-handles.ts` |
| System file dialogs and access requests | `src/platform/file-pickers.ts` |
| Direct writes, one tracker id across computers, the synced choice of tracker | `src/service/` |
| Storage choice, new file, opening a file, refusals | `src/ui/onboarding/storage/` |
| Noticing outside changes, access notices, file problem notices, "file" wording | `src/ui/shared/file/` |
| Tracker button with withdrawn access | `src/content/page.ts` |

## 2. Architecture

No extra runtime context and no extra permission. The manifest changes only in its description.

```mermaid
flowchart LR
  subgraph ext["Extension"]
    PAGE["Extension pages<br/>set-up, Board, Settings, popup"]
    SW["Service worker<br/>TrackerService"]
    XL["excel-file backend<br/>on the ooxml engine"]
    GSB["google-sheets backend"]
    IDB[("IndexedDB<br/>file handle by tracker id")]
    LOCAL[("storage.local<br/>last good copy")]
    SYNC[("storage.sync<br/>type, id, file name")]
    CS["Content script"]
  end
  FILE[("The .xlsx file")]
  GOOGLE["Google APIs"]

  PAGE -- "file dialog in a click" --> FILE
  PAGE -- "stores the picked handle" --> IDB
  PAGE -- "RPC: create, open, load, writes" --> SW
  PAGE -. "access request in a click, change check every second" .-> FILE
  SW --> XL
  SW --> GSB
  XL -- "loads the handle" --> IDB
  XL -- "getFile, createWritable" --> FILE
  GSB --> GOOGLE
  SW -- "snapshot" --> LOCAL
  SW -- "which tracker" --> SYNC
  LOCAL -. "storage.onChanged" .-> PAGE
  CS -- "page.load, ui.openBoard" --> SW
```

| Context | Change |
| --- | --- |
| **Service worker** | Serves two providers. For a local backend it writes directly (§6), never serves a load from the 30 s cache, and follows a change of tracker made on another computer (§9). |
| **Options page** | Set-up starts with the storage choice. Board and Settings show the file states (§7, §8), hide links to the sheet and use "file" wording. A file watch runs while the page is open. |
| **Popup** | Loads the tracker when it opens. **Add to tracker** and **Open board** ask for access inside the click. Has a file problem view. |
| **Content script** | The Tracker button has one more state: withdrawn access. It never sees the file's name or a handle. |

## 3. Key decisions

| # | Decision | Why |
| --- | --- | --- |
| E1 | The worker is the only reader and writer of the file's content. Pages only pick files, ask for access and look at the file's time and size. | One owner means one order of changes (M10) and one place for the conflict check. The PRD's test (§12) and a check in Chromium 161 show that a handle stored in IndexedDB can be read and written from the worker. |
| E2 | A picked handle goes from the page to the worker through IndexedDB, under a random id. The RPC carries only the id. | RPC messages are JSON and cannot carry a handle. IndexedDB is shared by the extension's own contexts and is out of reach of a job site's page. |
| E3 | The workbook engine is our own and patches parts in place. Entries it does not change are copied byte for byte. | The PRD promises to keep charts, comments and formats (M8). See §4. |
| E4 | Before the first write to a file, every reference into the job rows is classified. A file with a reference that cannot follow its jobs is refused, whether or not the current change would break it. | A file that opens and then fails on the third move is worse than one refused at the start. See §5.3. |
| E5 | Excel writes bypass the write queue: `BackendProvider.local` marks the backend, and the service runs the change on its serial chain and returns `done` or `failed`. | PRD §3: a change to an Excel tracker is never queued. |
| E6 | A save compares the file's time and size just before it is committed, and starts again from a fresh read when they changed. | The File System Access API has no conditional write. This leaves only the moment of the commit itself (§15). |
| E7 | Two states besides "fine": withdrawn access, and every other problem. A computer without the file is a set-up state. | PRD §7. One error code each, so all pages and the content script agree. |
| E8 | The stored `sh:backend` shape stays `{ type, sheetId, sheetName }`: `sheetId` holds the random id and `sheetName` the file name. | Extension points X4: the key is shared with browsers on older versions, which read an unknown type as "no tracker". |
| E9 | Our colour rules use a shorter formula in Excel than in Google Sheets. | Excel accepts at most 8,192 characters. The Sheets formula for In progress is 5,219 characters with the seeded labels and 9,759 with ten more; Excel would call the file damaged. The Excel form is 691 characters with the seeded labels. |
| E10 | Colours, dropdowns and tabs are compared with what the file holds, not only with the stored formatting version. | The whole file is in memory, so the check is free, and it repairs what Excel or Google Sheets changed on export (M7). |

## 4. Approaches

**How to write `.xlsx`.**

| Option | Trade-off |
| --- | --- |
| **Own engine that patches parts (chosen)** | Keeps what it does not understand, because it copies it. The browser has the compression (`CompressionStream` with `deflate-raw`), so there is no runtime dependency. Costs code for zip, XML scanning, styles and references, and a rule for each kind of reference. |
| ExcelJS or SheetJS | A full object model. In a check on a workbook with a chart, a load and save with each of them dropped the drawing and the chart. About 0.9 MB each, minified. |
| A zip library plus a general XML parser | Saves the zip code only (a small part), and a parse-and-print cycle rewrites every part it touches: namespace prefixes, whitespace, unknown attributes. The worker has no `DOMParser`. |

**Who touches the file.**

| Option | Trade-off |
| --- | --- |
| **The worker (chosen)** | One writer. Job sites can read while there is access and no page is open. |
| The page that has the click | Two open pages are two writers. Job sites would have no reader. |
| An offscreen document | Another context to start and keep alive, with no ability the worker lacks. |

**How to notice outside changes.**

| Option | Trade-off |
| --- | --- |
| **Each open page checks time and size once a second (chosen)** | Within the PRD's 2 s and only `getFile` is called. Chrome slows timers in a tab that has been hidden for minutes; the page reads again as soon as it is visible. |
| `FileSystemObserver` | Exact, but outside the calls allowed by PRD §14.3. |
| The worker on a timer | A worker is stopped after 30 s without events; the shortest alarm is 30 s. |

**References that cannot be kept.**

| Option | Trade-off |
| --- | --- |
| **Refuse when the file is read (chosen)** | Predictable; the message names what it is. Refuses some files that would survive most changes. |
| Refuse only the change that breaks one | Opens more files, but an ordinary move later turns the tracker read-only. |
| Never move rows in such a file | The file would differ from every other tracker: unsorted, against PRD §5. |

The product-level alternatives (the file in Drive, the tracker in the browser, a folder permission, a companion app) are in PRD §12.

## 5. The workbook

### 5.1 Two layers

`ooxml` opens a workbook, reads and changes cells, moves rows, and writes it back. It knows nothing of companies, statuses or labels and imports nothing from the tracker. `excel-file` maps a workbook to the `TrackerDocument` that `src/backends/ops/` already works on, runs the same pure operations as the other backends, and turns their results into cell edits and a row order. Conflicts, duplicates, formula and typed cells, dates and sorting therefore behave as in Google Sheets, and the backend contract suite runs against it unchanged.

```mermaid
flowchart TB
  BE["excel-file: backend.ts"] --> OPS["ops/: insertRow, setStatus, updateCells, sortDocument"]
  BE --> DOC["excel-file: document.ts<br/>workbook to TrackerDocument, edits to workbook"]
  BE --> FMT["excel-file: tracker-format.ts<br/>colour rules, dropdowns, header"]
  BE --> FS["excel-file: file-store.ts<br/>read, check, save"]
  DOC --> WB["ooxml: workbook, sheet, styles, strings"]
  FMT --> WB
  WB --> REF["ooxml: references, row map, compatibility"]
  WB --> PKG["ooxml: zip, xml, package"]
```

### 5.2 What is kept

- A part the change does not touch keeps its compressed bytes. A part it touches is patched as text: untouched rows, cells, attributes and elements are copied as they were.
- A cell that moves takes its style, its formula, its comment and its links with it. A row takes its height and hidden state.
- Text Stillhunt writes is an inline string, so the shared string table is never rewritten. It is always text, never a formula, whatever it starts with.
- Dates are written as numbers. The cell keeps its date format if it has one, else it gets `yyyy-mm-dd`.
- The user's conditional formats keep their order and their cells. Ours are recognised by the marker in the formula (`N("stillhunt:v1")=0`), as in Google Sheets.
- Stillhunt does not calculate (PRD §5). A formula cell shows its saved result. A saved file that has formulas is marked for a full recalculation, and the calculation chain, which lists formula cells by address, is dropped; Excel builds it again.

### 5.3 References to jobs

Every change is one **row map**: the new position of each job row, plus an optional new row at its sorted place. All references into the Tracker tab, from any tab, go through it.

| Reference | What happens |
| --- | --- |
| A single cell, or cells of one row | Follows its job. |
| A range over all job rows, or whole columns | Stays, and grows by the new row, also when that row is first or last. |
| Header cells only | Stays. |
| Rows below the jobs | Moves down with an insert. |
| Conditional format, dropdown or link over some of the rows | Split into the cells its jobs move to. |
| A formula, named range, chart, pivot source, table, linked shape or picture, or form control over **some** of the job rows | Cannot follow: the file is refused. |
| A pivot table drawn on the Tracker tab | Below the jobs it moves down with an insert; level with them the file is refused. |

Also refused, because they cannot survive a move or a save: merged cells or an array formula across several job rows, a table with a total row, what-if data tables, scenarios, form controls and embedded objects on the Tracker tab, macros, a digital signature, change tracking, and any content the engine does not know that lies on the Tracker tab or names it. The LLD has the full list with its words for the message (PRD §4.4 "contains <what>").

A range with one end fixed and one not (`$A$2:$A2`) counts places rather than jobs, so it keeps its places. A range whose other end is calculated or written as a second reference (`A2:INDEX(…)`) is refused when it names a job row (LLD §5).

A reference built from text (`INDIRECT`) or from a position (`OFFSET`, `ROW`) is not tracked, as in Google Sheets.

### 5.4 Tidying

Every read of a clean file runs one pass (PRD §5, M7): sort the job rows, add missing tabs with their seed, and put our colour rules, dropdowns and formatting version in place. The pass is planned in memory first. With an empty plan nothing is written, so an unchanged file keeps its bytes and its time. The plan and the check use the same functions, so a second pass right after the first is always empty.

Missing standard **columns** are added only when the user opens or creates a tracker, as with Google Sheets.

### 5.5 A new file

Four tabs with the seed, the header style, a frozen header row, a filter over the header, the dropdowns and the colour rules, built from the same tables as a new Google Sheet. The same writer that saves trackers writes it, so a new file is by construction one that Stillhunt reads as clean and tidy. A Google Sheets tracker downloaded as Excel holds the same tabs, marker and fills and opens as a tracker (PRD §4.4).

## 6. Reading and saving

```mermaid
sequenceDiagram
  participant P as Page
  participant W as Worker (serial chain)
  participant F as File
  P->>W: tracker.setStatus(ref, label, expected)
  W->>W: load handle, check access
  W->>F: getFile, read bytes
  W->>W: parse, compatibility check, apply the change, sort, tidy
  alt conflict, duplicate or missing row
    W-->>P: failed, with the reason
  else
    W->>F: createWritable, write the whole file
    W->>F: getFile, compare time and size
    alt changed since the read
      W->>F: abort
      W->>F: read again and repeat, up to 3 times
    else unchanged
      W->>F: close
    end
    W->>F: read back
    W->>W: store the snapshot
    W-->>P: done
  end
```

- **All or nothing.** `createWritable` writes to a separate file that replaces the tracker on `close`. An error or a mismatch before that calls `abort`, and the tracker keeps its bytes. (Checked in Chromium 161: after an abort the content is unchanged.)
- **Read after every save** (PRD §5). The bytes read back are compared with the bytes written. If they are equal, the parsed workbook is reused; if another program got in between, it is parsed again and shown.
- **Order.** Loads and changes share the service's serial chain, so several quick changes run one after another, each on the result of the one before (M10).
- **Failure.** A conflict or a duplicate leads to a fresh load, so the page shows what the file holds. A file or access failure stores the matching state (§7, §8) with the last good copy. In both cases the page gets `failed`, never `queued`: the card goes back and the popup keeps its text.
- **Speed.** The goal is 0.5 s with 2,000 rows (PRD §3). A throwaway prototype on 2,000 rows by 9 columns (1.7 MB of XML) took about 80 ms in Node to compress, decompress, scan and write the sheet once. References, styles and the disk come on top, so a performance test holds a budget of 300 ms without the disk.
- **Outside changes.** The snapshot carries the file's stamp (time and size). The file watch in each open page compares it once a second and asks for a load when it differs. A page also loads when it opens and when it becomes visible.

## 7. Withdrawn access

Chrome's answer is asked before every read (`queryPermission`), never remembered. Without access the worker does not touch the file: it stores the last good copy with the code `FileAccess`.

| Where | Behaviour |
| --- | --- |
| Board, Settings | `canWrite` is false: controls that write are hidden. The notice has **Allow**, which calls `requestPermission` in the click and then loads. If the request has not settled after 0.3 s, Chrome is showing its own question, and the notice adds the advice about "Allow on every visit". |
| Popup | The form shows from the last copy. **Add to tracker** calls `requestPermission` first, then sends the job. Refused: the add fails with a message and the text stays. **Open board** asks too, and opens the board whatever the answer. |
| Job sites | The button stays in its normal state with the hover text of PRD §7.1. A click opens the board through `ui.openBoard`. |

The page loads the handle from IndexedDB when it starts, so the request is the first call of the click. `requestPermission` returns at once when access is there, so the popup calls it every time and needs no second path.

## 8. File problems

All other failures share the code `FileProblem` with a reason. The backend turns browser errors and format errors into reasons in one place; pages turn reasons into the words of PRD §7.2.

| Reason | From |
| --- | --- |
| `missing` | The file was moved, renamed or deleted. |
| `busy` | Another program holds it, or it kept changing during three tries. |
| `not-writable` | Chrome or the system refused the write: a read-only file, a full disk. |
| `not-readable`, `password` | Not a zip, or a damaged part; a workbook with a password. |
| `unsupported` | Content that can't be kept (§5.3), with its name. |
| `not-a-tracker` | The Company or Title column is gone. The PRD gives no words for it; Stillhunt says "it has no Company and Title columns". |

- The state lasts until a later read succeeds: Refresh, the page becoming visible, the file changing, or a page opening. After a failed save the page therefore does **not** load again by itself; a load that succeeds at once would clear the message before anyone reads it.
- **Set up again** opens set-up at the storage choice. The tracker stays connected until another one is opened. Opening the moved file under the same name keeps the tracker's id (§9).
- In set-up the same reasons appear as refusals with the texts of PRD §4.4, before anything is written.

## 9. Connection, computers and switching

- **Identity.** The tracker id is a random UUID made when a file is picked. The synced config is `{ excel-file, id, file name }`; the handle is only in this browser's IndexedDB. The backend always uses the stored id to find the handle.
- **Another computer** (PRD §7.3) has the config and no handle: the load fails with `FileNotHere`. The app shows set-up at Create or open with the file's name, the popup shows the same line, and job sites show **Set up tracker**. Opening a file with that name keeps the id, so the config does not change and the first computer goes on working. Any other file is another tracker, with a new id, on every computer.
- **Following a switch.** The worker listens for changes of `sh:backend` and loads when it names another tracker than the stored copy. A switch or disconnect made elsewhere shows here without a reload.
- **Handles.** Only the current tracker's handle is kept. Opening, creating and disconnecting remove the others.
- **Google.** Nothing asks for a Google token before the user presses the Google Sheets card. Finishing an Excel set-up signs out of Google if the tracker before it was a Google Sheet, or if a Google account is stored. After that no code path of an Excel tracker calls the Google client (M14).
- **Disconnect** forgets the config and the handle and gives back job-site access through the existing `tracker.disconnect` handler (job sites HLD §5).

## 10. Set-up

One controller drives both types. The storage choice is its first step; the Google steps are the existing ones, entered from the Google card.

```mermaid
stateDiagram-v2
  [*] --> storage
  [*] --> chooseFile: this computer does not have the file
  storage --> google: Google Sheets
  google --> storage: Back
  storage --> chooseFile: Excel file
  chooseFile --> storage: Back
  chooseFile --> newFile: Create a new tracker
  newFile --> newFile: dialog closed
  newFile --> sites: file chosen, tracker created
  chooseFile --> chooseFile: dialog closed
  chooseFile --> inspect: file picked
  inspect --> fileRefused: password, not readable, can't be kept
  inspect --> access: a tracker
  inspect --> confirmOpen: not a tracker yet
  confirmOpen --> access: Use this file
  access --> accessRefused: refused
  accessRefused --> access: Try again
  accessRefused --> chooseFile: Pick another
  fileRefused --> chooseFile: Pick another
  confirmOpen --> chooseFile: Pick another
  newFile --> chooseFile: Back
  access --> sites: opened
  google --> sites
  sites --> done
  done --> [*]
```

- The dialogs are looked up on `window` at the click (PRD §14.3). Without them the Excel card is disabled and Google Sheets gets the Recommended tag.
- `inspect` only reads, and reading needs no question. Change access is asked when the file is known to be usable: at once for a tracker, in the **Use this file** click for any other.
- Chrome allows `requestPermission` only shortly after a click. Whether the click that opened the file dialog still counts when the dialog closes could not be checked without a real dialog. If Chrome refuses for that reason, set-up shows the step with **Try again**, whose click always counts.

## 11. RPC, storage, manifest

| RPC | Change |
| --- | --- |
| `tracker.inspect { type, fileId }` | Carries the type. |
| `tracker.create { type, statusMode, fileId? }` | `fileId` is the id of the picked handle; required for `excel-file`, refused for `google-sheets`. |
| `tracker.open { type, fileId, name }` | `fileId` is the handle's id for `excel-file`. The name comes from the handle. |
| `ui.openBoard` | New. Callers: page and content. Opens the board; takes and returns nothing. |

| Store | Holds |
| --- | --- |
| `sh:backend` (sync) | Same shape, one more `type` value: `excel-file`. |
| `sh:snapshot` (local) | One more optional field, `fileStamp`. |
| `sh:page` (session) | Same shape. The error for a file problem holds the reason without the file's name. |
| IndexedDB `sh:files` | The handle of the current tracker, by id. |

Manifest: only the description changes (PRD §10). No permission is added, so an update shows no question to existing users.

## 12. Source layout and import rules

- `src/backends/ooxml/` imports nothing from `src/tracker`, `src/backends/ops` or the other backends. `src/backends/excel-file/` does not import `google-sheets` and the other way round. Tab titles and the choice of the main tab, which both backends need, live in `src/backends/ops/tabs.ts`.
- Backends may not import `src/platform`: the provider gets the handle store as a parameter (`ExcelFiles`).
- `src/ui/onboarding/storage/` is a part of onboarding and holds the storage choice and the Excel steps. `src/ui/shared/file/` holds what the board, Settings and the popup share.
- The content script imports none of this; its bundle grows by one button state.

## 13. Public text

The texts of PRD §10 go into `wxt.config.ts` (manifest description), `package.json`, `README.md`, `site/index.html`, `site/privacy.html` (with a new effective date) and `docs/branding.md` (one line, store name, the "sheet you own" phrases). Tests that quote these texts change with them. The store listing itself is outside the repo (release HLD).

## 14. Testing

| Layer | What |
| --- | --- |
| Unit | The engine, on small workbooks written as XML in the tests: zip, scanner, references (every row of §5.3), styles, strings. The formula mirror for E9 against `matchesSpec`. Error to reason. Set-up steps, notices, wording. |
| Contract | `runBackendContract("excel-file", …)`: the same suite as memory and Google Sheets. |
| Integration | `TrackerService` with the Excel provider and a fake handle: direct writes, order, outside change during a save, failure at each call, states and recovery. |
| E2E | The built extension with the dialogs replaced by functions that return a file in the origin private file system. M1–M14 through the screen and through the file. The existing specs cover M15. |
| Performance | 2,000 rows: one status change within the budget of §6. |
| Manual | PRD §13, with Excel on Windows and a Mac and with Google Sheets, and the checks at the end of the LLD. |

## 15. Risks

- **A write by another program at the very moment of `close`** is overwritten. The API has no lock against other programs. PRD §3 leaves simultaneous use outside its promise, and set-up and Settings say so.
- **Two files with the same name on two computers** count as one tracker if the user opens the wrong one (§9). Chrome shows no path, so Stillhunt cannot tell. The screen names the file.
- **A range that stops short.** If a user adds a job in Excel below a chart or a formula that covers the rows above, it now covers only some of the jobs, and the file is refused until the range is extended. The message names the chart or formula.
- **Excel's own reading of our files** cannot be tested here. PRD §13 is a release gate.
- **Chrome changing the popup's silent access.** Every request goes through `requestPermission`, so a question from Chrome is handled the same way. If the question closes the popup, the draft is still there when it opens again.
- **Size.** The whole file is read for each change. A workbook with large pictures costs more per save; pictures are copied, not unpacked.
