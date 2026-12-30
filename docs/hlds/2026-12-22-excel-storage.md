# Stillhunt: high-level design (Excel file storage)

Date: 2026-12-22. How the [Excel storage PRD](../prds/2026-12-22-excel-storage.md) is built. Extends the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md), the [board HLD](2026-12-18-board.md), the [job sites HLD](2026-12-19-job-sites.md) and the [extension points HLD](2026-12-19-extension-points.md); where they differ, this file wins. "PRD §n" and "M1"–"M15" cite the Excel storage PRD; the other files are cited by name. Code for this feature cites `excel HLD §n`. What to know before editing the code: [LLD](../llds/2026-12-22-excel-storage.md).

## 1. Overview

The Excel file is a second `BackendProvider` next to Google Sheets. The worker stays the one owner of tracker state and does all file reading and writing. Extension pages do the two things only a page can do: open the system file dialogs and ask Chrome for access.

| Capability | Where |
| --- | --- |
| Choose storage, pick or create a file (PRD §4) | Set-up: `src/ui/onboarding/excel/`, `src/platform/file-picker.ts` |
| Remember the file (PRD §7.1) | Chrome's file handle in IndexedDB: `src/platform/file-handles.ts` |
| Read, tidy, save (PRD §5) | Worker: `src/backends/excel/` |
| Keep everything that is not Stillhunt's (PRD §3) | `src/backends/excel/ooxml/`: patches the parts that change, copies the rest |
| Save at once, never queue (PRD §5) | `TrackerService` direct writes |
| File problems and withdrawn access (PRD §7) | Three error codes, one set of texts in `src/ui/file/` |
| No Google (PRD §1, M14) | Only the Google Sheets provider and the Google set-up steps call `identity` or the network |

## 2. Architecture

```mermaid
flowchart LR
  subgraph Pages["Extension pages: set-up, board, settings, popup"]
    UI["UI"]
    FA["File access: pickers, requestPermission"]
  end
  subgraph Worker["Service worker"]
    TS["TrackerService: one chain"]
    Q["Write queue"]
    F["Backend factory"]
    GS["Google Sheets provider"]
    XL["Excel provider"]
  end
  IDB[("IndexedDB: file handles")]
  File[("The .xlsx file")]
  Google["Google APIs"]
  LI["Job site script"]
  UI -- "RPC" --> TS
  UI --> FA
  FA -- "store the picked handle" --> IDB
  XL -- "read the handle" --> IDB
  TS -- "Sheets writes" --> Q
  TS --> F
  F --> GS
  F --> XL
  GS --> Google
  XL -- "getFile, createWritable" --> File
  TS -- "sh:snapshot" --> UI
  TS -- "sh:page" --> LI
```

| Context | Does for an Excel tracker | Never does |
| --- | --- | --- |
| Extension page | Opens the file dialogs, stores the handle, asks for access on a click, tells the worker once a second that a page is open | Reads or writes the file |
| Service worker | Reads, tidies and saves the file, one operation at a time; publishes the snapshot | Asks for access |
| Job site script | Shows the last good copy; its button opens the board while access is withdrawn | Sees the file, its handle or the full snapshot |

## 3. Key decisions

| # | Decision | Why | Considered and rejected |
| --- | --- | --- | --- |
| E1 | The worker does all file I/O. | One owner and one chain (initial HLD §7): a save from the popup and one from the board cannot overlap. The worker can use a stored handle while Chrome grants access (PRD §12). | *A page does the I/O:* two open pages need a lock and the job sites lose their reader when it closes. *An offscreen document:* one more context, and it cannot ask for access either. |
| E2 | The handle is kept in IndexedDB under a random id; `sh:backend` syncs `{ type: "excel", id, name }`. | `chrome.storage` and RPC carry JSON only, and a handle is not JSON. The synced id tells another computer that a tracker exists there without a handle here (PRD §7.3). | *Asking for the file at each start:* a question on every use, which PRD §3 calls a failure. *The name as the id:* two files may share it. |
| E3 | A save patches the file: only the XML parts that change are rewritten, as text. All other parts are copied as the compressed bytes they were. | What is not Stillhunt's is kept (PRD §3) by construction, also content nobody thought of. | *A spreadsheet library (SheetJS, ExcelJS):* it parses the file into its own model and writes that model; charts, comments or extensions outside the model are lost. It is also far larger than the code it replaces. |
| E4 | Own ZIP and XML code, on the browser's `CompressionStream("deflate-raw")`. | Workers have no `DOMParser`. E3 needs access to raw ZIP entries and to offsets in the XML text. `svelte` stays the only runtime dependency. | *`fflate` plus an XML parser:* solves the small half; the patching is ours in any case. |
| E5 | Every save reads the file, applies the change, and checks just before replacing it that the file is still the one it read. If not, it starts again. | A change by another program is not overwritten (M9), and a conflicting one is found by the same `expected` checks as in Sheets (board HLD §8). | *Writing from the copy in the browser:* loses the other program's change. |
| E6 | The file is replaced through Chrome's `createWritable` and `close`; any problem before `close` ends in `abort`. | Chrome writes a second file and swaps it in on `close`, so the tracker is replaced whole or not at all (PRD §3). | *Writing in place:* a crash leaves half a file. |
| E7 | Excel writes do not enter the queue. The operation runs on the service's chain and answers `done` or `failed`. | "Nothing waits to be saved later" (PRD §5). Quick changes still run in order (M10), because the chain is one. | *The queue with no retries:* stores every change twice and leaves waiting states no Excel text describes. |
| E8 | A save also tidies: the change, the sort, the colours and missing tabs go into one write. The read after it finds nothing to do. | One write per change; cloud storage uploads the file once. | *Save, then tidy on the next read:* two writes and two uploads. |
| E9 | One row map moves everything that points at a job: cells, formulas in all tabs, names, charts, comments, links, conditional formatting. Content the map cannot keep right refuses the file, whether or not a row moves now. | M8. Deciding at the first read tells the user during set-up, not weeks later at a sort. | *Never sort an Excel file:* contradicts PRD §5. *Refuse only when a row moves:* the tracker breaks at an ordinary status change. |
| E10 | The colour rules in a file use a shorter formula than in Google Sheets, with the same marker and the same meaning. | Excel refuses a formula over 8,192 characters and calls the file damaged. The Sheets formula repeats a 185-character expression per label: 5,219 characters for the seed's In progress, 9,598 for 20 labels. The file formula needs 1,175 and 1,715. | *One formula for both:* changes every Google Sheets tracker (M15). *One rule per label:* 16 or more rules in Excel's rule list. |
| E11 | Outside changes are found by comparing the file's time and size once a second while a page is open. | PRD §5 asks for 2 s. The comparison opens no content. | *`FileSystemObserver`:* what it reports for a replaced or synced file differs between systems, so it needs this check as a fallback anyway. |
| E12 | Three error codes: access withdrawn, file problem with a reason, file not on this computer. None is retryable. | They are the three states of PRD §7, and every screen can tell them apart without reading messages. | *One code per reason:* seven codes that all look the same on screen (PRD §3, "one answer"). |

## 4. The tracker in a file

### 4.1 What is read

The Excel backend turns the workbook into the same `TrackerDocument` the other backends use, so parsing, sorting, conflict rules, status changes and settings are the shared, pure `src/backends/ops/` and `src/tracker/` code.

| Tracker | In the file |
| --- | --- |
| The four tabs | By name, any case. The main tab is `Tracker`, else the first worksheet (as in Sheets). |
| Text | Shared or inline strings, rich text joined |
| Dates | Serial numbers, both of Excel's date systems |
| Category colour | The fill of the `Color` cell; theme, indexed and tinted colours resolved; none or white means no colour |
| Formula cells | The result last saved in the file, marked as formula cells (PRD §5) |
| Number and date cells in the user's columns | Shown as formatted, not editable (board HLD §8.3) |
| Our colour rules and dropdowns | Recognised by the marker formula, and by the source tab of the list |

### 4.2 Saving

```mermaid
sequenceDiagram
  participant P as Page
  participant S as TrackerService
  participant X as Excel backend
  participant F as File
  P->>S: tracker.setStatus (ref, label, expected)
  Note over S: waits for its turn on the chain
  S->>X: setStatus
  loop until saved, at most 3 times
    X->>F: queryPermission, getFile, read all bytes
    X->>X: parse, check content, apply the change
    alt conflict, row gone, content that cannot be kept
      X-->>S: error, nothing written
    end
    X->>X: sort, colours, missing tabs, patch the parts
    X->>F: createWritable, write
    X->>F: getFile again
    alt still the file that was read
      X->>F: close (swaps the new file in)
    else changed or deleted meanwhile
      X->>F: abort, start again
    end
  end
  X-->>S: result
  S->>X: load
  S-->>P: done, and the new snapshot by push
```

- **Conflicts** are the shared ones: the row is found by key, and the status or cells the page saw are compared with the file.
- **Two rows of one job** can both be changed: each has its own key, which follows the row through Stillhunt's own saves and sorts. When another program changed such a row, the change is refused (LLD §5).
- **The second `getFile`** also protects a deleted file: `createWritable` works on a missing file and `close` would bring it back.
- **A failed save** leaves the file as it was. An ordinary refusal (conflict, duplicate) is followed by a read, so the page shows what the file has. A file problem is published with the last good copy (§5.3).
- **Three attempts** that all find a changed file end as "another program is using it".

### 4.3 Tidying

Every successful read ends with the same check (PRD §5). The file is written only when the check finds something.

| Check | Out of place when |
| --- | --- |
| Tabs | `Statuses`, `Categories` or `Settings` is missing or blank |
| Order | The shared `sortOrder` returns an order |
| Colours | Our rules in the file differ from the rules for the current labels, categories and width, or `Formatting version` differs |
| Dropdowns | Ours are missing, or do not cover the current labels, categories or rows |

A file that lacks `Company` or `Title`, or that fails the content check (§4.4), is not written. Missing standard columns are added only when the user opens the file as a tracker, as in Sheets.

### 4.4 Keeping what is not Stillhunt's

A save changes only the parts in the left column; every other part is copied byte for byte.

| Part | Changed when |
| --- | --- |
| Main tab | Any change to a job; tidying |
| Side tabs | A label, setting or seed is written |
| Styles | A cell format or rule colour of ours is not there yet; entries are only added |
| Workbook, relationships, content types | A tab is added; a name points at moved rows; the recalculation mark is set |
| Other tabs, charts, comments, tables, pivot sources | They point at rows that move |

**The row map.** Sorting and adding a job become one map from old row to new row. Every reference to the main tab goes through it:

- A reference to one job follows the job.
- A range over all jobs stays over all jobs and grows with a new one.
- A formatting range over some jobs is split so that each job keeps its format.
- A formula, chart or name over some jobs, but not one and not all, has no right answer after a sort. The file is refused.
- Text inside `INDIRECT` is not followed, as in Google Sheets.

**Content that refuses a file** (PRD §4.4, `<what>`): references over some jobs, cells merged or array formulas across several jobs, data tables and references across several tabs that touch the jobs, a table with a totals row, scenarios and form controls tied to a job, a digital signature, and any part that names the main tab in a place Stillhunt does not know. Everything else is accepted, including extra tabs and columns, formulas, formats, comments, links, the user's conditional formatting, charts and pivot tables. The list with its texts is in LLD §7.

**Formulas.** Stillhunt does not calculate. When a file with formulas is written, it is marked for full recalculation on opening.

### 4.5 Colour rules and dropdowns

- **Rules:** one conditional formatting rule per `RuleSpec` (`src/tracker/colors.ts`), after the user's own. The formula takes the last label of the status cell once and looks it up in the list of the category's labels. `src/tracker/file-rules.ts` builds it; its tests hold it to `matchesSpec`, the same mirror the Sheets formula is held to. A rule too long for Excel is split into several with the same colour.
- **Dropdowns:** a list from `Statuses` (single status mode only) and from `Categories`, over exactly the rows that hold values, with typing something else allowed, as in Sheets. A validation the user put on the same cells stays.
- **`Formatting version`** has the same value as for the same tracker in Google Sheets, so a file downloaded from Sheets and one made here do not differ in it.

### 4.6 A new file

`template.ts` builds the whole workbook in memory: the four tabs, seed labels, categories with their fills, seed settings, header style, frozen header, filter, dropdowns and colour rules. It then takes the same path as any file: the first read finds nothing out of place.

## 5. File access

### 5.1 The handle

A page stores a picked handle under a new random id and passes the id to `tracker.create`, `tracker.inspect` or `tracker.open`. The worker reads the handle from IndexedDB for every operation. A finished connection removes all other handles; a disconnect removes all. Picks that led to nothing are removed at a later worker start.

**The id on two computers.** Opening a file with the name of the connected tracker keeps the id when it is the very file of this computer's handle, when the handle's file is gone (moved), or when this computer has no handle and so only the name can tell. So a second computer, a moved file, or a file picked again after Chrome withdrew access joins the tracker instead of switching every other computer. Any other file gets a new id and is a switch (PRD §7.3).

### 5.2 Permission

The worker calls `queryPermission` before each use and never asks. Pages ask with `requestPermission({ mode: "readwrite" })` in a click handler:

| Click | Then |
| --- | --- |
| **Allow** on the board or in Settings | `tracker.refresh` |
| **Add to tracker** in the popup | The draft is stored first. Granted: the job is added. Refused: the add fails and the text stays. |
| **Open board** in the popup | The board opens either way |
| Picking an existing file | Refused: the step "needs to change this file" with **Try again** and **Pick another** |

A request that is still open after a moment means that Chrome shows its own question; the notice then adds the advice on "Allow on every visit".

### 5.3 States

```mermaid
stateDiagram-v2
  [*] --> SetUp
  SetUp --> Working: create or open
  Working --> NoAccess: Chrome withdraws access
  NoAccess --> Working: Allow, or access is back
  Working --> Problem: a read or save fails
  NoAccess --> Problem: access is back, the read fails
  Problem --> Working: a later read succeeds
  Problem --> SetUp: Set up again
  Working --> NotHere: connected elsewhere
  NotHere --> Working: opened here
```

| State | Error code | Board and Settings | Popup | Job sites |
| --- | --- | --- | --- | --- |
| Working | – | Editable | Form | Last copy, `Tracker` |
| NoAccess | `FileAccess` | Read-only, last good copy, **Allow** | Form | Last copy, `Tracker`; hover text of PRD §7.1; a click opens the board |
| Problem | `FileProblem` + reason | Read-only, last good copy, the reason, **Set up again** | The reason and **Set up again** | Last copy, `Tracker error` with the reason |
| NotHere | `FileNotHere` | Set-up at Create or open, with the file name | The same line and **Set up tracker** | As without a tracker |

- "The last good copy" is the existing stale snapshot: `staleSnapshot` keeps the rows of the same tracker and carries the error.
- One function, `canWrite`, answers "are write controls shown" for all pages: false for a view-only sheet and for these three codes. The popup form is the one exception: it stays usable in NoAccess.
- A `FileProblem` from a failed **save** stays on screen until something reads the file again: Refresh, a page opening or becoming visible, or a change of the file. The once-a-second check compares, it does not clear.

## 6. Reading: when

| Trigger (PRD §5) | How |
| --- | --- |
| A page opens | `tracker.load`. For Excel the 30 s cache does not apply to pages. The popup calls it too. |
| A page becomes visible | `tracker.load` at once |
| Refresh, **Allow** | `tracker.refresh` |
| After a save | The direct write ends with a load |
| Another program changed the file | `tracker.poll` once a second from every open page. The worker compares time, size and access with those after the last attempt, also a failed one, and loads on a difference. A lock changes none of the three, so after one the poll also tries the blocked step, and loads once it works; where only a save could tell, it loads less and less often. |
| Job sites | `page.load` with its 30 s cache, as for Sheets; without access it answers with the last good copy |

Chrome slows the timers of a page in the background, after some minutes to one a minute. Nobody sees that page, and it reads as soon as it is visible. The poll also keeps the worker awake while a page is open; it ends with the last page.

## 7. Set-up

```mermaid
flowchart TD
  ST["Where should your tracker live?"]
  ST -- "Excel file" --> XC["Create or open (Excel)"]
  ST -- "Google Sheets" --> CS{"Signed in?"}
  CS -- "no" --> SI["Sign in with Google"] --> GC
  CS -- "yes" --> GC["Create or open (Google)"]
  XC -- "Create" --> NF["New tracker: status mode, file name"]
  NF -- "Choose where to save" --> W["Working"]
  XC -- "Open" --> P["System file dialog"]
  P -- "closed" --> XC
  P -- "access refused" --> NA["Needs to change this file"]
  NA -- "Try again" --> P2["Chrome asks again"] --> IN["Inspect"]
  P --> IN
  IN -- "tracker" --> W
  IN -- "no Company or Title" --> CF["Use this file?"] --> W
  IN -- "refused" --> RF["The message, Pick another"]
  GC --> G["Google steps as in the initial HLD §9"] --> W
  W --> SITES["Job sites"] --> D["Done"]
```

- **Starting points:** new user, **Switch** and **Set up again** start at the storage choice; a computer without the file starts at Create or open (Excel).
- **Back** leads from both Create or open steps, and from the sign-in, to the storage choice.
- **No Google call before Google Sheets is chosen.** The silent sign-in check runs on that click (M1, M14).
- **Progress** keeps three segments: storage and sign-in, tracker, job sites and done.
- **Switching** shows the two lines of PRD §6 and the move-from-Sheets help on the storage choice, and the line about other computers (PRD §7.3) on Create or open (Excel). Finishing a switch from Google Sheets to Excel signs out of Google. The queue question for unsaved Sheets changes stays as it is.
- **A browser without the pickers** (PRD §4.1): the Excel card is disabled with its text, and the tag moves to Google Sheets.

The Excel steps live in their own part folder with their own flow module; the controller keeps the shared steps and the step machine.

## 8. Screens

- **Links:** `sheetUrl` and `rowUrl` answer `null` for an Excel tracker, so the ten places of PRD §8.1 hide their link through the test they already make. Four of them need more than hiding: the name as plain text (1, 3), the filled **Add another** (5) and the two duplicate hints (6, 7).
- **Wording:** `src/ui/file/words.ts` holds every text of PRD §8.2 once per storage type. Components ask it with the snapshot's backend; no component compares backend types to choose a text.
- **Settings:** the Tracker section shows the storage type, for Excel also the backup line, the notes of PRD §4.5 and the hint on where the file is. **Disconnect** takes the place of the Account section.
- **File names** are shown in full and cut by CSS with the full name as the tooltip.

## 9. RPC, storage, errors, manifest

| RPC | Change |
| --- | --- |
| `tracker.create` | `fileId` for Excel |
| `tracker.inspect` | `type` next to `fileId` |
| `tracker.poll` (page) | New. "A page is open": reads the file if it or its access changed. Does nothing for Google Sheets. |
| `ui.openBoard` (page, content) | New. The job site button uses it while access is withdrawn. |

| Storage | Holds |
| --- | --- |
| IndexedDB `sh-files`, store `handles` | `{ id, handle, at }`. Visible to extension pages and the worker only. |
| `sh:backend` (sync) | The fixed shape `{ type, sheetId, sheetName }` with `type: "excel"`, the random id and the full file name. A version without Excel support reads it as "no tracker". |
| `sh:snapshot`, `sh:page` | Unchanged shapes; `error` may carry `file: { reason, what? }` |
| `sh:queue`, `sh:failed` | Never written for Excel |

`TrackerErrorInfo` gains the optional `file`. Its `message` is the finished sentence of PRD §7.2 without the time, so the job site button and the messages about failed saves show it as it is.

The manifest gets the description of PRD §10 and no new permission: the pickers and handles need none.

## 10. Source layout and import rules

| Folder | Holds |
| --- | --- |
| `src/backends/excel/` | Provider, backend, file access through a handle, tidying, content check, template |
| `src/backends/excel/ooxml/` | The file format: ZIP, XML, cells, styles, references, row map. Knows nothing about trackers. |
| `src/backends/ops/` | Also the pieces both backends share: tab titles, sort order of a document, side-tab differences |
| `src/platform/` | `file-handles.ts` (IndexedDB), `file-picker.ts` (the only place that names the pickers) |
| `src/ui/file/` | Wording, notices, access requests and the once-a-second watch, for all pages |
| `src/ui/onboarding/excel/` | The Excel set-up steps and flow |

- `src/backends/excel/` does not import `src/backends/google-sheets/` or the other way round, and `ooxml/` imports nothing from `src/` outside itself. New lint zones hold both.
- Backends do not import the platform: the entrypoint gives the provider its handle store.
- The job site script gets no new import; the bundle budget stays.

## 11. Performance

The goal is 0.5 s per save with 2,000 rows (PRD §3). Reading, scanning, moving all rows and compressing a 3.2 MB main tab with 24,000 cells takes about 90 ms in a prototype on V8; a real tracker of 2,000 rows is smaller. A save does that once, and once more for the read after it. The perf run holds the whole `setStatus` plus load to 500 ms.

## 12. Testing

| Layer | Covers |
| --- | --- |
| Unit | ZIP, XML, references, row map, number formats, colours, rule formula against `matchesSpec`; every reason and message; wording per storage type; set-up flow; popup, board and settings states |
| Contract | `runBackendContract` runs against the Excel backend with an in-memory file, so both storages follow the same rules |
| Preservation | One file per kind of foreign content: after a sort, an add and an edit, each untouched part is byte-equal and each reference points at its job; one refused file per row of LLD §7 |
| File check | After every write in the tests above: valid ZIP, well-formed XML, all relationships and styles resolve, elements in schema order |
| Service | Direct writes, order, no queue, poll, stale copies per code, id kept or new, Sheets behaviour unchanged |
| Perf | §11 |
| E2E | The built extension with replaced pickers that return files of the browser's private file system: M1–M14 through the screen and the file. The existing specs cover M15. |
| By hand | §14 |

## 13. Accepted risks

- **Editing in Excel at the same moment** can lose one side's change: between the last check and `close` there is a short gap no browser call closes. The user is told (PRD §4.2, §4.5).
- **A page closed during a save** (a fraction of a second) gets no answer. The popup keeps its draft until the save is confirmed; a card dropped at that moment is in the file or it is not, and the next opening shows which.
- **Charts cover jobs, not positions.** A chart over all jobs grows with them. A file with a chart over some of them is refused (§4.4).
- **Pictures and shapes** laid over a job's row stay where they are when the row moves; they belong to the tab, not to the cell.
- **Chrome may change** when it withdraws or restores access. The states of §5.3 do not depend on whether Chrome asks.
- **The file format is large.** What Stillhunt does not recognise and what does not name the main tab is kept as it is; the refusal list grows if a case is missing.

## 14. Checks before release

By hand, with real programs (PRD §13): Excel on Windows and on a Mac, and Google Sheets. The steps are in LLD §14. If "Allow on every visit" is not offered or does not last, the advice leaves the notes and the notice.
