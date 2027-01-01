# Any status

Date: 2026-12-31. How the [any-status PRD](../prds/2026-12-31-any-status.md) is built on top of the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md), the [board HLD](2026-12-18-board.md) and the [Excel HLD](2026-12-22-excel-storage.md). Where they differ, this file wins. "PRD §n" and "M1"–"M13" cite the any-status PRD; "§n" cites this file. Code for this feature cites `any-status HLD §n`.

## 1. Overview

Three parts change. Everything else (queue, conflict checks, sorting, colour rules, job sites) works as for any other status.

| Part | What it does | Where |
| --- | --- | --- |
| **Write** | A move or an added job can carry the category for a status that is not in the list. The backend saves both in one step. | `src/backends/ops/`, both backends, the RPCs and validators |
| **Shown schema** | The statuses a page knows: those in the tracker, plus the new ones that are still waiting to be saved | `src/ui/statuses/shown-schema.ts` (pure) |
| **Picker** | One component for finding, adding and picking a status | `src/ui/statuses/`: `StatusPicker.svelte`, `StatusCombobox.svelte`, `options.ts` (pure) |

```mermaid
flowchart LR
  PANEL["Card panel"] --> PICK["StatusPicker"]
  MENU["Card menu"] --> PICK
  FORM["Job form<br/>popup, add dialog"] --> PICK
  DRAG["New status zone"] --> NAME["Name on the card"]
  PICK -- "status, category if new" --> MOVE["Board move"]
  NAME -- "status, category" --> MOVE
  PICK -- "status, category if new" --> ADD["Add to tracker"]
  MOVE --> Q["Worker queue<br/>one entry"]
  ADD --> Q
  Q -- "one save: job and Statuses row" --> T[("Google Sheet<br/>or Excel file")]
  Q -- "snapshot with waiting changes" --> SHOWN["Shown schema"]
  SHOWN --> PICK
```

No new permission, storage key, RPC or runtime context.

## 2. Moving a job to a new status

```mermaid
sequenceDiagram
  participant B as Board
  participant W as Service worker
  participant T as Tracker
  B->>B: card moves at once, in the chosen category
  B->>W: setStatus { ref, "Phone screen", expected, newUnder "In progress" }
  W->>W: store in the queue
  W-->>B: snapshot with the waiting change
  W->>T: read
  W->>W: is the job as expected? is the status in the list?
  W->>T: one save, the job's cells, its sorted place, the Statuses row
  W->>T: reload, colour rules follow the new list
  W-->>B: done, with the status it added
  B->>B: message with Undo
```

Adding a job is the same with `insertRow`.

## 3. Main decisions

### 3.1 The category travels with the change

`setStatus` and `insertRow` get an optional `newUnder`: the category to add the status under **if the list does not have it**. The backend decides on a fresh read:

| In the tracker now | What is saved |
| --- | --- |
| The status is in the list, under any category | Only the job. The list's spelling and category count. |
| It is not, the category exists | The job and a row `status, category` |
| It is not, the category is gone | The job and a row with an empty category, which counts as "In progress" |
| The job is not as expected, or gone | Nothing |

- The page sends `newUnder` only when the tracker's own list, as last read, lacks the status. That includes a new status which is still waiting because of another job. So each waiting change can add the status itself, and the first one that succeeds does (M9). It also sends the category of a listed status that a waiting Undo may take out (§3.3), so the job does not end with a status that is in no list. One case is left, see the limitations in §5.
- A category that the user picked for a new status is always sent; the backend ignores it when the list has the status by then.
- When the job already has the status and only the list lacks it, adding it is the change of Settings' **Add label** (`addLabels`): the job stays as it is.
- For a status that was in the list and was removed in the sheet meanwhile, nothing is sent, so an ordinary move never brings a removed status back.

| Option | Trade-off |
| --- | --- |
| **One change that carries both (chosen)** | Together or not at all by construction, one entry to wait, retry, cancel and undo. Changes three existing operations. |
| `addLabels`, then `setStatus` | Nothing new in the backends. But two entries: a refused move leaves its status behind, cancelling needs two steps, and a worker that stops in between leaves half. Fails M6. |
| Write only the job, and add the status when the tracker is read next | One write, but the category has to be kept somewhere in the meantime, and until then the job is in the wrong column. |

### 3.2 A new status is appended, not written to a row number

In Google Sheets the row goes out as an append request in the same `batchUpdate` as the job. Google finds the end of the tab when it carries the request out, so two people who add a status at the same moment get two rows, and a full tab grows by itself. **Add label** in Settings uses the same request.

*Rejected:* writing to the row after the last one that was read. Two additions at once would write to the same row, and one would be lost.

In an Excel file the status and the job are parts of one save, which is refused when the file changed since it was read (Excel HLD §3, E5).

### 3.3 Undo takes back only what the move added

The answer to a move says which status it added, if any. **Undo** sends that along, and the backend empties the row in the same save as the job, if on a fresh read:

- it is the last row of `Statuses`, with the same name and category and nothing else in it, and
- no job uses the status, in any place of its history.

Otherwise only the job goes back and the status stays. Undo of a waiting move removes its one queue entry, so neither part is ever written.

| Option | Trade-off |
| --- | --- |
| **Empty the row, only while it is the last one (chosen)** | No gap in the list, no other row moves, and doing it twice does no harm. A status stays when somebody added another below it within the 8 seconds of Undo. |
| Delete the row wherever it is | Always tidy. But in Google Sheets a deletion names a position, not a content: a late or repeated request would delete somebody else's status. In Excel some files refuse a deletion, and the job's undo would fail with it. |
| Leave the status in the list | The simplest, but a typo would stay for good unless the user cleans up in the sheet. Fails M8. |

### 3.4 One place says which statuses exist

`shownSchema(snapshot, in-flight changes)` returns the tracker's schema plus the new statuses of waiting changes, minus those that a waiting Undo takes back. The board's columns and colours, the status filter, the drop zones and every picker read the schema only through it, like the details through `shownDetails` (my-details HLD §7).

The waiting changes in the snapshot carry `newUnder` for this, so a new status survives a reload and shows in the popup and in a second board tab. When a move is refused its change is gone, and the status with it, unless another waiting change has it too.

*Rejected:* the worker writing the status into the stored schema ahead of the save. A refused change would have to be taken out again, and the "copy of the tracker" would hold something the tracker does not.

### 3.5 Our own picker, on an open platform

`StatusPicker` is a text box with a list, following the ARIA combobox pattern: focus stays in the text box and the highlighted row is announced. What is listed, matched and highlighted is a pure function of the shown schema, the typed text and the current status.

- **The list is a browser popover**, so neither the panel's scrolling body nor the add dialog cuts it off. It is placed with CSS anchors, like the list of `StatusSelect`. Both are in Chrome 140, the lowest version supported.
- **Enter and Esc are taken by the picker** while its list is open: Enter does not submit the job form, and Esc does not close the panel, the dialog or the popup.
- **A new copy of the tracker** that arrives while the list is open updates the rows. The typed text stays, and so does the highlighted row while it still exists. While the user has neither typed nor moved the highlight, it follows the current status, so Enter still changes nothing when the job was changed in the sheet meanwhile. When that row is gone, the same status is highlighted if somebody added it meanwhile, and otherwise nothing: Enter never picks a row that the user did not see highlighted.
- `StatusSelect` stays for Settings (Default status, Category), where nothing is added.

| Option | Trade-off |
| --- | --- |
| **Build it (chosen)** | Fits the look, no dependency. Keyboard and screen reader behaviour is ours to get right and to test. |
| `<input>` with a `<datalist>` | The browser does the keyboard, but there are no categories, colours or "add" rows, and it looks different on each system. |
| A combobox library | Tested behaviour, but a dependency for one component. The product has none for its UI. |

### 3.6 Naming a dropped card happens on the board only

A drop on **+ New status** sends nothing. The board notes which card is being named, in which category, and the job's status at that moment, and shows the card at the top of that column whatever filters are on. Confirming the name is a move (§2) with that noted status as `expected`. If the job was changed in the sheet while the user was typing, the move is refused as a conflict instead of covering the change.

Leaving the box by mouse ends the naming with the click, or when the drag it started is over, not with the press. The end redraws the board, and until then the card under the pointer has to stay there: otherwise the click or the drag reaches another job. So a status that was typed but not confirmed has no drop zone of its own during that drag.

*Rejected:* moving the card to a placeholder status first. The placeholder would reach the sheet, and stay there if the page closed.

## 4. The job form and its draft

The form keeps the new status and its category as two fields until **Add to tracker**. The draft stores both; a draft without the category is valid and means a status from the list. The category stays with a new status until the tracker's own list has that status; being used in the sheet is not enough. A status without a category that is used in the sheet but not listed stays as it is. One that is neither listed nor used any more becomes "No status".

While the picker's list is open the popup asks for its full 600px, so the list has room below the field; without that room the list opens on the side that has more.

## 5. What can go wrong

The changes are: **a move** to a new status (panel, card menu or drag, which share everything after the pick), **adding a job** with one, and **Undo** of such a move. They share one path, so they share the answers unless one is named.

| Case | What the user sees | What happens to the data |
| --- | --- | --- |
| **The save succeeds, its answer is lost, it is retried** | Move: first the usual message, then "Wrike changed in the sheet. Showing its current status.", with the card in its new column. That message has no Undo. Added job: "A change to Stark couldn't be saved: This job is already in the tracker." Undo: the same message as a move, with the card back in its old place. The message misleads, the board is right. | Everything was saved once, the job and the status together. The retry finds the job changed, or already there, and writes nothing. |
| **Google is down, slow or signed out, or the file is locked** | The card stays in its new column with "Waiting to save". The new status is offered for other jobs. | One entry waits with both parts, also across a restart. Undo removes it, and nothing is written. After 20 tries or 7 days it is dropped, both parts, and the user is told. |
| **The change is refused** (conflict, job gone, view-only, invalid name) | The card goes back, with the reason. In the form the text stays. The new status is no longer offered, unless another waiting change has it. A refused Undo leaves the card where the move put it, with the reason. | Neither part is written. A refused Undo leaves the status in the list too. |
| **Two changes overlap, or one starts before the other ended** | Both outcomes, in the order made | Two jobs with the same new status: the first one saved adds it, the second finds it. If the first is refused, the second adds it. A second move of the same job is checked against the first; if the first is refused, so is the second, and neither status is added. Undo while another job waits for the same status: changes run in order, so the status is there for that job or is added again with it. |
| **The page closes, or the worker stops, midway** | While a dropped card is being named: the card is back where it was. In the form: the draft has the new status and its category. After a move: the card is in its new column when the board is opened again. | Before the name is confirmed nothing was sent. After that the entry is stored before the first request and the next worker goes on with it. Both parts are one request, or one file save, so there is no half. Undo is gone with the page. |
| **The tracker was changed elsewhere** | The status exists by now, perhaps under another category: the card moves there, and the message does not call it new. The chosen category is gone: the card is in In progress. | §3.1. The list's own row always wins and is never changed. |
| **Somebody uses or edits the new status before Undo** | The card goes back. The status is still offered. | Only the job is undone (§3.3). |

**Known limitations**

- **Can lose data (the typed name only).** A name that is being typed on a dropped card is lost when the page closes or is left with the browser's Back, when the user leaves the box while the name has a comma or a semicolon in it, or when the tracker can no longer be changed at that moment (access was withdrawn, the file is open elsewhere, the job or the category is gone). The job is unchanged.
- **Can overwrite data, as for every change in Google Sheets** (initial HLD §11). Between the read and the save there are some milliseconds. A row that somebody inserts in the sheet in that moment shifts the rows, and the change reaches the wrong one. For Undo this includes the emptied row of `Statuses`. Adding a status is not affected (§3.2).
- When one page undoes a move and another page gives a job the same status in the same instant, before it hears of the Undo, that job keeps the status but the list has lost it. The job shows under "In progress", and the status can be added again from the picker.
- When the job already has the status and it is only being added to the list, other jobs are offered it once it is saved, not while it waits.
- A form that is open, or a draft, with a status that somebody removes from the list meanwhile: the open form adds the job with that status and it shows under "In progress"; the draft comes back with "No status".
- After a lost answer there is no Undo for that move, and the message speaks of a change in the sheet, although the change was the user's own.
- When a move was saved but its answer was lost, and the tracker cannot be reached since, Undo takes the waiting change away and the card goes back. The sheet has the move all the same, so the card returns to the new status, without a message, when the tracker is read again.
- When a move had to wait and is saved in the few seconds before the user presses Undo, the job goes back but the status stays in the list. The board was never told that this move added it.
- When Google carries a request out only after it timed out, and the retry succeeded before that, the status can be in the list twice. The first row counts, and the board shows it once. **Can overwrite data:** such a late request still names the job's row as it was when it was sent, so if rows moved in between, it reaches the wrong one, as for every change in Google Sheets.
- In Google Sheets a job with a new status has the "In progress" colour for about a second, until the colour rules follow.

## 6. Risks

| Risk | Mitigation |
| --- | --- |
| Chrome closes the popup on Esc although the picker took the key, or the popup flickers when it grows | Tried by hand in the real popup as the first step of the build: automated tests open the popup as a page and cannot show it. If growing flickers, the popup keeps its height and the list covers the footer and the My details band. |
| The picker is worse than the browser's own dropdown for keyboard or screen reader users | The ARIA pattern is followed row by row in component tests, and checked by hand with VoiceOver before release. |
| Google counts a row with only a dropdown or a format as filled, and appends the status far below the list | Tried against the real API early (live test). The status would still be read, because empty rows are skipped. |
| Statuses pile up through typos | Matches come first, Undo takes the status back, the list can be edited in the sheet. |
| A move becomes slower with a new status | One extra step, the colour rules, only when a status was added, and after the card has moved on screen. |

## 7. Testing

| Layer | What |
| --- | --- |
| Unit, pure (most) | `options`: matching, order, highlight, exact names, no categories, names not allowed. `shown-schema`: waiting, refused, undone, two changes with one status. The operations: every row of the table in §3.1 and each condition of §3.3. Validators, drafts with and without a category. |
| Unit, controller | Board: messages, Undo in both ways, naming a dropped card (confirm, leave, cancel, job changed or gone meanwhile). Job form: new status, Clear, draft. |
| Contract, both backends and memory | Job and status saved together, neither after a conflict, one row for two changes, Undo with each reason to keep the status, names that look like formulas, numbers or dates |
| Google Sheets over the fake API | One `batchUpdate` with an append, a full tab, a missing or blank `Statuses` tab |
| Service | A waiting move with its status across a restart, two that share a status with the first one refused, cancel, a lost answer |
| Component | The picker's keys, roles and focus in the panel, menu, dialog and popup; Enter and Esc do not reach what is around it; input methods; view-only |
| E2E (few) | One new status through the panel and one through a drop, on an Excel file, checked in the file. The popup at 600px with the My details band. |
| Live, opt-in | The append and the Undo against the real Google API |
