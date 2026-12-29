# My details

Date: 2026-12-25. How the [My details PRD](../prds/2026-12-25-my-details.md) is built on top of the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md), the [board HLD](2026-12-18-board.md) and the [extension points HLD](2026-12-19-extension-points.md). Where they differ, this file wins. Module-level rules: [LLD](../llds/2026-12-25-my-details.md). Code for this feature cites `my-details HLD §n`.

## 1. Overview

| Capability | Where |
| --- | --- |
| Format of the tab: names, limits, reading rules, the list with waiting changes applied | `src/tracker/details.ts` (pure) |
| What a change means for the tab: which cell or row, refusals, retries | `src/backends/ops/detail-ops.ts` (pure, shared by both backends) |
| Reading and writing the tab in Google Sheets | `src/backends/google-sheets/details.ts`, `sheet-state.ts`, `provision.ts` |
| Queue, retry safety, Undo | `src/service/` (`tracker-service.ts`, `drain.ts`, `removed-rows.ts`) |
| The popup's band | `src/ui/popup/` |
| The Settings section | `src/ui/settings/details/` |
| Opening Settings at the section | `src/platform/app-page.ts`, `src/ui/shared/app-view.ts` |

## 2. Data flow

```mermaid
flowchart LR
  TAB["My details tab"] -- "read with the tracker" --> SW["Service worker<br/>queue, retry, Undo"]
  SW -- "cells and rows" --> TAB
  SW -- "details, waiting changes" --> SNAP[("sh:snapshot<br/>storage.local")]
  SW -- "row about to be removed" --> REM[("sh:removed<br/>storage.local")]
  SNAP --> POP["Popup band"]
  SNAP --> SET["Settings section"]
  SET -- "changeDetail, undoRemoveDetail" --> SW
  POP -- "on a click" --> CLIP["Clipboard"]
```

- The tab is read with every load of the tracker. The snapshot gains `details` (name and value, in sheet order) and `pendingDetails` (changes that are queued, or written but not read back yet). Every page shows the first with the second applied. Without `details` the tab was never read: what it holds is not known, so Settings says so and offers nothing to change, and the popup has no band.
- `sh:page`, the content script's only view, is built field by field and names neither.
- The popup reads the stored snapshot, so copying needs no network, no sign-in and no worker. It asks for a load only when the stored copy is older than this feature.

## 3. Decisions

**D1. A change names its row, never a position.** A change carries the detail's name; the row is found on a fresh read, right before the write. No row: `RowNotFound`, nothing written. Rejected: row numbers (a moved row would get another detail's value) and a conflict check on the old value (PRD §6: a change is applied to the row with that name).

**D2. The tab is read as the sheet shows it** (`FORMATTED_VALUE`), in a request of its own. A phone number or date typed into the sheet by hand is copied as the user sees it. Rejected: the raw values the other tabs use, where a date is a serial number.

**D3. Values are written as strings, in cells formatted as plain text.** Sheets then never parses `+48…`, `007` or `=…`, neither on our write nor when the user later edits the cell in the sheet.

**D4. Columns are found by the headers Name and Value,** else the first two columns. An extra column in front or between does no harm.

**D5. The removed row is stored before it is deleted.** The worker reads the whole row (values, formulas, formats, notes, extra columns), stores it under `sh:removed`, and only then deletes it. Undo sends the removal's token and the worker writes the stored row back. Rejected: Undo from name and value alone (loses the extra columns); sending the row to the page and back (a page would hand the worker raw cell data).

**D6. Retries are recognised, not guessed.** A details entry is marked `started` in the queue right before its write is sent; a try that only read, or never got a token, leaves no mark. A re-run of a started change that finds its work done ends as done (§5). Rejected: relying on `attempts`, which a stopped worker does not raise.

**D7. A first change on a missing or blank tab writes the whole tab in one batch,** with the predefined names and the change. Loads never create it, `ensureSchema` does not know it, and the set-up preview does not list it.

**D8. Later failures reach the section.** A refused change is kept in `sh:failed` as type `detail` until a Settings section has shown it, so none is lost when the page is closed or shows the board by then. The section acknowledges a refusal it hears as an answer, and shows and acknowledges those it finds. The board shows only its own. Rejected: the worker finding out whether the page still listens.

**D9. `#settings/my-details` is an address inside the Settings view.** Settings scrolls to the section, focuses its heading and puts `#settings` back, so the next Edit works again and a reload starts at the top. A page that shows set-up while a tracker is connected leaves it for the section. Rejected: a view of its own (PRD §6), and a message to the open page (nothing receives it while the page loads).

**D10. The Settings list keeps its own rows.** A row has an identity that outlives a rename and a refresh, so a field never loses its focus or its typed text. Changes to one detail are sent one after another; changes to different details do not wait for each other. While a row shows an error, nothing of that row is written.

Added to the PRD: a name over 40 or a value over 500 characters is refused under the row ("Use 40 characters or fewer.", "Use 500 characters or fewer.") instead of being cut silently. After Undo the line reads "GitHub restored."

## 4. The interface

```ts
type DetailChange =
  | { type: "editDetail"; name: string; field: "name" | "value"; text: string }
  | { type: "addDetail"; name: string; value: string }
  | { type: "removeDetail"; name: string; token: string };

"tracker.changeDetail": DetailChange -> WriteOutcome       // page only
"tracker.undoRemoveDetail": { token } -> WriteOutcome      // page only
TrackerBackend.changeDetails(op, ctx): Promise<void>       // op: a DetailChange or restoreDetail
```

`restoreDetail` is a queue operation of its own that only the worker creates. `ctx` tells the backend whether an earlier try sent the write, gives it the row that try was about to remove, and is told right before the write is sent, with the row it removes.

The row goes back relative to its neighbours: after the detail that was above it, else before the one that was below, else at its old position.

## 5. What can go wrong

The actions are: change a name, change a value, add, remove, Undo. The popup changes no data: a copy either reaches the clipboard or says it did not.

**A write succeeds but its answer is lost, and it is retried.** The section says the change is not saved yet, and the list shows it as made. The retry finds the work done and writes nothing:

| Action | The retry sees | It does |
| --- | --- | --- |
| Name | The new name there, and the old one gone or on fewer rows than before | Nothing, done |
| Value | The same value | Nothing, done |
| Add | The name there with the same value | Nothing, done |
| Remove | Fewer rows with this name than when the row was stored | Nothing, done. A second row with the same name is never taken for the first. |
| Undo | The name there with the stored value | Nothing, done |
| The first change on a tracker without the tab | The tab, with the change | As the action above |

Undo of a removal whose answer was lost withdraws the waiting removal and queues the stored row. If the removal had not reached the sheet, the row is found there and nothing is written.

**The network or Google is down, slow, or refuses.** Down, slow, rate limited or signed out: the change is kept in the queue, survives closing the browser, and runs in order later (initial HLD §7). The list and the popup already show it, and the section says when it will be saved. Undo of a removal that was never sent just withdraws it. Refused: nothing is written, the section shows the reason, the typed text stays in the field and a removed row comes back. A refusal that turns the tracker read-only leaves the reason on screen under the plain list.

**Two changes overlap.** The worker runs one change at a time, in order. In the section, a change to a detail waits for the one before it on the same detail and then uses the name that one ended with, so a value never goes to another detail after a refused rename. A new name waits for the change that gives it up. The same holds in the queue: when a waiting change is refused, those behind it that name the detail as it would have named it go to the detail under its old name, or are dropped with the same reason when there is none (a refused add). Undo waits for its removal. Copying twice quickly shows the outcome of the later click.

**The user closes the page, or the process stops, midway.** A sent change is stored before it is tried and runs without the page. Text in a field that was not left yet is saved when the page is closed or left; a name that would be refused is dropped. A stopped worker runs its queue again at the next start and recognises a change it had started. A page that gets no answer wakes the worker, reads the list and reports what became of the change. Undo ends with the page: the detail stays removed.

**The data was changed elsewhere meanwhile.**

| Meanwhile, in the sheet | What happens |
| --- | --- |
| Rows moved, columns or rows added | The change goes to the row with that name. |
| The value changed | A changed name leaves it alone; a changed value replaces it. |
| The row was renamed or removed | Nothing is written: "“GitHub” is no longer in your sheet.", and the current list. |
| The new name was added | Nothing is written: "“GitHub” is already in the list.", and the typed text stays. |
| Undo, and a row with that name and another value exists | Nothing is written: "“GitHub” is already in the list." |
| The tab was deleted | It counts as missing (PRD §4): the change is made on the predefined names, and Undo fills its detail in there. A change to an own detail finds no row and writes nothing. |

**Known limitations**

- **Can lose data:** the last writer wins on a value. A value typed in Settings replaces one changed in the sheet or in another browser since the last read, and a change that waited offline does so when it is finally sent (PRD §6).
- **Can lose data:** a second change to a detail, or a new use of its name, is lost when the page is closed while the first change has no answer yet (usually under a second). The first change is safe.
- **Can lose data:** the sheet is read right before each write, not locked. A row moved by hand in that fraction of a second can put a value, or a removal, on the wrong row (initial HLD §11 accepts the same).
- Removing or renaming a row whose name is repeated uncovers the ignored one: the next row with that name appears in the list.
- With Settings open twice, a refusal of a change made on one page also shows on the other.
- Undo does not restore what lies outside the row: a formula elsewhere that pointed at it shows `#REF!`.
- **Can lose data:** Edit leaves a set-up that is open in the page, for example one for switching to another tracker. The connected tracker stays, and a name typed for the new one is gone.

## 6. Security and privacy

- `details`, `pendingDetails` and `sh:removed` live in `storage.local`, which content scripts cannot read (initial HLD §10). No details method may be called by a content script.
- The clipboard is written on a click only, through `navigator.clipboard.writeText` in the popup. No new permission.
- `sh:removed` holds at most ten rows and is emptied on disconnect and on a switch to another tracker.

## 7. Testing

- Pure unit tests for the format, the list with waiting changes, and every row of the tables in §5.
- The backend contract suite gains a details group, run against both backends; Sheets-only tests cover the requests, formats, extra columns and formulas.
- Service tests cover the queue, lost answers, a stopped worker, and Undo in each state.
- Component tests cover the band and the section. A Playwright spec runs the built extension against the fake Sheets API with a stand-in for sign-in and the clipboard.
