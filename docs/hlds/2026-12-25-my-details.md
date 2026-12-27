# My details

Date: 2026-12-25. How the [my-details PRD](../prds/2026-12-25-my-details.md) is built on top of the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md) and the [board HLD](2026-12-18-board.md). Where they differ, this file wins. Code for this feature cites `my-details HLD §n`.

## 1. Overview

| Part | What it does | Where |
| --- | --- | --- |
| Format | The tab's name and columns, the predefined names, limits, reading, and applying a change to a list in memory. Pure. | `src/tracker/details.ts` |
| Write plan | Turns one change and a fresh copy of the tab into one step: a cell, a new last row, a row out, a row back. Pure, shared by both backends. | `src/backends/ops/details-ops.ts` |
| Google Sheets | Reads the tab with the others, turns a step into one `batchUpdate`, creates the tab. | `src/backends/google-sheets/details.ts` |
| Service | One write, `changeDetails`, through the existing queue. The snapshot carries the details and the changes still waiting. Keeps what a later change needs of an earlier one: a removed row, a refusal. | `src/service/`, `detail-changes.ts` |
| Popup band | Buttons, copying, the 2-second outcome. | `src/ui/popup/DetailsBand.svelte`, `details.svelte.ts` |
| Settings section | The editable list, Undo, messages. | `src/ui/settings/details/` |
| Link to the section | `#settings/my-details` | `src/platform/app-page.ts`, `src/ui/app/App.svelte` |

## 2. Data flow

```mermaid
flowchart LR
  SEC["Settings section"] -- "rpc tracker.changeDetails" --> SW["Service worker<br/>queue, one write at a time"]
  SW -- "fresh read, then one batchUpdate" --> TAB[("My details tab")]
  SW -- "details, pendingDetails, failed" --> SNAP[("storage.local<br/>sh:snapshot")]
  SW -- "removed and renamed rows, refusals" --> NOTES[("storage.local<br/>sh:detail-notes")]
  SNAP -. "onChanged" .-> SEC
  SNAP -. "read, onChanged" .-> POP["Popup band"]
  POP -- "writeText on click" --> CLIP["Clipboard"]
  POP -- "Edit, Add: #settings/my-details" --> SEC
  SW -- "rows and colours only" --> PAGE[("storage.session<br/>sh:page")]
  PAGE -.-> CS["Content script"]
```

The popup never talks to Google: it copies from the stored snapshot, so copying works offline and after a lapsed sign-in. The content script's view (`sh:page`) is built field by field and has no details in it.

## 3. Approaches

| Approach | Trade-off | |
| --- | --- | --- |
| **One change at a time, found by name.** The page sends "rename GitHub to Git"; the worker re-reads the tab, finds the row, and writes one cell or one row. | Needs a small vocabulary of changes. A change always lands on the row that has the name now, and nothing else in the tab is touched. | **Chosen** |
| Send the whole list and write the difference, as the Statuses and Settings tabs do. | Less code. A list from a page that is a minute old would undo what was changed in the sheet meanwhile, and rewriting rows loses extra columns. | Rejected |
| Address rows by row number. | Exact while nobody moves rows; writes to the wrong detail when somebody does. | Rejected |

## 4. Decisions

1. **One operation, five changes.** `changeDetails` takes `add`, `rename`, `setValue`, `remove` or `restore`. It is one queue entry, one RPC method (extension pages only) and one backend method. It uses the existing queue, so ordering, retries, view-only trackers and the switch to another tracker behave as for every other write.
2. **Every change is safe to run twice.** Adding a name that is there with the same value, repeating a rename that was written, setting a value it already has, and restoring a row that is back are all "done" without a write. This is what makes a retry after a lost answer harmless. A rename or a removal frees a name that another row may have, a lower one or one added meanwhile. So the worker notes in the browser what the row looks like **before** it writes, and a repeat recognises by that note that it has been done, apart from the case in limitation 2. Without such a note, or when the row with the new name does not match it, a rename whose row is gone is refused: that a row has the new name does not show that it is the renamed one.
3. **The columns are found by their headings**, Name and Value, in any order. Without such a heading the first two columns count. Row 1 is always the heading row.
4. **Hand-typed numbers and dates read as the sheet shows them.** The tab is read with the other tabs in the same request. Only when a name or value is not text is it read once more as displayed. If that second read fails, the whole read fails and the last good copy stays: a wrong phone number is worse than an old one.
5. **A value is copied with every character it has in the sheet**, also spaces typed by hand at its ends. Settings trims what is typed there. A value of spaces only counts as empty.
6. **The tab is created with plain-text cells**, so a `+48…` or `0048…` typed by hand in the sheet also stays as typed. Stillhunt itself always writes text cells.
7. **Remove deletes the row; Undo inserts it again** below the detail that was above it, with its extra columns, formats and notes. The worker reads the row's exact cells and stores them in the browser (`sh:detail-notes`) **before** it deletes the row; Undo names the removal, and the worker puts back what it stored. So Undo also works when the removal ran later, when its answer was lost, and when the page is closed right after Undo; and a repeated removal sees that its row is already gone. Cells go back under their own headings, also when the columns were moved meanwhile. The stored row is deleted by Undo, by a disconnect and at the next browser start, and only the newest 20 notes are kept. A disconnect also ends the Undo offer. This is the one place where Stillhunt deletes a row; the row belongs to a list the user edits in Stillhunt, never to the jobs. Rejected: handing the row to the page with the answer, because the page does not always get one; keeping it in the sheet, where it would stay visible to everybody the sheet is shared with.
8. **Settings shows waiting changes, the popup shows saved ones.** `pendingDetails` in the snapshot lists the changes that are queued or being written; the section applies them to its list, also after a reload of the page. The popup copies only what is known to be in the sheet. The line under the list is about the last change, and says "saved" only when the snapshot shows the change in the sheet: a waiting change may also be refused or discarded.
9. **The section sends one change at a time.** A value typed right after a rename waits for the rename's answer, so it cannot reach another row that has the new name. If the page closes meanwhile, everything typed is sent at once, in order. A change also names the waiting rename or add that its row got its name from (`follows`). When that one is refused, the worker applies the change to the name the row still has, or refuses it too when the row was never added or is gone.
10. **A copy from before this feature has no details.** Settings says that they show after the next read, and the popup asks the worker for a read once and shows no band until it arrives.
11. **The section has an address, `#settings/my-details`.** It goes through the existing "focus the open page or open one", so no message between pages is needed. The page scrolls, focuses the heading and turns the address back into `#settings`, so a reload opens at the top and Edit works again. If the open page is showing the end of set-up or a switch of tracker while a tracker is connected, Edit leaves it for Settings.
12. **Copying uses `navigator.clipboard.writeText` only.** In an extension page a click is enough; no permission and no fallback. A refusal is shown as "Couldn't copy".
13. **The list lives as long as the page, not as long as the section.** Going to the board and back keeps the Undo offer and typed text. While the section is not on the page, and when the page closes, the worker is told that nobody waits for the answers (`tracker.unattend`); it then records a refusal like that of any waiting change, and the board or the next page tells it.

## 5. What can go wrong

| Case | What the user sees | Their data |
| --- | --- | --- |
| **The write succeeds, its answer is lost** | "Not saved yet (…). It will be saved when the tracker is reachable again." The change stays in the list and is tried again. | Nothing is written twice (§4.2). A repeated removal finds that its row is gone and ends quietly; Undo puts the exact row back (§4.7). |
| **Offline, or Google slow or limiting requests** | The same message under the list. Copying in the popup goes on working. | The change waits in the browser's queue, up to 20 tries or 7 days, and is written in order. The message goes away when it is saved. |
| **Google refuses** (view-only, no access) | "Could not save: …" under the list, or on the board when the user went there meanwhile; the typed text stays in the field. When the file turned out view-only, the section becomes plain text. | Nothing is written. |
| **A waiting change is refused later** | "Could not save GitHub: …" in the section, or as a message on the board, whichever is open first. | The sheet's value stays. A value typed after a refused rename goes to the row under its old name; one typed after a refused add, or after a rename whose row is gone, is dropped (§4.9). |
| **Two changes overlap** | The line shows the result of the last one; a failure of an earlier one is told too. | The section sends them one by one (§4.9), and the worker runs those of all pages one by one, each on a fresh read. |
| **Two copies overlap in the popup** | Only the outcome of the last click shows; its 2 seconds start again. | The clipboard holds the last one. |
| **The page closes midway** | Nothing more. | A field that was still being edited is sent if it is valid; waiting changes are sent too. A name that is empty or taken is dropped. A refusal is told on the next page (§4.13). Undo ends with the page, by design. |
| **The popup closes, or the worker stops, midway** | A copy is done or not done; it writes nothing else. | A change is stored in the queue before the first request, and the next worker finishes it. The section says that it waits, and keeps its Undo. |
| **The sheet was changed meanwhile** | The change goes to the row that has the name now. A gone row: "“GitHub” is no longer in your sheet." and the current list, also for a rename when another row has the new name. A name added there meanwhile: "“GitHub” is already in the list." | A value changed on both sides ends as the one saved last. Other rows and columns are untouched. |
| **The tab was deleted meanwhile** | A change to a predefined name creates the tab again. For another name: "… is no longer in your sheet." | The deleted values are not written back. |

**Known limitations**

1. **Can lose data:** when the answer to a removal is lost and somebody adds the same name to the sheet before the repeat, the repeat removes that row.
2. **Can lose data:** the answer to a rename is lost, and before the repeat somebody adds the old name to the sheet again and also edits the renamed row. The repeat cannot tell the rows apart, so a value typed after the rename overwrites the value of the added row. In the opposite case, the rename was not written and somebody adds a row with the new name, the value goes to that row only when both rows hold nothing but a name, so nothing is lost. When only the renamed row was edited before the repeat, the rename is told as "“GitHub” is no longer in your sheet." although it was written, and a value typed after it has to be typed again.
3. A column that is deleted from the sheet between a removal and its Undo does not come back; its cell of the removed row is dropped.
4. **Can damage data:** Google has no "write only if unchanged". If somebody inserts, moves or deletes rows of the tab in the fraction of a second between the read and the write, the change lands on a neighbouring row. All of Stillhunt's writes share this.
5. **Can lose data:** a value that is a formula in the sheet shows and copies its result. Editing it in Settings replaces the formula with text.
6. A merged cell or a chart on a removed row is not brought back by Undo.
7. When a removed name also stands in a lower, ignored row, that row counts from then on and shows in the list.

## 6. Testing

Unit tests for the format, the write plan, the service, the popup controller and the section. The write plan's results are checked on both backends by the shared contract suite, the Google one against the fake Sheets API. End-to-end specs run the built extension with its requests to Google answered by the same fake API, and stand-ins for the sign-in token and the clipboard; the extension itself has no switch for tests.
