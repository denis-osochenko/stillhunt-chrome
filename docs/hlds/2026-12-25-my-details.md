# My details

Date: 2026-12-25. How the [my-details PRD](../prds/2026-12-25-my-details.md) is built on top of the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md) and the [board HLD](2026-12-18-board.md). Where they differ, this file wins. "PRD §n" cites the my-details PRD. Code for this feature cites `my-details HLD §n`.

## 1. Overview

| Capability | Where |
| --- | --- |
| Names, limits, reading rules, change types | `src/tracker/details.ts` (pure) |
| One change applied to the tab's cells | `src/backends/ops/details-ops.ts` (pure, both backends) |
| The tab in Google Sheets: create, one cell, insert row, delete row | `src/backends/google-sheets/details-tab.ts` |
| The write from a page to the queue | RPC `tracker.editDetails`, `src/service/validate.ts` |
| The popup's band and its copy outcome | `src/ui/popup/DetailsBand.svelte`, `copy-details.svelte.ts` |
| The Settings section | `src/ui/settings/details/` |
| The section's own address | `src/platform/app-page.ts`, `src/ui/shared/app-view.ts`, `src/ui/app/App.svelte` |

```mermaid
flowchart LR
  POP["Popup<br/>My details band"] -- "navigator.clipboard.writeText on click" --> CLIP["Clipboard"]
  POP -- "Edit, Add: opens the section address" --> SET["Settings<br/>My details section"]
  SET -- "rpc tracker.editDetails" --> SW["Service worker<br/>write queue"]
  SW -- "one batchUpdate" --> GS["Sheet<br/>My details tab"]
  GS -- "load" --> SW
  SW -- "snapshot with schema.details" --> STORE[("chrome.storage.local")]
  STORE -. "storage.onChanged" .-> POP
  STORE -. "storage.onChanged" .-> SET
  SW -- "page snapshot, without details" --> CS["Content script"]
```

## 2. Key decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | The details are part of the snapshot (`schema.details`). | The popup shows them at once, offline and after a lapsed sign-in, with no new storage key. |
| D2 | One RPC and one queue op with five kinds of change: `add`, `rename`, `setValue`, `remove`, `restore`. | They share the reading rules, the refusals and the creation of the tab; the queue, retries and read-only checks apply unchanged. |
| D3 | A change names its row by the detail's name and is applied to a fresh read. | Rows move when the user edits the sheet; the name is what the user sees and is unique. |
| D4 | A missing or blank tab is not the same as an empty one: `schema.details` is absent for the first and `[]` for the second. | Settings shows the predefined names for the first and an empty list for the second (PRD §4). |
| D5 | A removal deletes the sheet row and returns everything Undo needs. | The whole row goes, with the user's own columns, and comes back the same. The extension keeps no copy anywhere else. |
| D6 | The popup copies with `navigator.clipboard.writeText` and no `clipboardWrite` permission. | An extension page may write on a click. |

## 3. The tab and how it is read

- Title `My details`, header `Name`, `Value`. The columns are found by their headers; a header row that does not name both means columns A and B. Other columns belong to the user.
- `parseDetails` gives the details in row order: names and values trimmed, rows without a name and repeats of a name left out. Names are compared with `fold`, like every other key of the tracker.
- The tab is read in the same `values:batchGet` as the other tabs. A Value cell that holds a number, a date or a boolean typed by hand is read once more as the text the sheet shows, so a detail is what the user sees.
- A load never writes to the tab: `ensureSchema` does not know it. `spreadsheets.create` includes it, with the predefined names, for a new tracker.
- `toPageSnapshot` picks its fields one by one, so the details never reach `sh:page` or an answer to a content script.

## 4. Writes

| Change | In the sheet |
| --- | --- |
| `setValue`, `rename` | That one cell. |
| `add` | The name and value cells of the row after the last one. |
| `remove` | `deleteDimension` of the row. |
| `restore` | `insertDimension` at its place and the row's cells. |
| Any, on a missing or blank tab | The tab, header style, text format, predefined names and the change, in one `batchUpdate`. |

- **Text:** values are sent as `stringValue`, which Sheets never parses. The two columns of a tab the extension creates also have the text format, so what the user types there stays text too.
- **Refusals** change nothing: `RowNotFound` (no row has the name), `Duplicate` (the name is used), `SchemaInvalid` (no name, or a text over its limit). The service reloads after a refused write as after any other, so the page has the current list.
- **Undo:** `RemovedDetail` holds the row's cells and formulas, its row number and the named row above it. The place is found from the row above, so rows added meanwhile do not shift it. A restore that ran already is refused as `Duplicate`.
- **Offline** changes wait in the queue in order, like every other write.

## 5. The popup and the way to Settings

- `band` in the popup's controller decides what shows (PRD §5.3): nothing, the details, the details with Edit, or the line with Add. It depends on the snapshot only.
- `createCopier` runs a copy and holds its outcome for two seconds. The last click owns the outcome. The band shows it, and the popup's one live region announces it.
- `#settings/my-details` addresses the section. `viewOfHash` reads it as the settings view, `sectionOfHash` as the section. Settings scrolls to the heading and focuses it, then the shell puts the address back to `#settings`, so a second Edit changes the hash again.
- The address also leaves the set-up view of a tracker that is connected (the done step, or a started switch).

## 6. The Settings section

- `createMyDetails` holds the rows: what the sheet has (`saved`) and what the fields hold. It takes in every snapshot and never replaces text that is being typed.
- A row whose write is under way or queued is **held**: loads leave it as the user sees it until a load that includes the write arrives. A queued change that the sheet does not show in the end is reported.
- Writes go out one at a time, so a value saved after a rename uses the new name.
- Remove hides the row at once. Undo sends `restore`; for a removal still in the queue it cancels the entry (`tracker.cancelPending`) and falls back to `restore` when the entry ran meanwhile.
