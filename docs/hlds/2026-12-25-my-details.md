# My details

Date: 2026-12-28. How the [my-details PRD](../prds/2026-12-25-my-details.md) is built on top of the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md), the [board HLD](2026-12-18-board.md) and the [extension points HLD](2026-12-19-extension-points.md). Where they differ, this file wins. "Initial §n", "add-page §n" and "board §n" cite those HLDs; "PRD §n" cites the my-details PRD; "§n" cites this file. Code for this feature cites `my-details HLD §n`. Module-level details: [LLD](../llds/2026-12-25-my-details.md).

## 1. Overview

| Capability | Where |
| --- | --- |
| The `My details` tab format: title, header, predefined names, limits, read rules, messages | `src/tracker/details.ts` (pure) |
| The five changes to the tab (rename, set a value, add, remove, restore) as one pure function | `src/backends/ops/detail-ops.ts` |
| Reading the tab and writing a change, for both backends; the tab in a new tracker | `src/backends/memory.ts`, `src/backends/google-sheets/` |
| Details in the snapshot; one write RPC, `tracker.changeDetails` | `src/service/` |
| The pine band in the popup: copy buttons, outcome, Edit and Add | `src/ui/popup/` |
| Writing the clipboard | `src/platform/clipboard.ts` |
| The My details section of Settings: rows that save on leave, remove with Undo | `src/ui/settings/details/` |
| Opening Settings at a section | `src/platform/app-page.ts`, `src/ui/shared/app-view.ts`, `src/ui/app/App.svelte` |

## 2. Architecture

No new runtime context, storage key or permission. Details travel the path every tracker value already takes: the worker reads them from the sheet into the snapshot, extension pages render the snapshot, and a change goes back as a queued write (initial §7).

```mermaid
flowchart LR
  subgraph ext["Extension"]
    POP["Popup<br/>details band, copy"]
    APP["Options page<br/>Settings: My details section"]
    CS["Content script<br/>job site page"]
    SW["Service worker<br/>TrackerService, write queue"]
    STORE[("chrome.storage.local<br/>sh:snapshot with details")]
    SESS[("chrome.storage.session<br/>sh:page, no details")]
  end
  GS["Google Sheets API<br/>My details tab"]
  CLIP["System clipboard"]

  STORE -. "storage.onChanged" .-> POP
  STORE -. "storage.onChanged" .-> APP
  POP -- "navigator.clipboard.writeText on a click" --> CLIP
  POP -- "openAppPage settings, section my-details" --> APP
  APP -- "rpc tracker.changeDetails, tracker.cancelPending" --> SW
  SW -- "writes snapshot" --> STORE
  SW -- "writes page view" --> SESS
  SESS -. "storage.onChanged" .-> CS
  SW -- "values read, batchUpdate" --> GS
```

| Context | Change |
| --- | --- |
| **Service worker** | Loads read the `My details` tab into `TrackerSnapshot.details` (§5). The write op `changeDetails` and its RPC (§6, §7). A new tracker is created with the tab. |
| **Popup** | A band below the footer with one copy button per detail that has a value (§8). It reads the snapshot only and never calls a details RPC. |
| **Options page** | The My details section, right after Appearance (§9). The page can be opened scrolled to a section (§9.4). |
| **Content script** | No change. `toPageSnapshot` copies named fields only, so details never reach `sh:page` or a `page.load` answer (§10). |

## 3. Approaches

The PRD fixes where details live (a tab of their own) and where they show (a band below the popup's buttons), with the rejected alternatives in PRD §11. The choices below are about how that is built.

**How a change reaches the sheet.**

| Option | Trade-off |
| --- | --- |
| **One semantic write op through the write queue, addressed by name (chosen)** | The backend re-reads the tab right before it writes and finds the row by its name, so a row moved in the sheet is still hit and a missing one is refused (PRD §6). The change inherits validation, persistence, ordered retry, the read-only switch and the reload after a drain (initial §7). One op with a `kind` instead of five keeps the backend interface, the RPC table and the validators to one new entry each. |
| The page sends cell positions (`row 5, column B`) | "That one cell" is trivial, but the position comes from a copy that can be minutes old: a row moved or removed in the sheet meanwhile makes the write land on another detail. |
| The page sends the whole list and the worker rewrites the tab | Simple, but it overwrites rows and columns the extension must leave alone (PRD §4), and a hand edit made meanwhile is lost. |

**How a value changed in the sheet meanwhile is treated.**

| Option | Trade-off |
| --- | --- |
| **The change is applied to the row that has the name now; no check of the old value (chosen)** | What PRD §6 and M12 ask. A value typed in the sheet into the same cell since the last read is replaced without a notice (§13, limitation 3). |
| Send the value the page last saw and refuse on a difference, as the board does (initial §3) | No silent overwrite, but the PRD defines no message or flow for it, and a refused save on a one-line field costs more than it protects. |

**Values that are not text in the sheet** (a number or a date typed by hand into a cell the extension did not write).

| Option | Trade-off |
| --- | --- |
| **Read what the sheet shows for such cells, with one more read only when the tab holds any (chosen)** | A hand-typed date is copied as the user sees it, not as a serial number. No cost for a tab that holds text only, which is every tab the extension wrote. Same approach as the board's typed cells (board §8.3). |
| Read every load with the display rendering | One more request on every load for the same result in the common case. |
| Use the raw value | Free, but a date becomes a number such as `46381`. |

**Where the copy outcome lives.**

| Option | Trade-off |
| --- | --- |
| **A small controller in the popup, announced through the popup's existing live region (chosen)** | Every outcome of the popup is announced in one place (add-page LLD §6). The visible words in the heading row are hidden from assistive technology, so the outcome is read once. |
| A `role="status"` of its own inside the band | Simpler markup, but a second place that announces outcomes, against PRD §7. |

**Clipboard call.**

| Option | Trade-off |
| --- | --- |
| **`navigator.clipboard.writeText` only, looked up at the click (chosen)** | Works in an extension page on a click without a permission (PRD §5.2). A refusal is a real failure and is shown as one. |
| Fall back to `document.execCommand("copy")` when it refuses | A deprecated call that can report success on a hidden text field after the real one failed; the outcome line could then lie. |

**Addressing the section from the popup.**

| Option | Trade-off |
| --- | --- |
| **A section part in the hash, `options.html#settings/my-details`, consumed by the page (chosen)** | An open page gets it as a hash change, so nothing reloads (board §5.3). After scrolling, the page puts `#settings` back, so the address stays the documented one and a second click on Edit works again. |
| A query parameter | Changing the query reloads an open page and loses its state. |
| A flag in storage that the page picks up | A second channel beside the address, with its own clean-up and race. |

## 4. Key decisions

**Details are tracker data, not schema.** They sit in `TrackerSnapshot.details`, beside `rows`. They are not part of `TrackerSchema`, the formatting version or the sort, so editing them never triggers a formatting pass.

**The tab is optional and never added by a read.** `ensureSchema`, open, load and the formatting pass do not know the tab. Only two things create it: creating a tracker, and the first `changeDetails` on a tracker whose tab is missing or completely blank. Until then the read answers with the six predefined names without values, so every UI shows the same list whether or not the tab exists.

**A row is addressed by its name on a fresh read.** Names compare through `fold` (initial LLD §3): case and extra spaces do not matter. The first row with the name is the detail; later rows with the same name are ignored on read and never targeted.

**Every name and value the extension writes in this tab is text.** A cell is written as a string value with the number format `TEXT`. A leading `+` or `0` stays, `=1+1` is not a formula, and a later hand edit of that cell stays text as well.

**One request per change.** Each change is one atomic `batchUpdate` (or none when nothing differs): one cell for a rename or a value, one row for an add, one row deletion for a remove, one row insertion with its cells for a restore. Creating the tab and writing the first change share one batch, so a failure never leaves a tab without the change or a change without the tab.

**Remove deletes the sheet row; Undo is a second write.** The removal answers with the row as it was deleted: its name, value, place and the cells it held in other columns. Undo sends that back, so it restores what the sheet had, not what the page last read. The cells of other columns are read whole just before the row is deleted (what was typed, a formula included, the format, rich text, the note and the validation rule) and written back the same, so PRD §4 holds for them too. When that read fails, the removal fails like any change and nothing is deleted. Rejected: keeping their shown text, which turns a number into text and a formula into its result. A removal that is still waiting is first cancelled in the queue (board §8.2); the restore that follows writes nothing when the row never left the sheet.

**The popup does not load the tracker to show details.** It shows the stored snapshot, like the rest of the popup (add-page §2). This is what makes the last good copy usable after the sign-in lapsed and offline. A copy stored before this feature has no details yet; the popup treats it as a list without values until the next read (§8).

## 5. Data model

```ts
// src/tracker/details.ts
interface Detail {
  name: string; // trimmed text of column A
  value: string; // trimmed text of column B; "" = not set
  row: number; // 1-based sheet row, header = 1; a hint for Undo only
}

type DetailChange =
  | { kind: "rename"; name: string; to: string }
  | { kind: "setValue"; name: string; value: string }
  | { kind: "add"; name: string; value: string }
  | { kind: "remove"; name: string }
  | ({ kind: "restore" } & RemovedDetail);

/** A row as a remove deleted it; a restore puts exactly this back. */
interface RemovedDetail {
  name: string;
  value: string; // as the cell held it: not trimmed, any length, line breaks kept
  row: number; // the 1-based sheet row it had; 0 = unknown
  after: string | null; // the name of the detail listed before it; null = it was the first
  extra?: ExtraCell[]; // its cells from column C on
  others?: number; // rows with the same name that stayed in the tab; absent = none
}

/** A cell of the user's own columns. */
interface ExtraCell {
  value: Cell;
  source?: Record<string, unknown>; // the whole cell as its backend stores it; written back instead of `value`
}

/** What a change answers: after a remove, the row as deleted. */
interface DetailResult {
  removed?: RemovedDetail;
}

// TrackerSnapshot and LoadResult gain:
details?: Detail[]; // in sheet order; absent in a copy stored before this feature and when nothing is connected
```

**The tab.** Title `My details`, found like the other side tabs (any case, surrounding spaces ignored). Row 1 is the header `Name | Value` and is never read as a detail. Column A is the name and column B the value, by position. Columns from C on belong to the user.

**Reading** (`parseDetails`, pure):

| In the tab | Result |
| --- | --- |
| No tab, or every cell empty | The six predefined names, in order, without values, as rows 2 to 7 |
| Only the header row | No details |
| A row whose column A is empty | Ignored |
| A row whose name repeats an earlier one (through `fold`) | Ignored |
| A cell that holds a number, a date or a boolean | The text the sheet shows for it |

**Limits** apply to what the user enters (a rename, a value, a new detail), not to what the extension reads or puts back with Undo: a name is 1 to 40 characters after trimming and unique through `fold`; a value is at most 500 characters after trimming and holds no line break. A longer or multi-line value typed in the sheet is read and copied as it is, and a removed row of that kind is restored as it was.

## 6. Reading and writing the tab

`TrackerBackend` gains one method, `changeDetails(change): Promise<DetailResult>`, and `load()` returns `details`. Both backends run the same pure function, `changeDetails(table, change)` in `src/backends/ops/detail-ops.ts`, on the tab as freshly read. It returns the tab after the change and the list of edits to write, so the stored tab and the written cells cannot disagree (initial §6).

| Change | Target | What is written | Refused |
| --- | --- | --- | --- |
| `rename` | The first row named `name` | Column A of that row | No such row: `DetailNotFound`. Another row is named `to`: `DetailExists` |
| `setValue` | The first row named `name` | Column B of that row | No such row: `DetailNotFound` |
| `add` | None | Name and value in the row after the last row that holds anything | A row has the name: `DetailExists` |
| `remove` | The first row named `name` | That sheet row is deleted; the answer carries the row as deleted | No such row: `DetailNotFound` |
| `restore` | None | A row is inserted at its place and gets the name and the value as text, and `extra` as it was | More rows have the name than `others`: `DetailExists` |

- **Nothing to write.** A rename or value equal to what the cell holds writes nothing and succeeds.
- **Refusals** write nothing. `DetailNotFound` carries the text "“GitHub” is no longer in your sheet." and `DetailExists` "“GitHub” is already in the list." (the name as the list spells it). Neither is retried.
- **A missing or blank tab.** The function first takes the predefined table (header and six names) as the tab, applies the change to it, and returns edits that write the whole resulting table. The Sheets backend puts `addSheet` and the header style in front of them when the tab does not exist. A target that is not one of the predefined names is `DetailNotFound`, and the tab is not created.
- **Restoring.** A removal on a tab where the name was repeated leaves the repeated row behind, and it becomes the detail. `others` counts those rows, so the restore knows the name is expected: it is refused only when more rows have the name than that, so a restore that runs twice is refused the second time.
- **The place of a restored row.** `row` is the sheet row the detail had and `after` the name of the detail listed before it (`null` for the first), both as the removal found them. The row goes back to `row` when the detail named `after` (or the header) is still above it with no other detail between them, which is always the case when the tab did not change. Otherwise it goes directly below the detail named `after`, and at the end of the tab when that one is gone.
- **Reads on the Sheets backend.** A load adds the tab to its one `values:batchGet`. A change reads the list of tabs, always fresh so that a tab renamed since is never written to, and this tab only. Cells that are not text are resolved with one `FORMATTED_VALUE` read of the tab, made only when such cells exist, in loads and in changes alike, so a name is matched as the page saw it. A remove also reads the whole cells of its row (§4). While the cached metadata lists no `My details` tab, the metadata is read fresh, so a tab the user added by hand is found on the next load at the cost of one request per load for trackers without the tab.
- **Create.** `spreadsheets.create` carries a fifth tab, `My details`, with the styled, frozen header and the six predefined names as text cells.

```mermaid
sequenceDiagram
  participant U as Settings section
  participant W as TrackerService
  participant Q as Write queue
  participant G as Sheets API
  U->>W: rpc tracker.changeDetails (setValue GitHub)
  W->>Q: persist entry
  W->>G: read the My details tab
  G-->>W: rows
  Note over W: find the row named GitHub, else DetailNotFound
  W->>G: batchUpdate, one text cell
  G-->>W: ok
  W->>Q: remove entry
  W->>G: load
  W-->>U: done
  Note over U: "GitHub saved." and the new snapshot
```

## 7. Service and RPC

- `loadNow` copies `details` from the load into the snapshot. A failed load keeps the previous copy's details when it is of the same tracker, like the rows (initial §7); the empty snapshot of a disconnected tracker has none.
- `WriteOp` gains `{ type: "changeDetails"; change: DetailChange }`. It runs through the queue like `setSetting`: persisted before the first attempt, retried in order on `Offline`, `RateLimited` and `AuthExpired`, refused at once with `ReadOnly` on a view-only tracker, and followed by one reload.
- A details write is not a row write: it is counted in `pendingWrites` and `waitingWrites` but is not listed in `snapshot.pending` or `snapshot.failed` (board §8.4).

| RPC | Params | Result | Callers |
| --- | --- | --- | --- |
| `tracker.changeDetails` | `{ change: DetailChange }` | `WriteOutcome` whose `result` is a `DetailResult` | page |
| `tracker.cancelPending` | `{ id }` (unchanged) | `"cancelled" \| "notFound"` | page |

The validator checks shapes and generous size caps; the pure function enforces the PRD's limits and answers `SchemaInvalid` with its own text. Two error codes are added to `src/errors.ts`, both with queue behaviour `fail`: `DetailNotFound` and `DetailExists`.

## 8. The popup band

`bandOf(snapshot)` (pure, `src/ui/popup/details-band.ts`) decides what the band shows. It looks at the connection, not at the popup's view, so the confirmation view after an add gets the same band as the form (PRD §5.3).

| Snapshot | Band |
| --- | --- |
| None, or nothing connected | Not shown |
| `error.code === "AuthExpired"`, or `!canWrite(snapshot)` | The details that have a value, without **Edit**; not shown when none has one |
| Otherwise, some detail has a value | Those details and **Edit** |
| Otherwise (no detail has a value, or `details` is absent in a copy stored before this feature) | The hint row with **Add** |

- `DetailsBand.svelte` is the last child of the popup's `main`, after the form or the confirmation, so it is last in the tab order and stays in view while the form body scrolls (add-page LLD §6). It uses the `--sh-bar-*` tokens only, so it is the same in both themes.
- **Copying.** A click calls `PopupServices.copyText(value)`, which is `navigator.clipboard.writeText` looked up at that moment. The copier (`createCopier`, a rune controller) keeps one outcome, `{ name, ok }`, for 2 seconds; a later click replaces it and restarts the time, and an answer that arrives after a later click is dropped. The button and the heading row render the outcome; the words also go to the popup's visually hidden `role="status"` region, and leave it with the outcome. The region then stays empty until the form has something new to say, so an older form message is not read again. Nothing in the job form, its draft or the snapshot is touched.
- **Edit** and **Add** call `openAppPage("settings", { section: "my-details" })` and close the popup, like the popup's other links (board §10).

## 9. The Settings section

### 9.1 Rows

`DetailsSection.svelte` renders an editor, `createDetailsEditor` (a rune controller in `src/ui/settings/details/`, unit-tested without components). The editor keeps one row per detail: the saved name and value (what the sheet holds, or will hold once waiting changes are written), the text in the two fields, and the row's error.

- **A new successful load replaces the rows** (a new `loadedAt` or another tracker), matched by saved name so a row keeps its identity and focus. A field whose text differs from its saved text keeps the typed text. Only a load the editor has not used yet replaces them, never the mere end of a wait: after a change is answered the rows keep what was saved until such a load arrives, also when the reload after the write failed. Loads do not replace the rows while a change of the section is unanswered, or after one was answered `queued` while the snapshot still counts pending writes. Nothing else replaces them: a row whose removal failed or was undone is put back by the editor itself, so the other rows keep their waiting changes.
- **A copy stored before this feature** has no details; the section then shows the predefined names without values until a load answers (PRD §4).
- **A change is sent at once, unless it depends on an unanswered one.** The worker stores a change in its queue as soon as it receives it and writes the entries in that order, so a change that was sent is written even when the page is closed. A change waits in the page only for an unanswered change of the same row, and a new name also for an unanswered change of another row that has that name in the page or in the sheet. It is built when its turn comes, from the row's saved name at that moment, so a value typed right after a rename is sent to the new name. Rejected: one chain for the whole section, because without a network every edit after the first would exist only in the page for as long as the first attempt takes; sending the second change of a row without waiting, because a rename or an add refused by the sheet would make it land on another detail.
- **Leaving a field or pressing Enter** saves it when its text differs from the saved text. Before anything is sent the name is checked in the page: empty gives "Give this detail a name.", a name another row has gives "“GitHub” is already in the list." The error shows under the row, nothing is sent and the typed text stays.
- **A new row** is local until it has a name; then one `add` writes it. A new row left with neither name nor value is dropped.
- **Read-only tracker.** `canWrite(snapshot)` false renders names and values as text, "Not set" for an empty value, and no control (add-page LLD rule 1). The status and alert lines stay, so the refusal that turned the tracker view-only is still shown.

### 9.2 Outcomes

| Outcome of a change | The section |
| --- | --- |
| `done` | Status line "GitHub saved." (the name after the change); for a remove "GitHub removed." with **Undo**; for an Undo "GitHub restored." |
| `queued` | Status line with the text every section uses: "Not saved yet (…). It will be saved when the tracker is reachable again." The row shows the change. After a remove, **Undo** is offered. |
| `failed` with `DetailExists` on a rename or an add | The message under that row; the typed text stays |
| `failed` with `DetailNotFound`, or `DetailExists` on the Undo of a confirmed removal | The message alone in the section's alert line; the reload that follows every drain shows the current list |
| `failed` with `DetailExists` on the Undo of a removal that was still waiting | The row never left the sheet: "GitHub restored." |
| `failed`, anything else | Alert line "Could not save: …" with the reason; the typed text stays; a removed row comes back; after an Undo the offer stays |
| No answer from the worker (the call itself fails) | The outcome is unknown, because the change may already be stored in the queue. Alert line with the reason; the typed text stays; a row being removed stays out and **Undo** is offered, as for a waiting removal without a queue entry to cancel. The next load shows what the sheet holds. |

### 9.3 Remove and Undo

The row leaves the list at once and keyboard focus moves to **Undo**. Undo is offered until the next change in the section, another tracker, or the end of the page.

- **A confirmed removal** (`done`) is undone with the row its answer carried.
- **A waiting removal** (`queued`) may or may not have reached Google: a request that timed out is answered `queued` although Google may have applied it. Undo therefore cancels the queue entry, whatever that answers, and then sends a restore built from the page's copy. The restore finds the row still in the sheet and is refused with `DetailExists`, which the section reads as restored, or finds it gone and puts it back.

```mermaid
stateDiagram-v2
  [*] --> Listed
  Listed --> Removing: Remove, the row leaves the list
  Removing --> Removed: done, the answer is the row as deleted
  Removing --> Waiting: queued, the answer keeps the queue id
  Removing --> Listed: failed, the row comes back
  Removed --> Restoring: Undo, restore what the sheet had
  Waiting --> Restoring: Undo, cancelPending, then restore what the page had
  Restoring --> Listed: done, queued, or the row never left the sheet
  Restoring --> Removed: failed, the reason is shown
  Removed --> [*]: next change or page closed
  Waiting --> [*]: next change or page closed
```

### 9.4 Opening Settings at the section

- `openAppPage(view, { section })` appends the section to the hash: `options.html#settings/my-details`. An open page gets a hash change; a new tab starts with it.
- `viewOfHash` reads the part before `/`, and `sectionOfHash` the part after it. `App.svelte` hands the section to `Settings.svelte`; the My details section scrolls its heading to just below the sticky header and focuses it (`tabindex="-1"`). The shell then replaces the address with `#settings` through `history.replaceState`, so no history entry is added and the next Edit click is a hash change again.
- A section named in the hash while set-up shows is ignored.

## 10. Privacy boundary

- Details exist in three places: the sheet, `sh:snapshot` in `chrome.storage.local` (trusted contexts only, initial §10), and the memory of the popup and the options page. Disconnecting or switching the tracker replaces the snapshot, and with it the details.
- `toPageSnapshot` builds the page view from named fields. A test pins that neither `sh:page` nor the `page.load` answer carries `details`, and an e2e check reads `sh:page` from the content script's world.
- `tracker.changeDetails` is page-only, so a content script cannot call it (extension points §6).
- The clipboard is written in exactly one place, `src/platform/clipboard.ts`, called only from the click handler. Nothing reads it.
- `insertRow` and the job draft take no details: the band holds no form field and shares no state with the job form.
- The manifest is unchanged. `test/guards/manifest.test.ts` already pins the permission list.

## 11. Storage, errors, manifest

| Item | Change |
| --- | --- |
| `sh:snapshot` | Gains `details`. `STORAGE_VERSION` stays 1: an older copy without the field is valid. |
| `sh:queue` | Entries may hold the `changeDetails` op. |
| `sh:backend` | Unchanged, so a tracker connected before this feature keeps working (PRD §13.3). |
| Error codes | `DetailNotFound`, `DetailExists`: not retryable; their messages pass through `describeError`. |
| Manifest | Unchanged. |

## 12. Source layout and import rules

```text
src/tracker/details.ts                       format, read rules, limits, messages, Detail, DetailChange, RemovedDetail, DetailResult
src/backends/ops/detail-ops.ts               changeDetails (pure), restore place
src/backends/google-sheets/detail-requests.ts  text cells, row insert and delete, the tab in a new tracker
src/backends/google-sheets/details-tab.ts    one change as one batchUpdate
src/platform/clipboard.ts                    copyText
src/ui/popup/                                details-band.ts (bandOf), copier.svelte.ts, DetailsBand.svelte
src/ui/settings/details/                     DetailsSection.svelte, DetailRow.svelte, editor.svelte.ts, detail-text.ts
src/ui/settings/shared/outcome.ts            describeOutcome, shared by the sections and details parts
```

- `src/ui/settings/sections/` is at the folder cap (source layout LLD §1), so the section is a part of its own. It imports `src/ui/kit`, `src/ui/shared`, the feature's `shared/`, `src/tracker` and the service contract, never `src/ui/popup` and never the `sections` part.
- `src/ui/popup` imports `src/tracker/details` and the service contract for the band, never `src/ui/settings` (add-page §10).
- No new lint zone: both folders fall under the existing `src/ui` rules.

## 13. What can go wrong

The actions that change data: **a name or value changed**, **a detail added**, **a detail removed**, **Undo** (a restore; for a waiting removal the queue entry is cancelled first), **the first change on a tracker without the tab** (any of the four, plus the tab), **creating a tracker**, and **copying** (changes the clipboard only). Unless a row says otherwise, the four section changes behave the same.

### 13.1 A write succeeds but its answer is lost, and it is retried

| Action | What happens |
| --- | --- |
| Any section change | The Sheets client never repeats a `batchUpdate` (initial §6.1). The change is answered `queued`, the section says "Not saved yet…", and the entry stays in the queue. The reload at the end of that drain, when it succeeds, already shows the sheet with the change in it. At the next retry trigger the entry runs again on a fresh read: a value finds the same text and writes nothing; a rename or a remove finds no row with the old name and is refused; an add finds the name and is refused; a restore finds one row more with the name than it expects and is refused. Nobody waits for that answer, so nothing is shown, and no row is written twice. The only wrong thing the user sees is "Not saved yet" for a change that was saved. Exception: limitation 1. |
| Remove, its answer lost, then Undo | The row may be gone from the sheet while the section says "Not saved yet". Undo cancels the waiting entry and sends a restore, which puts the row back from the page's copy when it is gone (limitation 6) and writes nothing when it is still there. |
| First change on a tracker without the tab | The same: on the second run the tab exists and holds the change. The tab cannot be added twice, because the run reads the tab list first. |
| Undo of a waiting removal | `cancelPending` is a message to the worker, not a request to Google, and the restore follows whatever it answers. The restore is a section change like the others: when its own answer is lost, the retry is refused because the row is there. |
| Creating a tracker | Unchanged (initial §7): the tab is part of the one `spreadsheets.create`, so it cannot be half made. |
| Copying | No request and no retry. |

### 13.2 The network or an outside service is down, slow, or refuses the request

| Action | What happens |
| --- | --- |
| Any section change, Google unreachable, rate-limited, or signed out | `queued`: the status line says it will be saved when the tracker is reachable, the row shows the change, and the entry is retried in order at every retry trigger (initial §7). After 20 sent attempts or 7 days it is dropped and counted in the Tracker section. See limitation 4 for a waiting change that fails for good. |
| Any section change, slow | The field stays editable. Changes of other rows are sent at once and the worker writes them in order; a later change of the same row waits for the answer (§9.1, limitation 12). |
| Any section change, refused with 403 | The worker checks access once (add-page §4.2). View-only: the change fails with "This spreadsheet is view-only.", the snapshot turns read-only and the section becomes plain text. Otherwise the reason is shown and the typed text stays. |
| Any section change, refused with another error | "Could not save: …". A batch is atomic, so nothing was written; the typed text stays and a removed row comes back. |
| Remove, then Undo while Google is unreachable | Undo cancels the removal in the queue and the row is back in the list. The restore that follows waits like any change ("Not saved yet…"). Once Google is reachable it finds the row in the sheet and writes nothing, or puts it back if the removal had reached Google after all. |
| Undo (restore) while Google is unreachable | `queued` like any change; the row is back in the list and is written when the tracker is reachable. |
| Load fails | The last good copy's details stay in the snapshot, in Settings and in the popup. |
| Copying | Needs no network. If the browser refuses the clipboard write, the band says "Couldn't copy LinkedIn" and nothing else changes. |
| Edit / Add in the popup | Needs no network. |

### 13.3 Two changes overlap, or a second one starts before the first has finished

| Action | What happens |
| --- | --- |
| Two changes to one row, or a name that an unanswered change of another row still has | The second waits for the first one's answer and is built then, from the row's name at that moment (§9.1). |
| Changes to different rows | Both are sent at once. The worker's queue writes them one after the other, in the order they were made. |
| Another change while an Undo is unanswered, and the Undo then fails | The offer to undo stays, because the row is still gone. |
| A change after one that was refused | The row keeps its saved name and value, so the next change addresses the row as the sheet has it. The refused text stays in its field with the error. |
| A change after one that is waiting (`queued`) | The row's saved name and value already hold the waiting change, so the next one is addressed to the new name and waits behind it. The queue keeps the order, so both land. If the first fails for good later, the second is refused too (limitation 4). |
| Remove right after a change still in flight | The removal waits its turn and then removes the row under its current name. |
| A load arrives while a change is unanswered | The rows are not replaced until the answer is in (§9.1), so a row just removed or renamed does not flip back for a moment. |
| Undo clicked before the removal is answered | Undo waits for that answer, then proceeds as §9.3 says. |
| Two Settings pages, or two browsers | Every change is applied on its own fresh read, by name, in the order the worker (or Google) gets them. Two values for one detail: the later one stays. A value for a detail the other page renamed: "“GitHub” is no longer in your sheet." and the current list. Both adding one name: the second is told it is already in the list. Both creating the tab in the same instant: Google refuses the second batch; the backend reads again and applies the change to the tab that now exists, or at worst fails with a generic reason and works on the next try. |
| A hand edit or another browser changes rows between a change's read and its write | Limitation 2. |
| Two copies in quick succession | The later outcome replaces the earlier one; an earlier answer arriving late is dropped. The clipboard holds whichever write the browser finished last, which is the later click. |

### 13.4 The user closes the page, or the process stops, midway

| Action | What happens |
| --- | --- |
| Page closed with text typed in a field that was not left | Nothing was sent; the text is gone (limitation 5). |
| Page closed after a change was sent | The worker stored the queue entry before the first attempt, so the change is written without the page. The outcome is not shown; Settings shows the sheet when opened again. |
| Page closed while a second change of a row waits for the first one's answer | The first is written; the second was never sent and is gone (limitation 12). Changes to other rows were sent and are written. |
| Page closed after Remove | The removal stands and the Undo offer is gone, as PRD §6 says, except a removal still waiting for an unanswered change of that row (limitation 12): the row is in the list when Settings is opened again. A removal still waiting in the queue is written later. The row can be brought back from the sheet's version history. |
| Worker stopped before or during the request | The entry is still stored; the next worker runs it. |
| Worker stopped after the write and before the entry was removed | The next worker runs it again: same as §13.1. |
| Popup closed within the 2 seconds | The clipboard was already written. |
| Creating a tracker | Unchanged (initial §7). |

### 13.5 The data was changed elsewhere meanwhile

| Action | What happens |
| --- | --- |
| The row was moved in the sheet | Found by name; the change lands on it. |
| The row was renamed or removed in the sheet | "“GitHub” is no longer in your sheet.", nothing is written, and the reload shows the current list. |
| The same name was added in the sheet | An add, a rename to it or the Undo of a confirmed removal is refused with "“GitHub” is already in the list." The Undo of a waiting removal reads the same refusal as "still there" (limitation 6). |
| The value was edited in the sheet | A value change replaces it (limitation 3). A rename leaves it alone. A remove removes the row with whatever it holds, and Undo puts back what was removed, not what the page last read. |
| Rows were added or removed above a removed detail before Undo | The place rule of §6: back below the detail that preceded it, or at the end when that one is gone. |
| The tab was deleted in the sheet | It reads as missing. A change to a predefined name creates the tab again with the predefined names and the change; a change to any other name is refused with "no longer in your sheet". |
| The tab was added or filled by hand while the extension believed it missing | The change's own read finds it and applies the change to it. |
| The tracker was switched | The entry is stamped with its tracker and fails with `Conflict` (initial §7). The new tracker's details are a separate list (PRD §10). |
| Copying a value that was changed in the sheet | The popup copies the browser's copy until the next read of the tracker (PRD §4). |

### 13.6 Known limitations

| # | Limitation | Data |
| --- | --- | --- |
| 1 | A change that runs twice (§13.1, §13.4) is safe because its second run is refused. That fails when the tab holds a repeated name or changes between the two runs: a rename or a remove acts on a second row with the same name (made by hand, or added again by another browser in between); an add or a restore brings back a row that was renamed or removed in between; a restore of a repeated name inserts a second copy when the repeated row was deleted in between. | **Can damage data:** a row is renamed, deleted or added that should not be. |
| 2 | A change is a read followed by a write addressed by row position. A row inserted, deleted or moved in the sheet in the sub-second between them makes the write hit the neighbouring row. Accepted, as for the tracker rows (initial §11). | **Can damage data:** another detail's cell is overwritten, or another row deleted. |
| 3 | A value change does not check what the cell held. A value typed in the sheet into the same cell since the last read is replaced without a notice. | **Can lose data:** the value typed in the sheet. |
| 4 | A waiting change that later fails for good (the row was renamed in the sheet, the sheet became view-only, the retry cap) is dropped without a message in the section, like a waiting change of any Settings section (initial LLD §12). Settings then shows the sheet's list. | **Can lose data:** the text the user typed. |
| 5 | Text typed in a field is saved when the field is left or Enter is pressed. Closing the page first discards it. | **Can lose data:** the unsaved text. |
| 6 | Undo puts the cells of other columns back as they were, a formula with the text it had. A formula elsewhere in the spreadsheet that pointed at the deleted row keeps the `#REF!` Google gave it, and a restored formula that names its own row is off when the row goes back to another place. A smart chip is not kept as a chip. The Undo of a removal that was never confirmed (it was waiting, or its answer was lost) works from the page's copy: the value and place as last read, no other columns. Whatever row has the name by then counts as restored: one added in the meantime, or the second row of a repeated name when the removal did reach Google. The section then says "GitHub restored." although the removed row is not back. | **Can lose data:** for an unconfirmed removal the removed row's cells in columns from C on, a value edited in the sheet since the last read, and in the case just described the removed value itself. **Can damage data:** a formula that pointed at the removed row. |
| 7 | A waiting change is shown only by the Settings page that made it. After a reload of that page, and in the popup, the detail shows its old state until the change is written. The popup can copy the old value meanwhile, and an edit made on the reloaded page to a detail with a waiting rename is addressed to the old name and refused once the rename lands (limitation 4). | **Can lose data:** the text of that later edit. |
| 8 | The outcome line can say "Not saved yet" for a change that was saved (§13.1). | None. |
| 9 | When the spreadsheet's first tab is itself titled `My details` and there is no `Tracker` tab, that tab is the job table and details cannot be stored. | None. |
| 10 | Details are readable by everyone the sheet is shared with, and sit in the browser's copy of the tracker until the tracker is disconnected (PRD §8). | None. |
| 11 | With a copy stored before this feature, the popup shows the hint row until the tracker is next read, also when a `My details` tab made by hand already holds values. The popup itself never starts that read. | None. |
| 12 | A second change of a row (also its removal or the Undo of it), or a name another unanswered change is giving up, stays in the page until the first is answered: under a second normally, a few seconds without a network, up to the request timeout when Google stalls. Closing the page in that time discards it. | **Can lose data:** the text of that second change. |

## 14. Public text

README and `site/index.html` carry the PRD §12 line; the README's tab list names the fifth tab. `site/privacy.html` adds the two statements of PRD §8. `site/site.test.ts` pins all three. The store description (outside the repo) takes the same line at release. `docs/branding.md` §4 notes the 32px detail buttons as the popup's one exception to 44px controls.

## 15. Testing

| Layer | What |
| --- | --- |
| Unit, pure (most tests) | `parseDetails` (missing, blank, header only, nameless rows, repeated names, non-text cells, order, row numbers); name and value rules; `changeDetails` for every kind on a present, missing and blank tab, every refusal, no-change writes, untouched rows and columns, the restore place; `bandOf` for every row of §8; `sectionOfHash` and `viewOfHash`; request builders |
| Unit, controller | The copier (outcome, 2 seconds, replacement, late answer, failure). The details editor: save on change only, page-side errors, add, each outcome of §9.2, the chain order, addressing after a rename, Remove and every Undo path of §9.3, rows against new snapshots |
| Contract | Both backends: `load` returns details for each tab state; each change kind stores exactly its edits; refusals leave the tab unchanged; a first change creates the tab |
| Sheets over the fake API | Text cells and their number format; one request per change; `addSheet` in the same batch; the display read only with non-text cells; fresh metadata while the tab is unknown; create carries the tab; open and load add nothing |
| Service | `details` in the snapshot, kept through a failed load, absent when disconnected; `changeDetails` through the queue (done, queued, refused, read-only); the validator; the RPC table; `toPageSnapshot` without details |
| Component | The band in each state, names and tooltips, outcome rendering and the live region, focus staying on the button, the form untouched; the section's fields, labels, errors, status and alert lines, read-only rendering, focus on Undo, heading focus when opened at the section |
| Guards | Manifest unchanged; style rules; folder and file caps |
| E2E (few) | With a seeded snapshot: the band's buttons in order below the footer, a click writes the exact value through a recorded `navigator.clipboard.writeText`, the outcome shows and the typed job form stays; **Edit** opens Settings with the My details heading focused, reusing an open page; a value changed in Settings with Google unreachable leaves a `changeDetails` entry in `sh:queue`; `sh:page` read from the content script's world holds no details |

The e2e suite aborts every request to Google (add-page §13), so the write to the sheet is proven by the contract and Sheets tests over the fake API, not in the browser. Manual checks with a real account: a first change on a tracker made before this feature; a phone number with `+` and a value starting with `=`; a date typed by hand in the sheet; Undo; copying after the sign-in lapsed.
