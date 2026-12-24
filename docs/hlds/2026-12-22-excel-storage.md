# Stillhunt: high-level design (Excel file storage)

Date: 2026-12-22. How the [Excel storage PRD](../prds/2026-12-22-excel-storage.md) is built on the [initial HLD](2026-12-16-initial.md), the [board HLD](2026-12-18-board.md), the [job sites HLD](2026-12-19-job-sites.md) and the [extension points HLD](2026-12-19-extension-points.md). Where they differ, this file wins. "PRD §n" cites the Excel storage PRD, "§n" cites this file. Code for this feature cites `excel HLD §n`. Module-level details: [LLD](../llds/2026-12-22-excel-storage.md).

## 1. Overview

| Capability | Where |
| --- | --- |
| Read and patch an `.xlsx` package without losing anything in it. Knows nothing about trackers | `src/xlsx/` (new layer, pure apart from the platform's compression streams) |
| `TrackerBackend` over one local file | `src/backends/excel/` |
| File dialogs, permission requests, the stored file handle | `src/platform/file-handles.ts` |
| Saves without a queue, read-on-change, switching and disconnecting | `src/service/` |
| Storage choice, create and open, done | `src/ui/onboarding/` |
| Access and file-problem states, wording, watching the file | `src/ui/shared/`, board, popup, settings |
| Tracker button states | `src/content/page.ts` |

Google Sheets is unchanged: the same backend, queue, sign-in and wording.

## 2. Architecture

```mermaid
flowchart LR
  subgraph ext["Extension origin"]
    PAGES["Options page and popup<br/>file dialogs, permission requests,<br/>1 s file check"]
    SW["Service worker<br/>TrackerService"]
    XB["XlsxBackend<br/>table ops plus src/xlsx"]
    IDB[("IndexedDB<br/>file handle")]
    LOCAL[("storage.local<br/>snapshot")]
    SYNC[("storage.sync<br/>sh:backend")]
  end
  FILE["Job tracker.xlsx<br/>on disk"]
  CS["Content script<br/>job sites"]

  PAGES -- "put handle" --> IDB
  PAGES -- "rpc create, open, write, load, check" --> SW
  SW --> XB
  XB -- "get handle" --> IDB
  XB -- "getFile, createWritable" --> FILE
  SW -- "snapshot" --> LOCAL
  LOCAL -. "onChanged" .-> PAGES
  SW -- "page view in storage.session" --> CS
  SW -- "type, id, file name" --> SYNC
```

| Context | Responsibility |
| --- | --- |
| **Extension pages** | Everything that needs a window or a click: `showSaveFilePicker`, `showOpenFilePicker`, `requestPermission`. They store the handle in IndexedDB and then call the worker. While open they ask the worker every second whether the file changed. |
| **Service worker** | The only reader and writer of the file, on the service's one promise chain. It takes the handle from IndexedDB, asks `queryPermission`, and never asks for permission. |
| **Content script** | No file access (it runs in the site's origin). It renders the page view, which carries the file error and the time of the copy. |

The worker can use a handle a page stored: in Chromium 161 a handle from the origin private file system, put in IndexedDB by a page, answers `queryPermission`, `getFile` and `createWritable` in the worker, also after a browser restart, and an aborted writable leaves the file unchanged. A handle from a real file dialog behaves the same by the File System Access contract; PRD §12 shows the worker reading and writing one.

## 3. Approaches

**How to read and write the workbook.**

| Option | Trade-off |
| --- | --- |
| **Own patching of the OOXML package (chosen)** | Unzip, change only the XML the tracker needs, copy every other entry byte for byte. Nothing is lost by construction, and references can be moved exactly. We own a zip reader and writer, an XML parser and a formula reference rewriter. |
| ExcelJS | Rebuilds the file from its own model, which has no charts or pivot tables: they are dropped. Large. |
| SheetJS (community) | Drops styles, conditional formats and validations. |
| xlsx-populate | Keeps more XML, but is unmaintained and does not move references when rows move. |

**Where the XML is parsed.** The worker has no `DOMParser`.

| Option | Trade-off |
| --- | --- |
| **A small lossless parser of our own, in the worker (chosen)** | Keeps prefixes, attribute order and unknown markup as written. About 200 lines, tested on round trips. |
| An offscreen document with `DOMParser` | A new permission, bytes passed by messages, and a second writer of the file. |
| An XML library | A second runtime dependency to audit; DOM libraries re-serialise namespaces their own way. |

**Where file I/O runs.**

| Option | Trade-off |
| --- | --- |
| **The worker (chosen)** | One owner of tracker state, one order of saves, the same `TrackerBackend` contract, and job sites can read while access lasts. Permission requests stay in pages. |
| The page that made the change | Several writers, no order between them, and nothing reads for job sites. |

**Compression.** `CompressionStream` and `DecompressionStream` with `deflate-raw` are built in (also in the worker), so the zip code needs no library.

## 4. Key decisions

| # | Decision | Why |
| --- | --- | --- |
| E1 | Excel is a second `BackendType`, `"excel"`, with its own provider. Format semantics stay in `src/tracker` and `src/backends/ops`, and the backend passes the existing contract suite. | Conflicts, sorting and status history cannot differ between the two storages (PRD §12). |
| E2 | A backend may declare itself **immediate**: the service runs its writes at once, never queues them, and never serves a page a cached copy. | PRD §3, §5: the file is the only store. |
| E3 | A save is: check access, read the file, apply the table op and the sort, serialise, check that the file is still the one read, replace it. `createWritable` writes a swap file and swaps it in on `close`. | A save replaces the file whole or not at all. A change by another program in between is read again, not overwritten. |
| E4 | The same list of places that hold cell references is used both to decide whether a file is compatible and to rewrite references when rows move (§6). | Nothing can be accepted that a save cannot keep right. |
| E5 | Compatibility is decided from the file alone, at every read, not from the order a particular save produces. | A file that opens never turns out to be unsaveable on a later move. |
| E6 | Every file failure is one of three error codes: `FileAccess` (Chrome withdrew access), `FileNotHere` (no handle in this browser), `FileProblem` (everything else, with a plain reason). Any of them makes the tracker read-only and keeps the last good copy. | PRD §3, "one answer to every file problem". |
| E7 | The stored identity is `{ type: "excel", fileId, fileName }` in `storage.sync`; `fileId` is a random ID that keys the handle in IndexedDB. Opening a file with the same name keeps the `fileId` when this browser has no handle for it (a second computer) or the old file is gone; anything else gets a new one, which is a switch. | One tracker per profile (PRD §7.3) without two computers taking the ID from each other. |
| E8 | Files get a compact form of the colour-rule formula (§7). Google Sheets keeps its own. | Excel refuses formulas over 8,192 characters. The Sheets form of the seeded "In progress" rule is 5,219 and grows by about 220 a label. |
| E9 | Pages learn of outside changes by asking `tracker.check` every second; the worker compares the file's time and size with those of the copy it published. | Meets the 2 s of PRD §5 with the four standard handle methods of PRD §14.3. `FileSystemObserver` is not available in the worker. |
| E10 | No new manifest permission, no offscreen document, no test switch. | PRD §14.3. |

## 5. Data flow

### 5.1 A save

```mermaid
sequenceDiagram
  participant P as Page
  participant S as TrackerService
  participant B as XlsxBackend
  participant F as File
  P->>P: show the change at once (board overlay)
  P->>S: rpc tracker.setStatus
  S->>B: setStatus(ref, label, expected)
  B->>F: queryPermission, getFile
  F-->>B: bytes and stamp
  B->>B: open package, check compatibility, apply op, sort, rewrite references
  B->>F: createWritable, write
  B->>F: getFile again
  alt stamp unchanged
    B->>F: close (the swap file replaces the file)
  else changed meanwhile
    B->>F: abort, then read and apply again
  end
  S->>B: load
  S-->>P: done, snapshot published
```

Saves run one at a time in the order the calls arrive. Conflict, `RowNotFound`, `AmbiguousRow` and `Duplicate` come from the same table ops as for Google Sheets. A failed save is answered `failed`; nothing is kept to try later.

A failed save that is a file failure publishes the last good copy with the error and does **not** reload: the read that clears it is a later one (Refresh, a page opening or becoming visible, a change of the file), as PRD §7.2 says.

### 5.2 A read

A load reads the file and, when it is compatible and reads cleanly, tidies it: adds missing or blank side tabs, updates the colour rules when the formatting version is stale, and sorts the rows. All of it is one replace. When nothing is out of place the file is not written. Running a load twice never writes twice.

| Trigger (PRD §5) | How |
| --- | --- |
| A page opens | `tracker.load`; for an immediate backend it always reads the file |
| A page becomes visible | `tracker.load` |
| Refresh | `tracker.refresh` |
| After a save | the service's load |
| Another program changes the file | `tracker.check` every second from each open extension page, visible or not |
| A job site | `page.load`, with the 30 s cache and the forced-load limit of extension points HLD §9.2; the file is read only while access lasts |

### 5.3 Access

```mermaid
stateDiagram-v2
  [*] --> Editable: create or open
  Editable --> NoAccess: Chrome withdraws access
  NoAccess --> Editable: a click calls requestPermission, then refresh
  Editable --> Problem: a read or save fails
  Problem --> Editable: a later read succeeds
  Problem --> NoAccess: access withdrawn
  NoAccess --> Problem: the read after Allow fails
```

- `requestPermission` is the first asynchronous call of a click handler, so the click's user activation reaches it. Pages load the handle from IndexedDB beforehand.
- The popup asks as part of **Add to tracker** and **Open board**; the board and Settings from **Allow**. Permission belongs to the origin, so one grant serves every page and the worker.
- The worker only queries. A handle that is not granted reads as `FileAccess`.

### 5.4 Create, open, switch

- **Create:** the page opens the save dialog, stores the handle under a new ID, calls `tracker.create`. The worker builds an empty package, applies the same tidy as a load plus the chosen status mode and the seed settings, and writes it. There is one code path for the look of a new file and of a tidied one.
- **Open:** the page opens the file dialog, asks for write access, stores the handle and calls `tracker.inspect` (reads only, includes the compatibility check). `tracker.open` adds missing columns, stores the config and loads.
- **Switch** copies nothing. The config is replaced only after the new tracker is created or opened. Leaving Google Sheets also signs out of Google, in the worker. Handles other than the current one are deleted.
- **Disconnect** removes the config and the handles and gives back job-site access.

## 6. References when rows move

Stillhunt moves only rows of the main tab: it inserts a new job at row 2 and sorts the job rows. Let `L` be the last job row. A reference to an area of the main tab, rows `a` to `b`, is kept by the first rule that matches:

| Area | Kept as |
| --- | --- |
| One row | it follows that row |
| Header only (`b = 1`) | unchanged |
| Covers all job rows (`a ≤ 2` and `b ≥ max(L, 2)`), or whole columns | same start, end grown by the inserted rows |
| Entirely below the job rows (`a > L`) | shifted by the inserted rows |
| Anything else (only some of the job rows) | **cannot be kept right** |

A formula, chart series, named range, Excel table or pivot source with an area of the last kind makes the file incompatible, and the message says which one. This is stricter than Google Sheets, which lets such a range drift; it is chosen because a sorted range over some jobs has no meaning that survives the next sort.

Cell-level things (formats, comments, links, merged cells in one row, objects anchored inside one row) move with their row. Which cells a user's conditional format or validation applies to is never a reason to refuse: the cells are remapped, splitting a range when needed, and relative references in the rule keep their offset. Absolute references inside the rule follow the table above. A rule on another tab whose relative references read job rows cell by cell (`Tracker!$A2` over several rows) makes the file incompatible, since one formula cannot follow jobs that a sort scatters. Layout references (filter, print area) only ever grow. Text that a formula turns into a reference (`INDIRECT`) is not rewritten, as in Google Sheets.

A file whose job table (the first tab, when none is named `Tracker`) is named `Statuses`, `Categories` or `Settings` is incompatible too: that tab could not be added beside it. What counts as incompatible beyond references is an allow-list: an element of the main tab that Stillhunt does not know is refused by name rather than guessed at (LLD §6).

## 7. The tracker in the file

The four tabs, columns, labels, colours, order and settings are those of initial HLD §5.

- **Colour rules** are conditional formats of type *expression* carrying the same marker `N("stillhunt:v1")=0`. The file form takes the latest label out of the status chain once and looks it up in a list of labels, instead of repeating the normalised cell once per label. It uses only functions Excel and Google Sheets share. The formatting version of a file includes the form's name, so a file downloaded from Google Sheets gets the file form on first read.
- **Dropdowns** are list validations over `Statuses!$A$2:…` and `Categories!$A$2:…`, not strict.
- **Category colours** are read from the `Color` cell's fill, including theme colours with tint.
- **Text is written as text**, never as a formula, whatever it starts with.
- **Formulas** are not calculated. The last saved result is shown, the cell is read-only on the board, and the workbook is marked for full recalculation on open.

## 8. Errors and states

`TrackerSnapshot.backend` gains `"excel"` and the snapshot gains `fileStamp`. The UI's one write test, `canWrite`, is false for an Excel tracker with any error, so write controls hide without a per-control rule; the popup's form, which asks for access on submit, is the exception. `readOnly` keeps meaning a view-only Google sheet.

| Code | Board and Settings | Popup | Job sites |
| --- | --- | --- | --- |
| `FileAccess` | read-only, notice with **Allow** | the form, asks on submit | copy; button normal, hover says how old; click opens the board |
| `FileProblem` | read-only, reason, **Set up again** | message and **Set up again**, no form | copy; `Tracker error` with the reason |
| `FileNotHere` | set-up at Create or open with the file's name | the same line and **Set up tracker** | **Set up tracker** |

## 9. Security and privacy

- With an Excel tracker no code path reaches Google: the Sheets provider is not built, sign-in is checked only after the Google Sheets card is chosen.
- The file is untrusted input. The zip reader caps entry count and uncompressed size, the XML parser refuses a `DOCTYPE`, and header names stay ordinary object keys.
- IndexedDB belongs to the extension origin, so content scripts cannot reach the handle.
- The browser keeps the snapshot and the handle; `storage.sync` holds the type, the ID and the file name.

## 10. Testing

| Layer | What |
| --- | --- |
| Unit (most) | `src/xlsx`: zip and XML round trips, formula tokenizer, the rules of §6, compatibility cases one per refusal, styles and number formats. Colour formula: the file form against `matchesSpec`. |
| Contract | `XlsxBackend` passes the backend contract suite over an in-memory file handle. |
| Service and component | Immediate writes and their order, file states, check, switching; onboarding, popup, board and settings states. |
| Integration (Docker) | LibreOffice headless opens and re-saves the files Stillhunt writes, and Stillhunt reads the result: an implementation other than ours judges our output. |
| E2E (few) | The built extension with the two dialog functions replaced by ones that return origin-private-file-system handles: create, add, move, check the file's bytes, restart, withdraw access, no request to Google. |
| Performance | A save with 2,000 rows under 500 ms. |

## 11. Risks

| Risk | Position |
| --- | --- |
| Excel on Windows holds the file open | A save fails and reads as "another program is using it". To check before release (PRD §13). |
| Excel saves over a change Stillhunt made | Accepted by the PRD; the user is warned. |
| A change lands between the last stamp check and `close` | Accepted: a few milliseconds. |
| Chrome throttles the timer of a long-hidden page | Check by hand; if the 2 s is missed, run the tick in a dedicated worker of the page. |
| Chrome's own write checks on `close` add latency on real disks | Measure in the manual check; the 500 ms test covers only our part. |
| Real Excel and Google files hold markup the fixtures do not | The fixtures are hand-written; the compatibility list is not done until they are taken from files saved by Excel on Windows and Mac and downloaded from Google Sheets. Unknown content refuses the file; it does not damage it. |
| The range rule refuses files users find reasonable | The message names the formula, chart or name, so it can be fixed or widened. |
| `requestPermission` right after the open dialog may lack user activation | The refused screen's **Try again** is a fresh click. |
| A test or tool replaces the file dialogs with its own objects | Only a real `FileSystemFileHandle` can be stored and read by the worker: a test hands out origin-private-file-system handles, and patches permission methods in the page and in the worker. |
| Chrome drops the extension's IndexedDB | Reads as `FileNotHere`; opening the file again restores it. |
