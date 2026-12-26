# My details

Date: 2026-12-25. How the [my-details PRD](../prds/2026-12-25-my-details.md) is built. Extends the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md) and the [board HLD](2026-12-18-board.md); where they differ, this file wins. "PRD §n" cites the my-details PRD, "§n" this file. Code for this feature cites `my-details HLD §n`.

## 1. Overview

| Capability | Where |
| --- | --- |
| Rules for a detail: predefined names, reading the tab, checking a name and a value, the kinds of change | `src/tracker/details.ts` (pure) |
| What a change does to the tab's rows, on a fresh read | `src/backends/ops/details-ops.ts` (pure), used by both backends |
| The My details tab in Google Sheets: read, create, write one cell, insert and delete a row | `src/backends/google-sheets/details.ts` |
| One write op and one RPC | `WriteOp` `changeDetails`, `tracker.changeDetails` |
| The details in the stored copy of the tracker | `TrackerSnapshot.details` |
| The popup's band | `src/ui/popup/DetailsBand.svelte`, `copy-detail.svelte.ts` |
| The Settings section | `src/ui/settings/details/` |
| Opening Settings at the section | `openAppPage("settings", { section })`, `src/ui/shared/app-view.ts` |

```mermaid
flowchart LR
  subgraph ext["Extension"]
    POP["Popup<br/>band"]
    OPT["Options page<br/>My details section"]
    SW["Service worker<br/>TrackerService, write queue"]
    STORE[("storage.local<br/>sh:snapshot with details")]
    SESS[("storage.session<br/>sh:page, no details")]
    CS["Content script"]
  end
  GS["Google Sheets API<br/>My details tab"]
  CB["Clipboard"]

  OPT -- "rpc tracker.changeDetails" --> SW
  POP -- "opens at the section" --> OPT
  POP -- "writeText on a click" --> CB
  SW -- "read, batchUpdate" --> GS
  SW --> STORE
  SW --> SESS
  STORE -.-> POP
  STORE -.-> OPT
  SESS -.-> CS
```

## 2. Key decisions

| # | Decision | Why |
| --- | --- | --- |
| K1 | `details` is a field of the snapshot beside `schema`, not part of it. | The page view (`sh:page`) picks its fields one by one from rows and schema, so details cannot slip into it. The last good copy is carried over a failed load like the rows. |
| K2 | A load reports the list the user should see: a missing or blank tab reads as the predefined names without values. Only the write op looks at whether the tab exists. | No UI needs a special case, and nothing is written on open or read. |
| K3 | One op, `changeDetails`, with a change of one of five kinds: `add`, `rename`, `setValue`, `remove`, `restore`. | They share the fresh read, the seeding of a missing tab and the lookup by name. One queue entry type, one RPC, one validator. |
| K4 | A change names its row by the detail's name, never by a row number. | The sheet can change between the read and the write (PRD §6). The lookup runs on a fresh read. |
| K5 | A pure plan (`planDetailChange`) says what to write: the whole tab, one cell, an inserted row or a deleted row. | Both backends follow the same rules, and the Sheets backend writes no more than PRD §9 allows. |
| K6 | Values are written as `stringValue` with the plain-text number format, never through `USER_ENTERED`. | `=1+1`, `+48…` and `007` stay text, and still do when the user later edits the cell by hand. |
| K7 | `remove` returns what it took out, extra cells included; `restore` takes it back. | Undo must not lose the user's extra columns, and the worker may have stopped in between, so the page holds it. |
| K8 | The section shows saved values from the snapshot plus typed text it holds itself, and runs its changes one after another. | A push of a new snapshot never wipes text being typed, and a value change after a rename goes to the new name. |
| K9 | The request to show the section is a hash, `#settings/my-details`, replaced with `#settings` once served. | A second **Edit** on an open page is then again a change of the hash, and a reload does not scroll. |
| K10 | The copy runs in the popup, `navigator.clipboard.writeText` in the click handler. | A click in an extension page is enough for Chrome; no permission, no worker, works offline. |

## 3. The model (`src/tracker/details.ts`)

```ts
interface Detail { name: string; value: string }

type DetailChange =
  | { kind: "add"; name: string; value: string }
  | { kind: "rename"; name: string; to: string }
  | { kind: "setValue"; name: string; value: string }
  | { kind: "remove"; name: string }
  | { kind: "restore"; removed: RemovedDetail };

interface RemovedDetail {
  name: string;
  value: string;
  after: string | null; // the detail above it; null = it was the first
  gap: number;          // rows from that detail (or the header) down to it; 1 = directly below
  cells: Cell[];        // the row's other cells, by column; null for Name and Value
  repeats?: number;     // ignored rows with the same name that stayed; absent = none
  styled?: (object | null)[]; // the whole row as the backend stores it, Name and Value included
}
```

- Names compare through `fold` (initial LLD §3): case and extra spaces do not count.
- `parseDetails(table)`: row 1 is the header. Name and Value are found by their header text; if either is missing, they are columns A and B. A row without a name is skipped, and so is a repeated name. The value is the cell's text, untrimmed: it is copied as stored.
- `detailsOf(table)`: the predefined names for a missing or blank tab, else `parseDetails`.
- `nameProblem(name, others)` and `valueProblem(value)` return the message to show, or null. The page and the write op use the same functions.
- `applyDetailChange(details, change)`: the list after a change, for a page that shows a queued change.
- `detailName(change)`: the detail a change is about.

## 4. Writing

`planDetailChange(table, change, sent)` runs on the fresh read and returns a `DetailPlan`, or throws and nothing is written:

| Change | Plan | Refused |
| --- | --- | --- |
| any, tab missing or blank | `seed`: the header, the predefined names and the change, as one table | as below |
| `add` | `insert` after the last row that holds anything | `Duplicate`, `SchemaInvalid` |
| `rename` | one cell | `RowNotFound`, `Duplicate`, `SchemaInvalid` |
| `setValue` | one cell | `RowNotFound`, `SchemaInvalid` |
| `remove` | `delete` that row | `RowNotFound` |
| `restore` | `insert` at `gap` rows below `after`, or at the end when `after` is gone; nothing when the row is already back with that value | `Duplicate` when the name is back with another value |

The answer to a write can get lost, and the worker can stop before it arrives. So right before the write goes out, the backend calls `ChangeLog.sending` and the queue entry keeps `sent: { removed }`: that the change went out, and which row it takes out. A retry passes it on. When the sheet already shows the result, the plan is empty and the answer is the kept row: an added name with that value, the new name of a renamed detail, no more rows with the name of a removed one than were to stay. A change that never went out is refused in the same state.

`RowNotFound` carries "“GitHub” is no longer in your sheet." and `Duplicate` "“GitHub” is already in the list.".

In Google Sheets a plan becomes one `batchUpdate`: `addSheet` with the header style for a missing tab, `updateCells` for cells, `insertDimension` or `deleteDimension` for a row, and `appendDimension` when the grid has no row left. A new tracker gets the tab in `spreadsheets.create`.

A `remove` first reads that row's cell data (value, format, note, dropdown), so `restore` puts the row back as it was, formulas and dates included. When that read fails, the plain values stand in.

The op goes through the queue like every write (initial §7): offline it waits, on a view-only tracker it is refused with `ReadOnly`, and after it the tracker is loaded again.

While it waits it is in the snapshot's `pending` as `{ type: "changeDetails", key: "", change, sent? }`, and until the next good load once it is written. When it is refused after its page got the answer "queued", it is in `failed` with the detail's name as `company`. The board skips both; the Settings section shows them.

```mermaid
sequenceDiagram
  participant S as Settings section
  participant W as TrackerService
  participant G as Sheets API
  S->>W: rpc tracker.changeDetails remove GitHub
  W->>G: read all tabs
  W->>G: read the row's cell data
  W->>G: batchUpdate deleteDimension
  W->>G: load
  W->>W: store the snapshot
  W-->>S: done with the removed row
  Note over S: GitHub removed. Undo
  S->>W: rpc tracker.changeDetails restore
  W->>G: batchUpdate insertDimension, updateCells
  W-->>S: done
```

## 5. Reading

The tab is one more range of the load's `values:batchGet`. When a Name or Value cell holds a number, date or boolean (typed by hand), the text the sheet shows is read once more and used instead, so a date is copied as a date. A failed second read falls back to the raw text. The list of tabs is cached for the life of the backend; as long as it holds no My details tab, a load and a change of the details read it again, so a tab the user adds is found. `inspect` and `ensureSchema` do not know the tab: opening a tracker never adds it.

## 6. The popup

`DetailsBand.svelte` is the last child of the popup's `main`. The controller derives its state:

| Popup view | Band |
| --- | --- |
| `loading`, `setup` | none |
| `signin`, `readonly` | the details with a value, without **Edit**; none when there are none |
| `form`, `added` | the details and **Edit**; with none, "Save what you paste often." and **Add** |

A stored copy without `details` says nothing about them, so there is no band. The popup then asks once for a fresh load. When that fails the popup stays as it is, because the form does not need the details.

`createDetailCopy` holds the outcome shown (`{ name, ok }`) and its 2-second timer. The latest click wins: a slower earlier copy cannot replace its outcome. The visible words are hidden from assistive tech; the popup's one live region says them.

## 7. Settings

`src/ui/settings/details/`: `DetailsSection.svelte` (the section, message line, Add and Undo), `DetailRow.svelte` (one row), `controller.svelte.ts` (all rules, no DOM), `message.svelte.ts` (the message line: the last change and what became of queued ones), `row-texts.svelte.ts` (typed text and errors by row) and `row-list.ts` (pure parts).

- Each row has an id that survives a rename, so its fields keep their focus and typed text.
- After a change the controller reads the stored snapshot itself, because the answer can arrive before the push. The changes in the copy's `pending` are shown on top of its list.
- A queued change ends in a later copy. The latest one is reported as saved. Every refused one is reported with the reason from `failed`, which is then acknowledged; the message of a change sent meanwhile stands behind it. When the user discarded the changes, the message goes, and so does **Undo** of a removal.
- **Undo** of a removal that waits takes it out of the queue. When it went out already, a `restore` with the kept row follows, because it may have reached the sheet. A removal that ran after its page got the answer "queued" is undone with the kept row too, read from `pending`.
- Typed text, errors, new rows, the message and **Undo** belong to one tracker. They go when another one is connected, and changes that have not been sent are dropped.
- A request for the section ends a set-up view when a tracker is connected.
- A copy stored without `details` (written before the feature) shows no fields; the section asks for a fresh load.

## 8. RPC, storage, manifest

`tracker.changeDetails { change: DetailChange }` → `WriteOutcome`, pages only, validated in `src/service/validate.ts`. The result of a done `remove` is its `RemovedDetail`. `sh:snapshot` gains the optional `details`; `STORAGE_VERSION` stays 1. The manifest does not change.

## 9. Testing

| Layer | What |
| --- | --- |
| Unit, pure | reading rules, name and value checks, every plan, `applyDetailChange`, the page view without details |
| Contract | `changeDetails` and `load().details` for both backends |
| Google Sheets | the exact requests: one cell, a deleted row, `addSheet`, text format, extra cells back after Undo |
| Service | details kept over a failed load, read-only refusal, queue |
| Component | the band in every state, the outcome and its timer, the section's saves, errors, Undo |
| E2E | copy to a stubbed clipboard, the band's place and height, **Edit** into an open and a new Settings page, saving against a stubbed Google |
