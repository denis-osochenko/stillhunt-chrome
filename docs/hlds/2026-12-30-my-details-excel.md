# Storages behind one contract, and My details in an Excel tracker

Date: 2026-12-30. How a storage plugs in, how changes reach it, and how [My details](../prds/2026-12-25-my-details.md) works when the tracker is an [Excel file](../prds/2026-12-22-excel-storage.md). Extends the [my-details HLD](2026-12-25-my-details.md) and the [excel HLD](2026-12-22-excel-storage.md); where they differ, this file wins. It also replaces decision E7 of the excel HLD: changes to an Excel tracker go through the same queue as changes to a Google Sheet (D2). It extends the plug-in point of the [extension points HLD](2026-12-19-extension-points.md) §4 to errors and to the UI (D4). "Details HLD §n" and "Excel HLD §n" cite those two. Code for this feature cites `details-excel HLD §n`.

## 1. What the user gets

The same feature as with Google Sheets: the band in the popup, the section in Settings, and a `My details` tab that can be edited by hand. The differences:

| | Google Sheets | Excel file |
| --- | --- | --- |
| Texts | "your sheet" | "your file" |
| Second paragraph in Settings | "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them." | "Kept in the My details tab of your file, so anyone who can open the file can read them." |
| While Chrome withholds access, or the file has a problem | – | The popup still copies from the last good copy, without **Edit**; Settings shows the list as text |

A new Excel tracker is made with the tab and the six predefined names. A file without the tab, or with a blank one, gets it with the first change in Settings, never on a read. A tracker downloaded from Google Sheets brings its details along.

## 2. Architecture

A storage is two parts, each behind a contract: a **backend** in the worker and a **storage UI** in the pages. Everything above the contracts is written once and does not know which storage is connected. The dashed parts show where a future storage goes, here a server with an API.

### 2.1 The worker: how a change is saved

```mermaid
flowchart TB
  PAGES["Popup, board, Settings, set-up"]
  SVC["TrackerService<br/>one order for all changes, Undo, the published copy"]
  Q["One queue<br/>stores each change, retries, waits"]
  C{{"Backend contract<br/>BackendProvider and TrackerBackend"}}
  GS["Google Sheets backend"]
  XL["Excel backend"]
  API["API backend"]
  G[("Google Sheet")]
  F[(".xlsx file")]
  S[("Server")]
  PAGES -- "RPC" --> SVC --> Q --> C
  C --> GS --> G
  C --> XL --> F
  C -.-> API -.-> S
  classDef contract stroke-width:3px
  classDef future stroke-dasharray:5 5
  class C contract
  class API,S future
```

The backend contract, in words:

| Part | What a backend promises |
| --- | --- |
| **Connect** | Create a tracker, look at an existing one before it is opened, say whether the user may edit it |
| **Load** | The whole tracker in the product's own terms: jobs, labels, settings, details. Only two hints of a sheet are left, both optional: the id for a link to a row, and that a value is a formula. |
| **Change** | One method per kind of change. It is made completely or not at all, and checked against what the user saw. **Deleting an entity deletes its row**, in every storage, and Undo puts the row back (D1). How that is done is private to the backend. |
| **Fail** | Every error says one of two things: the change is **refused**, with the reason, or the storage is **unavailable**, with the way out (D4). The queue needs to know nothing else. |
| **Optional** | Notice changes made elsewhere, folders, view-only trackers. A backend leaves out what it does not have. |

One suite of contract tests runs against every backend. So the queue, Undo and the pages can rely on the contract without knowing the backend.

### 2.2 The pages: what differs on screen

```mermaid
flowchart TB
  PAGES["Popup, board, Settings, set-up<br/>shared screens, no check for a storage type"]
  C{{"Storage UI contract<br/>one entry per storage"}}
  GS["Google Sheets<br/>sign-in, sheet picker, account"]
  XL["Excel<br/>file picker, Allow, file notes"]
  API["API<br/>its own sign-in"]
  PAGES --> C
  C --> GS
  C --> XL
  C -.-> API
  classDef contract stroke-width:3px
  classDef future stroke-dasharray:5 5
  class C contract
  class API future
```

An entry holds what a storage says and does differently: its texts, its set-up steps, its block in the Tracker section, its link to the tracker and to a row (or none), and the button for each way out of a problem. An entry that lacks something is a type error.

### 2.3 Adding a storage

1. A backend folder that passes the contract tests.
2. A storage UI folder with its entry.
3. One line in the list of types, one in the worker's list of backends, one in the list of storage UIs, and a permission in the manifest if it needs one.

The service, the queue, Undo, the board, the popup and the shared parts of Settings do not change. The contract is built for the two storages that exist. A server that pushes changes, or trackers shared by several users, would still need design of their own.

### 2.4 My details in the file

The rules for reading the tab and for each change are shared by both backends (`src/tracker/details.ts`, `src/backends/ops/details-ops.ts`).

- **Reading.** The tab is read with the other side tabs, on every read of the file. A number or date typed by hand is shown as the file formats it.
- **Writing.** A change is an ordinary Excel save (Excel HLD §4.2): read the file, apply the change, check that nobody changed the file meanwhile, replace it whole. Text is written as a text cell, so `+48`, `007` and `=1+1` stay as typed. In a tab that Stillhunt makes, both columns also have the text format, so a value typed there by hand keeps its `+` or `0`.
- **Deleting and putting back a row** shifts the rows below it, and everything in the file that points at them goes along (D1).
- **Tidying** leaves this tab alone.

## 3. Decisions

**D1. Deleting an entity deletes its row.** Decided: the same in every storage, as the PRD says (§9, M8). Today only details can be deleted; the board never deletes a job.

An Excel file has no "delete row", so Stillhunt does what Excel does on that command:

| In the file | After Remove |
| --- | --- |
| The rows below, with their heights, formats and comments | Move up by one |
| Formulas, names, charts, links, rules and tables that point below the row | Follow their cells |
| A range that includes the row | Gets one row shorter |
| A formula that points at exactly this row | Shows `#REF!`, as in Excel and in Google Sheets |

The code that moves the jobs' rows when they are sorted already finds all these places. It gets a second kind of move, "one row out" or "one row in". That is simpler than a sort: no range is torn apart, so none of the refusals about "some of the jobs" apply here.

**Undo puts the whole line back**, not only what Stillhunt knows of it. Before the row is deleted, the backend hands over everything on it, and the worker keeps that in the buffer that Undo already has (Details HLD §6.2):

| | |
| --- | --- |
| **What is kept** | Every cell of the row, also the user's own columns: values, formulas, formats, comments with their replies, links, and the height of the row. Formats are kept as what they look like, not by their number in the file, because another program may renumber them. |
| **Where and how long** | In this browser only (`storage.local`, which job sites cannot read). The last five rows, for up to a day, and gone with a switch, a disconnect or a discard. The day is for a Remove that waits or whose answer is lost; the button itself goes when Settings closes. |
| **Who understands it** | Only the backend that made it. The service stores it unread, so each storage keeps what a whole line is there. |

**What cannot be followed** is refused at the Remove, not when the file is picked: content that points at this tab in a way Stillhunt does not know. The user sees "Can't remove GitHub: the file contains <what>, which Stillhunt can't keep safely. Delete the row in Excel." Everything else keeps working. Refusing the whole file for a button that may never be used would be too much.

Rejected: emptying the two cells and leaving a blank line. Less code, but the entity's row stays, and each storage would behave in its own way.

**D2. Every change goes through the one queue, and the backend only decides where it is written.** This holds for all changes, to jobs, labels and settings too, and replaces "never queued" (excel PRD §3 and §5, Excel HLD E7).

| Option | Trade-off |
| --- | --- |
| **One queue for both (recommended)** | One path to build, test and review: order, Undo, changes that build on a refused one and a worker that stops are already solved there. A change made while the file is locked or Chrome withholds access is kept and saved later. A change can wait in this browser, so the file is not always complete. |
| Excel writes directly, as built now | The file holds everything the user was told is saved. Order, Undo and refused changes need a second version for details, and a change that cannot be saved at once is lost or typed again. |

What this means:

- **Normally nothing looks different.** The change is stored, written to the file right away, and the page is told "saved" only after that.
- **What waits:** a change that meets a problem of the file or of access (locked, moved, not writable, not readable, access withdrawn). It is not counted as a try, and ends after 7 days as with Google Sheets. What is wrong with the change itself, such as a conflict or a name already in the list, is refused at once.
- **When it is saved:** when the once-a-second check of an open page finds the file or the access back, on **Allow**, Refresh, and when a Stillhunt page opens.
- **What the user sees:** the texts that exist for Google Sheets, "Not saved yet (…)" and "2 changes waiting to be saved." The board and Settings still turn read-only while the file has a problem, so only changes already on their way wait, and jobs added in the popup without access.
- **Popup without access:** when the user refuses Chrome's question, the job waits. Today the add fails and the text stays in the form.
- **Another file:** a waiting change belongs to its tracker and never reaches another file. Switch and Disconnect ask first, as with Google Sheets. **Set up again** with the same file keeps the waiting changes.
- **Removed:** `direct-write.ts` and the `queued: false` switch.

**D3. A file whose `My details` tab is something else is refused when it is picked:** the job list itself has that name, or the name belongs to a chart sheet. The same rule already holds for `Statuses`, `Categories` and `Settings`. The alternative, refusing only the first change, tells the user weeks later.

**D4. The storage type is known only inside its own two folders.** The backend contract exists and is kept. Two things go around it today, and this build closes them:

| Today | Then |
| --- | --- |
| The service keeps lists of error codes that may wait or that mean "file unusable" | The backend says it with the error: refused, or unavailable with one way out: **wait**, **sign in**, **allow**, **open it here**, **set up again**. Queue and pages act on that. |
| Eleven UI files compare the type with `"excel"` or `"google-sheets"` | The pages ask the storage UI entry. `words.ts` already works this way for texts. |

A lint rule refuses a storage type's name outside its folders and the lists of §2.3, so it stays that way.

| Option | Trade-off |
| --- | --- |
| **Close both gaps now (recommended)** | The queue change (D2) touches the same error handling anyway, and Excel's UI is not released yet. Moves working UI code, mainly set-up, without a change on screen. |
| Only the errors now, the UI with the third storage | Less to review now. Each new feature adds more type checks, and the third storage starts with a refactoring. |
| Also build a sample API backend | Would prove the contract further, but is code nobody uses. The in-memory backend of the tests already is a third implementation. |

## 4. What can go wrong

The detail changes are: a new text, a new detail, Remove, and Undo of a Remove. They share one path with each other and with the changes to jobs, labels and settings, so they share the answers unless one is named.

| Case | What the user sees | What happens to the data |
| --- | --- | --- |
| The save succeeds, its answer is lost, it is retried | As with Google Sheets: "Something went wrong. Try again.", then the list as it is in the file | A detail change is written once: the retry sees that it is made already. A retried change to a job can be reported as a conflict or a duplicate although it was saved; nothing is written twice. |
| The file is locked, moved, or Chrome withheld access | "Not saved yet" with the reason and, for access, **Allow**. The section turns to plain text and shows the list with the waiting changes. | The file is unchanged. The change waits in this browser, in order, also across a restart. |
| The change itself is refused | The reason; typed text stays; a removed detail comes back | Nothing is written. Changes that build on a refused rename are made under the name the row kept, and those that build on a refused new detail end with it. |
| Two changes overlap, or one starts before the other ended | Both outcomes, a refusal beside a later success | One after another in the order made |
| The page closes midway | Nothing more | The change is stored in the browser before the file is touched. If Chrome withdraws access with the last tab, it is saved the next time Stillhunt has access. |
| The worker stops midway | As for a lost answer | The file is replaced whole or not at all, and the next worker goes on with the queue |
| Another program changed the file, also while a change waited | The file's list. "“GitHub” is no longer in your file." when the row is gone. | The change is checked against the new content and goes to the row that has the name now. Undo puts the row back below the detail that was above it, or at its old row number when that one is gone. When the name is back with another value, Undo is refused. |

**Known limitations**

- **Can lose data.** A waiting change exists only in this browser. It is lost when the extension is removed, when the user discards it on a switch, or after 7 days. The user sees that it waits, and is told when it was dropped.
- **Can lose data.** Text typed in the last field when the browser itself is killed, and a new detail that waited and is refused because its name was added by hand meanwhile (Details HLD §15).
- **Can overwrite data.** A value that waited replaces one typed into the file by hand meanwhile, as with Google Sheets.
- When two jobs have the same company and title and Stillhunt restarted or another program changed the file while a change to one of them waited, that change can be refused, because Stillhunt cannot tell which of the two was meant.
- **Can lose data.** Editing the file in Excel at the same moment can lose one side's change (Excel HLD §13). The user is warned in set-up and in Settings.
- **Can overwrite data.** Two people who change the same value in a synced file: the later one wins.
- **Can lose data.** A row that takes more than 200,000 characters comes back with its name and value only, as with Google Sheets.
- **Can lose data.** In a Google Sheet, Undo brings back notes but not comment threads: Google does not give them to Stillhunt with the row.
- A formula that pointed at the removed row keeps `#REF!` after Undo, as with Google Sheets.
- A formula in a value is replaced by text when the value is edited in Settings, as with Google Sheets. Remove and Undo bring the formula back.

## 5. Testing

- The shared contract group for details runs on the Excel backend unchanged, also the cases that expect a deleted row.
- Deleting and putting back a row: one file per place of the table in D1, and Remove followed by Undo gives the same line as before, with a comment, a link and a format, also when the formats were renumbered in between. By hand before the release: open such a file in Excel after a Remove, and compare it with a row deleted in Excel.
- The contract suite gets a group for errors: each backend's failures are refused or unavailable, and an unavailable one wrote nothing or can be tried again safely.
- The storage UI entries: each way out has its button and text, for every storage. The existing screen tests stay as they are, which shows that nothing changed on screen.
- Unit tests for each edit in a file made by hand: moved and own columns, a formula, a date, a blank line, a chart sheet of that name. Every untouched part of the file stays byte-equal.
- Service: the queue tests run for an Excel tracker too: a locked file, withdrawn access, then both back, a restart of the worker in between, a switch, and stops after every step. The tests of the direct write go.
- Browser tests: a job added and a detail changed while access is withdrawn, saved after **Allow**. And a new Excel tracker, a value saved, copied from the popup, removed and put back.

## 6. Documents that change with the build

The excel PRD: "never queued" in §3, "Save" in §5, the popup without access in §7.1, and the texts about a failed change. The extension points HLD: §4 (errors, the storage UI). The excel HLD: E7, E12, the picture in §4.2, and the storage table in §9. Both low-level designs.
