# My details

Date: 2026-12-25. How the [my-details PRD](../prds/2026-12-25-my-details.md) is built on top of the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md) and the [board HLD](2026-12-18-board.md). Where they differ, this file wins. "Initial §n", "add-page §n" and "board §n" cite those HLDs; "PRD §n" cites the my-details PRD; "§n" cites this file. Code for this feature cites `my-details HLD §n`.

## 1. Overview

| Capability | Where |
| --- | --- |
| Rules of a detail: names, limits, reading the tab, the waiting changes laid over the list, the messages | `src/tracker/details.ts` (pure) |
| What each change does to the tab's table | `src/backends/ops/details-ops.ts` (pure), used by both backends |
| The `My details` tab in Google Sheets: read, create, one cell, add, remove, put back | `src/backends/google-sheets/sheet-state.ts` (read), `detail-rows.ts` (requests), `requests.ts` and `provision.ts` (new tracker) |
| Details and their waiting changes in the snapshot; the removed row kept for Undo | `src/service/` (`detail-writes.ts`, `TrackerService`, `drain.ts`) |
| Band of copy buttons under the popup's footer | `src/ui/popup/DetailsBand.svelte`, `src/ui/popup/details-band.svelte.ts` |
| My details section in Settings | `src/ui/settings/details/` |
| Opening Settings at a section | `src/platform/app-page.ts`, `src/ui/shared/app-view.ts`, `src/ui/app/App.svelte` |

## 2. Architecture

No extra runtime context, no permission and no request to a new address. The popup and the options page are extension pages (caller `page`, initial §3): both read the details from the stored snapshot, and only the worker talks to Google.

```mermaid
flowchart LR
  subgraph ext["Extension"]
    POP["Popup<br/>job form, details band"]
    APP["Options page<br/>Settings, My details section"]
    CS["Content script<br/>linkedin.com"]
    SW["Service worker<br/>TrackerService<br/>write queue, details, removed row"]
    LOCAL[("chrome.storage.local<br/>sh:snapshot with details<br/>sh:queue, sh:removedDetail")]
    SESS[("chrome.storage.session<br/>sh:page, without details")]
  end
  CLIP["System clipboard"]
  GS["Google Sheets API<br/>My details tab"]

  POP -- "writeText on a click" --> CLIP
  POP -- "Edit or Add: openAppPage" --> APP
  APP -- "rpc tracker.changeDetails, tracker.undoDetail" --> SW
  SW -- "writes" --> LOCAL
  SW -- "writes the page view" --> SESS
  LOCAL -. "storage.onChanged" .-> POP
  LOCAL -. "storage.onChanged" .-> APP
  SESS -. "storage.onChanged" .-> CS
  SW -- "values:batchGet, batchUpdate" --> GS
```

| Context | Role in this feature |
| --- | --- |
| **Service worker** | Reads the tab with every load, publishes `details` and the waiting changes in the snapshot, runs `changeDetails` through the write queue, keeps the last removed row for Undo. |
| **Popup** | Renders the band from the stored snapshot and writes the clipboard itself. It sends no detail to the worker and writes none to the sheet. |
| **Options page** | The My details section sends one change per call and shows its outcome. |
| **Content script** | Nothing. `sh:page` is built field by field and has no details (§8). |

## 3. Approaches

The PRD settles where the details live and where the band sits (PRD §11). These are the choices it leaves open.

**How a change finds its row.**

| Option | Trade-off |
| --- | --- |
| **By name, on a fresh read, just before the write (chosen)** | What PRD §6 asks: the change goes to the row that has the name. Row moves and edits made by hand cost nothing. A rename is one more change under the old name. |
| By row number from the snapshot | One read less, but a row moved in the sheet would send the change to somebody else's row. |
| By name plus the value shown, refused on a difference (as board cells do, board §8.3) | Protects a value edited elsewhere, but the PRD applies the change to the row with that name, and a conflict step for one short text is noise. |

**How the UI, the queue and the backends express a change.**

| Option | Trade-off |
| --- | --- |
| **One op, `changeDetails`, carrying a small `DetailChange` (chosen)** | One queue entry type, one RPC, one backend method, one validator. The kinds (set, add, remove, restore) are cases of one pure function. |
| An op, an RPC and a backend method per kind | Matches the row ops one to one, but four times the plumbing for one table of two columns. |
| The page sends the whole list | Simplest op, but it overwrites what was edited by hand meanwhile, and breaks "only that cell is written" (PRD §9). |

**What Undo puts back.**

| Option | Trade-off |
| --- | --- |
| **The worker keeps the removed row, all its columns, and the page asks by id (chosen)** | A row comes back whole, extra columns included (PRD §4), also when the removal waited in the queue and ran later. One small storage key that lives until the next change. |
| The page keeps the name and value and sends them back | No storage key, but the user's own columns in that row are lost for good. |
| The worker delays the deletion while Undo is offered | Nothing to restore, but "Undo is offered until the page closes" (PRD §6) has no end the worker can rely on, and the sheet shows a removed detail meanwhile. |

**Reading the tab.**

| Option | Trade-off |
| --- | --- |
| **One more range in the load's `values:batchGet` (chosen)** | No extra request on a tracker that has the tab, and the details are as fresh as the rows. |
| A request of its own when the popup or the section opens | Fresher, but the popup would wait for Google, and copying would not work offline or after a lapsed sign-in (PRD §5.2, §5.3). |

**Reaching the section in Settings.**

| Option | Trade-off |
| --- | --- |
| **A section part in the hash, `#settings/my-details`, replaced by `#settings` on arrival (chosen)** | Works the same for a page that is open and one that is not, through the existing `openAppPage`. The addresses of PRD §13.2 stay as they are, and a second **Edit** is a hash change again. |
| A message from the popup to the open page | A second mechanism beside the address, and a page that is still loading misses it. |
| A one-time flag in storage | Survives a page that never reads it, and then scrolls a later visit. |

## 4. Key decisions

**The details are part of the tracker copy.** They travel in `TrackerSnapshot.details` and so inherit everything the copy has: last good copy after a failed load, one subscription for all pages, dropped on disconnect and on a switch. Copying needs no network and no worker.

**`null` means the tab is not there yet.** `details` is `null` when the tab is missing or completely blank, and a list (possibly empty) otherwise. The predefined names shown by Settings in the `null` case come from one constant, and nothing is written until a change is made. A tab with only its header is `[]`: the user removed everything (PRD §4).

**The first change creates the tab in the same batch.** The change is applied to the predefined table in memory; the add-tab request, the header, the names and the change go out in one `batchUpdate`, so the tab never exists half made. `ensureSchema` and the set-up preview do not know the tab: connecting an existing file does not add it.

**Rows are touched one at a time.** A changed name or value writes one cell, an added detail writes one row after the last non-blank one, a removed detail deletes one sheet row. Ignored rows, extra columns and the rest of the grid are never rewritten. This tab is the one place where Stillhunt deletes a row; job rows are never deleted (initial §6).

**Text in, text out.** Values are written as string cells with the plain-text number format, so `+48…`, `007`, `=1+1` and `2026-12-25` stay what was typed, also when the user edits the cell by hand later. A number or a date that the user typed by hand is read as the text the sheet shows.

**Waiting changes are a list of their own.** `snapshot.pendingDetails` sits beside `snapshot.pending`, because the board lays `pending` over job rows by key and has no use for details. The popup and Settings lay `pendingDetails` over `details` with one pure, idempotent function, so a change made offline shows at once, survives a reload and can be copied.

**The sheet's names are the identity.** Names are compared with the matching fold of initial §4.2 (case, spaces and Unicode form ignored). The page checks an entered name first, so the message comes at once; the pure op checks again on the fresh read, so a name added in the sheet meanwhile is refused too.

**The popup writes the clipboard itself.** `navigator.clipboard.writeText`, looked up at the click, in the extension's own page. A click in the popup is all it needs: no `clipboardWrite` permission. There is no fallback path: when it fails, the band says so.

**One live region in the popup.** The hidden `role="status"` element announces both the job outcomes and the copy outcomes. The words in the band's heading row repeat it for the eye and are hidden from assistive technology.

## 5. Tracker format

### 5.1 The tab

| Row | Name | Value |
| --- | --- | --- |
| 1 | `Name` | `Value` |
| 2 and on | the detail's name | its value, or blank |

- Row 1 is always the header. The two columns are found by their header text, folded; when either is missing, columns A and B are used.
- A row without a name is ignored. Of the rows with one name, the first counts.
- Row order is the order everywhere.
- A tracker created by Stillhunt has the tab as its fifth, with the six predefined names. Header style and frozen row are those of the other tabs.

### 5.2 Changes

```ts
interface Detail { name: string; value: string }

type DetailChange =
  | { kind: "set"; name: string; field: "name" | "value"; text: string }  // rename, or a new value
  | { kind: "add"; name: string; value: string }
  | { kind: "remove"; name: string; undoId: string }
  | { kind: "restore"; row: RemovedDetail };                               // made by the worker only
```

| Change | In the tab | Refused when |
| --- | --- | --- |
| `set` | That one cell | No row has the name (`RowNotFound`); the new name is blank (`SchemaInvalid`) or belongs to another row (`Duplicate`) |
| `add` | A row after the last non-blank one | The name is blank or taken |
| `remove` | The row is deleted; the op returns it for Undo | No row has the name |
| `restore` | The row is inserted at its old place with all its cells | The tab is gone or blank |

On a tab that is missing or blank, `set`, `add` and `remove` first take the predefined table as the starting point.

## 6. Data flow

### 6.1 Reading

`load` asks for the `My details` range together with the other tabs. The tab list is cached by the session; when the cached list has no such tab, a load refreshes the list first, so a tab made by hand shows on the next read. One more read of that tab's displayed text runs only when a name or value cell holds a number, a date or a boolean.

### 6.2 A change

```mermaid
sequenceDiagram
  participant S as Settings section
  participant W as Worker
  participant L as storage.local
  participant G as Google Sheets
  S->>W: tracker.changeDetails (set GitHub value)
  W->>L: queue entry
  W->>L: snapshot with pendingDetails
  L-->>S: list with the change laid over
  W->>G: tab list, values:batchGet
  G-->>W: the tab as it is now
  W->>W: find the row by name, apply the change
  alt the change applies
    W->>G: batchUpdate, one cell
    W->>G: reload
    W->>L: snapshot with fresh details
    W-->>S: done, "GitHub saved."
  else no row has the name
    W->>G: reload
    W->>L: snapshot with fresh details
    W-->>S: failed, "GitHub is no longer in your sheet."
  else Google cannot be reached
    W-->>S: queued, it will be saved later
  end
```

The queue gives order, persistence, retries and the reload after a drain (initial §7). A change that fails after nobody waits for it any more is recorded in `sh:failed` (board §8.4) under the detail's name; the board shows it as a message and the My details section shows it in its status line. Whoever shows it first acknowledges it.

### 6.3 Remove and Undo

```mermaid
sequenceDiagram
  participant S as Settings section
  participant W as Worker
  participant L as storage.local
  participant G as Google Sheets
  S->>W: tracker.changeDetails (remove GitHub, undoId)
  W->>G: read the tab, read the row's cells
  W->>G: batchUpdate, delete the row
  W->>L: sh:removedDetail (undoId, place, cells)
  W-->>S: done, "GitHub removed." with Undo
  S->>W: tracker.undoDetail (undoId)
  alt the removal still waits in the queue
    W->>L: drop the queue entry
  else the removal ran
    W->>G: batchUpdate, insert the row and its cells
    W->>L: clear sh:removedDetail
  end
  W-->>S: done
```

`sh:removedDetail` holds one row, the last one removed. It is cleared by the next change of any detail, by Undo itself, when the tracker is connected, switched or disconnected, and when the browser starts.

### 6.4 Copying

1. A click takes the detail's value from the list on screen, which is the stored copy with waiting changes laid over.
2. `writeText(value)` runs inside the click.
3. The outcome shows on the button and in words for 2 seconds. A click on another button replaces it; an earlier copy that answers late is ignored.

Nothing else happens: the job form, its draft and the sheet are not touched.

## 7. UI

### 7.1 Popup band

`DetailsBand.svelte` is the last child of the popup's `main`, after whichever view shows. The band is `flex: none`, like the header and the footer, so the form body is what gives way inside 600 px. Its buttons use the `bar-inset` look of the settings header, 32 px tall, in a wrapping row of at most three lines that scrolls inside itself.

| Popup view (add-page §5) | Details with a value | None |
| --- | --- | --- |
| `loading`, `setup` | not shown | not shown |
| `signin`, `readonly` | buttons, no Edit | not shown |
| `form` | buttons and **Edit** | one row with **Add** |
| `added` | as `form`; without Edit once the tracker turned out to be view-only | as `form`; not shown when view-only |

A stored copy without the `details` field (`undefined`) says nothing about the tab, so the band waits: the popup asks the worker for a load, and the band appears with the pushed snapshot.

### 7.2 Settings section

- `DetailsSection` follows `AppearanceSection` in `Settings.svelte`. `Section` takes a second description paragraph and a heading that can be focused by script.
- A controller (`details-list.svelte.ts`) owns the rows on screen: what is saved, what is typed, the error under a row, the status line and Undo. Snapshots pushed while the user types update the saved side only; typed text is never replaced.
- Saves of the section run one after another, and a change takes the row's name when it is sent, not when it was typed. So a rename followed by a new value addresses the renamed row.
- A removal hides the row at once and comes back if it fails.
- On a tracker that cannot be written (`canWrite`, add-page §4.3) the same list is plain text.

### 7.3 Navigation

`openAppPage("settings", { section: "my-details" })` opens or focuses the page (board §5.3) at `#settings/my-details`. The shell passes the section to Settings, which scrolls to it, focuses its heading and reports back; the shell then replaces the address by `#settings`.

A Stillhunt page that shows the end of set-up, or a tracker switch in progress, leaves it when such an address arrives and a tracker is connected: **Edit** always ends at the section.

## 8. Privacy and security

- `sh:snapshot`, `sh:queue` and `sh:removedDetail` are in `chrome.storage.local`, limited to trusted contexts (initial §10). `chrome.storage.session` is readable by content scripts, so no detail is ever stored there.
- `toPageSnapshot` names the fields it copies; `details` and `pendingDetails` are not among them. A test proves that no detail text is in `sh:page` or in the answer to `page.load`.
- `tracker.changeDetails` and `tracker.undoDetail` are page-only RPCs. The validator accepts `set`, `add` and `remove`; `restore` is built inside the worker, so no page can insert raw cells.
- While storage is not protected (initial §10) the worker drops `sh:removedDetail` with the snapshot.
- The clipboard is only written, only on a click. The manifest's permissions stay `storage`, `identity` and `activeTab`.
- The privacy page says that the browser's copy of the tracker includes the details and, for Undo, the last one removed, and that the content script does not receive them.

## 9. RPC, storage, errors

| RPC | Params | Result | Callers |
| --- | --- | --- | --- |
| `tracker.changeDetails` | `{ change: DetailChange }` without `restore` | `WriteOutcome` | page |
| `tracker.undoDetail` | `{ undoId: string }` | `WriteOutcome` | page |

| Store | Key | Content |
| --- | --- | --- |
| `chrome.storage.local` | `sh:snapshot` | also `details?: Detail[] \| null` and `pendingDetails?: PendingDetail[]` |
| `chrome.storage.local` | `sh:removedDetail` | `{ undoId, target, row: RemovedDetail }`, one at most |

- `STORAGE_VERSION` stays 1: both snapshot fields are optional. A copy without `details` is never served as a fresh one from the 30-second cache.
- No error code is added. `RowNotFound`, `Duplicate` and `SchemaInvalid` carry the PRD's texts and are never retried.

## 10. Source layout and import rules

```text
src/tracker/details.ts                   the format: names, limits, parse, overlay, texts
src/backends/ops/details-ops.ts          applyDetailChange (pure)
src/backends/google-sheets/detail-rows.ts  requests for one change; a row's cells for Undo
src/service/detail-writes.ts             pendingDetails, the failed record, the kept row's store
src/ui/popup/                            DetailsBand.svelte, details-band.svelte.ts
src/ui/settings/details/                 DetailsSection.svelte, DetailRow.svelte, details-list.svelte.ts
src/ui/settings/shared/                  outcome.ts, used by sections/ and details/
```

- `src/ui/settings/sections/` is at its cap of 12 files, so the section is a part of its own. Parts of `src/ui/settings` do not import each other; a lint zone per part says so.
- The popup imports nothing from Settings. What both need (`shownDetails`, `applyDetailChanges`) is in `src/tracker/details.ts`.

## 11. Testing

| Layer | What |
| --- | --- |
| Unit, pure (most tests) | `parseDetails` over hand-edited tabs, names and limits, `applyDetailChanges` and its idempotence, `applyDetailChange` for each kind on a normal, a blank, a header-only and a messy tab |
| Unit, controllers | The band's states and copy outcomes with fake timers; the section's list: drafts, order of saves, errors, removal, Undo |
| Contract | Both backends: load, every kind of change, extra columns and ignored rows unchanged, refusals write nothing |
| Google Sheets | Exact requests against the fake API: one cell, text format, the grid's edge, tab creation in one batch, number cells |
| Service | `pendingDetails` on enqueue, `details` after a failed load, `sh:removedDetail` life cycle, Undo on both paths, failed changes, nothing in `sh:page` |
| Component | Popup band in every popup state, live region, focus; Settings section, read-only text; opening at the section |
| Lint, manifest, bundle | Zones for the settings parts; no added permission; the content script bundle holds none of the feature |
| E2E (few) | With a seeded tracker: copy from the popup and keep the form's text; Edit lands on the section and reuses the open page; an offline change waits in the queue and shows in the popup |

Manual checks (real account): a new tracker has the tab; the first change on an older tracker adds it; `+48…`, `007`, `=1+1` and `2026-12-25` come back unchanged; Remove and Undo with an extra column; the popup's height with twenty details; the clipboard in another application.

## 12. Risks

| Risk | Mitigation |
| --- | --- |
| A row moved by hand between the worker's read and its write sends the change to the wrong row | The two requests follow each other directly, as for job rows (initial §6). The window is a fraction of a second and the tab is edited rarely. |
| Undo of a row whose neighbours moved meanwhile puts it back at its old number, not beside its old neighbour | The place is limited to the end of the tab. The row is never lost. |
| Details are personal and one more copy of a row is kept for Undo | Trusted storage only, one row, cleared by the next change and at browser start. |
| The tab adds to the size of every load and of the snapshot | A few hundred bytes for a normal list. |
| A shared sheet shows the details to everyone in it | Said where they are entered (PRD §6). |
