# My details

Date: 2026-12-25. How the [My details PRD](../prds/2026-12-25-my-details.md) is built on top of the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md) and the [board HLD](2026-12-18-board.md). Where they differ, this file wins. "PRD §n" cites the My details PRD; "§n" cites this file. Code for this feature cites `my-details HLD §n`.

## 1. Overview

| Capability | Where |
| --- | --- |
| The rules of a detail and of the tab: names, limits, parsing, what each change does to the list | `src/tracker/details.ts` (pure) |
| What each change does to the tab: which cells or row | `src/backends/ops/detail-ops.ts` (pure, shared by both backends) |
| The `My details` tab in Google Sheets: read, create, write one cell, delete and restore a row | `src/backends/google-sheets/details.ts` |
| Queueing, retry, Undo, failures nobody was waiting for | `src/service` |
| The band below the popup's buttons, copying | `src/ui/popup/` |
| The My details section | `src/ui/settings/details/` |

## 2. Data flow

```mermaid
flowchart LR
  SHEET[("My details tab")]
  subgraph worker["Service worker"]
    BE["Sheets backend"]
    TS["TrackerService<br/>write queue"]
  end
  SNAP[("storage.local<br/>snapshot, queue,<br/>removed rows")]
  PAGE[("storage.session<br/>sh:page")]
  POP["Popup band"]
  SET["Settings section"]
  CS["Content script"]
  CLIP["Clipboard"]

  SHEET -- "load" --> BE
  BE -- "cell or row writes" --> SHEET
  BE <--> TS
  TS -- "details, pendingDetails" --> SNAP
  TS -- "no details" --> PAGE
  SNAP -. "storage.onChanged" .-> POP
  SNAP -. "storage.onChanged" .-> SET
  SET -- "tracker.changeDetail<br/>tracker.undoRemoveDetail" --> TS
  POP -- "writeText on a click" --> CLIP
  PAGE -.-> CS
```

- **Read.** A tracker load also reads the tab, as the text the sheet shows, so a phone number typed by hand is copied as the user sees it. The parsed list goes into the snapshot as `details`: a list, `null` when the tab is missing or blank, absent when this copy never read it.
- **Show.** Popup and Settings show the same thing: the loaded list with the waiting changes applied (`shownDetails(snapshot)`). `null` shows the predefined names without values.
- **Write.** Settings sends one change per RPC. It goes through the existing write queue: stored first, then run in order, retried when Google cannot be reached.
- **Not on job sites.** `sh:page` is built field by field and gets no details, and both RPCs are for extension pages only.

## 3. Main decisions

**A change names the detail, not the row.** Every change carries the detail's name and is resolved on a fresh read of the tab right before the write (PRD §6). Rejected: row numbers (wrong as soon as a row is moved in the sheet) and the cell conflict check of the board (PRD §6 says the change goes to the row that has the name now).

**Every change is safe to repeat.** A request can succeed while its answer is lost, and the queue then runs it again. Set, add, rename, remove and restore each recognise their own result on the fresh read and write nothing the second time (§5).

**Undo restores the real row.** Remove deletes the row, so everything else in it goes too: the user's extra columns, notes, colours, formulas. The worker therefore stores the whole row in `storage.local` before it sends the delete, and Undo inserts a row at the same place with those cells. Rejected: Undo as "add the detail again" (loses the extra columns and the place) and clearing the cells instead of deleting the row (leaves holes, and the PRD says the row is removed).

**The tab is created by the first change only.** Not by `ensureSchema`, so opening or reading a tracker never adds it. The tab, the predefined names and the change are one atomic request. New trackers get the tab in the create request.

**Text cells.** Values are written as strings, never as typed input, and the Name and Value columns get the text format, so what the user types in the sheet later (`+48…`, `007`) stays text as well.

**Settings sends changes one at a time.** The page keeps its own short list: a change waits for the answer to the one before. A rename followed by a value change then always uses the name that is really in the sheet. A name and a value typed together are two changes, the value first, because it does not depend on the rename. Rejected: disabling the fields while saving (blocks typing) and sending everything at once (a refused rename would send the next value to another row with that name). A new copy of the tracker that arrives while a change is on its way is shown after its answer: only the answer tells whether a name in it is the renamed detail or somebody else's. The same rule holds in the queue: when a waiting add, rename or Undo is refused, the later changes to that name are refused with it.

**The band is part of the popup shell, not of the form.** It sits below every view and holds its own state, so copying touches neither the form nor its draft.

**A link to the section is an address, `options.html#my-details`.** The page shows Settings, moves to the section, and puts `#settings` back, so a second click on Edit is a change of address again. It also leaves a set-up screen that is still open once a tracker is connected, because an open Stillhunt page must be used.

## 4. The tab

- Row 1 is the header. `Name` and `Value` are found by header text, so the user may move them or put columns between; without such a header they are columns A and B.
- Rows without a name, and rows repeating an earlier name (ignoring case and extra spaces), do not count and are never written.
- A new detail goes to the first row below everything that has content. A column of unticked checkboxes does not count as content.
- A blank tab is a missing one. A tab with only a header is an empty list.

## 5. What can go wrong

Actions that change data: change a value, rename, add, remove, Undo. The first change on a tracker without the tab is one of these five. Copying changes nothing in the sheet or the form.

| Case | What the user sees and what happens to the data |
| --- | --- |
| **The write succeeds, its answer is lost, it is retried** | The section says the change will be saved when the tracker is reachable, and the list shows it already. The retry finds the result and writes nothing: the value is there; the new name is there and the old one gone; the added name is there with the same value; the removed row is gone; the restored row is back. Undo of such a removal cancels the retry, then restores the row if it is gone. If the first change was creating the tab, the retry finds the tab and applies the change to it. If the answer is lost between worker and page, because the worker stopped, the page asks once more, which is the same safe repeat; when that fails too, the section shows an error and keeps the typed text. |
| **Google is down, slow or refuses** | Down, slow, rate limit or signed out: the change is kept in the browser and shown in both the list and the popup, and the section says it will be saved when the tracker is reachable. Refused: nothing is written, the reason is shown, the typed text stays in the field. Refused later, when nobody was waiting: the section shows the reason, at once or the next time it is open, and the row is again the detail the sheet has; text typed in it meanwhile stays with that detail. Refused because the sheet became view-only: the section turns into plain text and says why. Undo stays offered when it fails, so the row is not lost. |
| **Two changes overlap** | Changes run one after another in the order made, in the page and in the worker. A change after a refused one on the same detail is not sent; its text goes back into its field. Undo pressed while the removal is still running waits for it. Undo is withdrawn by the next change. |
| **The page closes or the process stops midway** | A change sent to the worker is stored before it is tried and survives. Text in a field that was not left yet is sent when the page closes. If a change still waits for the one before it, Chrome asks before closing. After a removal, Undo ends with the page. If the worker stops between deleting the row and recording it, the retry finds the row gone. |
| **The data changed elsewhere meanwhile** | The change goes to the row that has the name now. No such row: nothing is written, the section says so and shows the current list. A new name that appeared in the sheet meanwhile: refused as already used. A row that moved is found by its name. Undo puts the row back below the detail it stood under, or at its old row number when that one is gone. If a detail with that name was added meanwhile, Undo writes nothing and says the name is already in the list. A retried removal does not delete a row whose value changed since the first try; it is reported instead. |

**Known limitations**

- **Can lose data:** Google Sheets has no "write only if unchanged". If someone inserts, moves or deletes rows of this tab in the fraction of a second between our read and our write, the change can hit the neighbouring row. The time is kept short (the last read is directly before the write), and before a delete the row's name is checked in that last read.
- **Can lose data:** a value change that waited offline is written over a value edited in the sheet in the meantime. That is the rule of PRD §6 applied late.
- **Can lose data:** if the page is closed in spite of Chrome's question while a change is still being saved, a second change of the same detail (its value, its name or an Undo) that waited for it is lost.
- **Can lose data:** the text of a change that waited for Google and is refused later is not kept. The section gives the reason, and the list shows what the sheet has.
- If the user closes the page, or leaves Settings, while a change is being refused, nobody is told; the list shows the unchanged detail.
- After an update from a version without this feature, the popup shows the details only after the tracker is read once. The worker does this right after the update.

## 6. Popup

- States follow the popup's view (add-page HLD §5.2): form and confirmation show the details with **Edit**, or the empty row with **Add**; sign-in and read-only show the details alone, and nothing when no detail has a value; set-up shows no band.
- One copy at a time owns the outcome: a click takes a number, and only the latest click may show its result. The outcome goes away after 2 seconds.
- The popup has one live region. A copy outcome takes it over for its 2 seconds; the form's own message returns only when it changes, so it is not read twice.
- `main` stays at most 600px: the form body gives way first, the footer and the band keep their size, and the band scrolls inside itself after three rows.

## 7. Storage and messages

| Store | Key | Content |
| --- | --- | --- |
| `chrome.storage.local` | `sh:snapshot` | also `details`, `pendingDetails`, `failedDetails` |
| `chrome.storage.local` | `sh:removedDetails` | the last rows removed in Settings, for Undo; emptied when the tracker is switched or disconnected |
| `chrome.storage.local` | `sh:failedDetails` | changes refused when nobody was waiting, until Settings has shown them |

| RPC (extension pages only) | Does |
| --- | --- |
| `tracker.changeDetail` | Queues one change: set, rename, add or remove. |
| `tracker.undoRemoveDetail { id }` | Cancels the removal if it still waits, and restores the row if it may have been deleted. |

No new permission: writing to the clipboard on a click needs none in an extension page.
