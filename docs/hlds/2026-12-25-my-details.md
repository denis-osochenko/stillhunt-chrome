# My details

Date: 2026-12-25. How the [my-details PRD](../prds/2026-12-25-my-details.md) is built on top of the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md) and the [board HLD](2026-12-18-board.md). Where they differ, this file wins. "Initial §n", "add-page §n" and "board §n" cite those HLDs; "PRD §n" and "M1"–"M14" cite the my-details PRD; "§n" cites this file. Code for this feature cites `my-details HLD §n`.

## 1. Overview

| Capability | Where |
| --- | --- |
| The detail list: predefined names, limits, reading a table, applying a change to a list | `src/tracker/details.ts` (pure) |
| One change to the tab as one edit: seed, cell, append, delete, insert | `src/backends/ops/details-ops.ts` (pure), used by both backends |
| The `My details` tab in Google Sheets: range in the batch read, displayed text, the write requests | `src/backends/google-sheets/details.ts`, `sheet-state.ts` |
| The tab in a new tracker | `src/backends/google-sheets/requests.ts`, `provision.ts` |
| One write op, `changeDetail`, and the RPCs `changeDetail` and `undoRemoval` | `src/backends/types.ts`, `src/service/contract/tracker-rpc.ts`, `src/service/validate.ts`, `src/service/worker.ts` |
| Details, waiting changes and failed changes in the snapshot | `src/service/contract/snapshot.ts`, `published.ts`, `drain.ts`, `stale-snapshot.ts` |
| The rows kept for Undo | `src/service/removed-rows.ts` |
| The list a page shows: stored details plus waiting changes | `src/ui/shared/shown-details.ts` (pure) |
| The popup band and copying | `src/ui/popup/DetailsBand.svelte`, `details-band.svelte.ts` |
| The Settings section | `src/ui/settings/my-details/` |
| Opening Settings at the section | `src/platform/app-page.ts`, `src/ui/shared/app-view.ts`, `src/ui/app/App.svelte` |

## 2. Architecture

No new runtime context, permission or host, and one storage key, for Undo (§6.2). The details travel the path every other tracker value travels: the worker reads them with the tracker, stores them in the snapshot, and writes them through the queue.

```mermaid
flowchart LR
  subgraph ext["Extension"]
    POP["Popup<br/>job form, My details band"]
    APP["Options page<br/>Settings, My details section"]
    CS["Content script<br/>linkedin.com"]
    SW["Service worker<br/>TrackerService, queue, drain"]
    LOCAL[("storage.local, trusted only<br/>snapshot with details, queue, failed, removed rows")]
    SESSION[("storage.session<br/>sh:page, no details")]
  end
  CLIP["Clipboard"]
  GS["Google Sheets API<br/>My details tab"]

  POP -- "writeText on a click" --> CLIP
  POP -- "Edit, Add: openAppPage settings/my-details" --> APP
  APP -- "rpc tracker.changeDetail, undoRemoval, ackFailed" --> SW
  SW -- "values read, batchUpdate" --> GS
  SW -- "writes" --> LOCAL
  SW -- "writes" --> SESSION
  LOCAL -. "storage.onChanged" .-> POP
  LOCAL -. "storage.onChanged" .-> APP
  SESSION -. "read" .-> CS
```

| Context | Change |
| --- | --- |
| **Service worker** | Op `changeDetail`, RPCs `changeDetail` and `undoRemoval`, and the rows kept for Undo (§6). The load returns the details. The snapshot carries `details`, `pendingDetails` and failed detail changes (§7). |
| **Options page** | The My details section, third in Settings (§9). An address can name a section of Settings (§10). |
| **Popup** | The band below the footer (§8). It reads the stored snapshot and calls nothing in the worker. |
| **Content script** | No change. `toPageSnapshot` picks its fields one by one, so nothing about details reaches `sh:page` or the answer of `page.load`. |

### 2.1 Reading and copying

A read of the tracker (initial PRD §4.5) reads the tab with the other tabs. The popup shows the stored copy, so copying needs no network and no worker.

### 2.2 Changing a detail

```mermaid
sequenceDiagram
  participant S as Settings section
  participant W as Service worker
  participant G as Google Sheets
  participant P as Every open page
  S->>W: tracker.changeDetail { set, "GitHub", value, text }
  W->>W: validate, store in the queue
  W-->>P: snapshot with pendingDetails
  W->>G: read the tabs
  W->>W: find the row named GitHub, compute one edit
  W->>G: batchUpdate, one cell
  W-->>P: snapshot with the new details
  W->>G: reload the tracker
  W-->>S: done { details }
  S->>S: "GitHub saved."
```

When Google cannot be reached the entry stays in the queue, the RPC answers `queued`, and `pendingDetails` keeps the change on screen in every page, also after a reload.

## 3. Approaches

Where the details live and where the band sits are the PRD's choices (PRD §11). The choices below are how they are built.

**Reading the tab.**

| Option | Trade-off |
| --- | --- |
| **One more range in the existing batch read, plus a displayed-text read only when a cell holds a number, date or boolean (chosen)** | No extra request for a tab written by Stillhunt, which stores text. A phone number or a date typed by hand is still copied as the sheet shows it. |
| A second read of the tab with displayed text on every load | Simpler rule, but one more request on every load of every tracker. |
| Raw values only | No extra request ever, but a date typed by hand becomes a serial number such as 46381. |

**Shape of the write.**

| Option | Trade-off |
| --- | --- |
| **One op `changeDetail` with a `DetailChange` union (chosen)** | One backend method, one RPC, one validator, one contract group. The overlay applies the same union to a list. |
| Four ops: add, set, remove, restore | Follows the row ops, but repeats the plumbing in seven files four times. |
| Send the whole list and write the difference | One op, but a list from an old copy would overwrite what changed in the sheet meanwhile, which PRD §6 and M12 forbid. |

**Undoing a removal with the user's extra columns.** Remove deletes the whole sheet row, and M11 wants extra columns unchanged after Undo.

| Option | Trade-off |
| --- | --- |
| **The worker reads the row's cells just before deleting it and keeps them for Undo (chosen)** | Undo restores values, formulas, formats and notes, also after a removal that waited or whose answer was lost. Needs a storage key with a limit and a lifetime (§6.2). One more request per removal. |
| Hand the row's cells to the page | No storage key, but a removal that ran after its answer was `queued` or lost comes back without the user's own columns, or twice. |
| Put back only name and value | No extra read, but the user's own column is lost by Remove and Undo. |

**Showing a change that is not saved yet.**

| Option | Trade-off |
| --- | --- |
| **The worker publishes waiting changes in the snapshot, a pure function applies them (chosen)** | The same mechanism as the board's `pending` (board §8.4): one source for the popup and Settings, and it survives a reload. |
| Settings keeps its own optimistic list | The popup and a second tab show the old value until the write goes through. |

**A change to a detail whose name is still being saved.** A detail is found by its name, and until a new name is written, the sheet can hold a row of somebody else under it.

| Option | Trade-off |
| --- | --- |
| **The page waits: nothing more is sent for a row until its name is known to be written or refused (chosen)** | A change can only ever name a row that is in the sheet, so it cannot reach another one. Costs about a second after a rename or a new detail, and offline the wait lasts until the name is saved. |
| Send at once and tell the worker which change gives the name | No wait, but the worker and every open page have to follow each refusal through all the changes behind it, also across a restart. One missed case writes over somebody else's row. |
| An id for every row | No wait and no mix-up, but the sheet has no place for an id that a user would not see or break. |

**Opening Settings at a section.**

| Option | Trade-off |
| --- | --- |
| **A section in the address: `#settings/my-details` (chosen)** | Works for a new tab and for an open one through the same `tabs.update`. `#settings` keeps its meaning. |
| A message or a storage flag the page reads | Two mechanisms for one navigation, and a flag can be left behind. |
| A view of its own | PRD §6 wants one scrolling page. |

## 4. Key decisions

**A detail is addressed by its name, and the row is found on a fresh read.** Names are compared with `fold` (`src/tracker/keys.ts`), as everywhere else. A change carries no `expected` value and never answers `Conflict`: PRD §6 applies it to the row that has the name now. No such row answers `RowNotFound`, a taken name `Duplicate`, an empty or too long name `SchemaInvalid`.

**One name at a time.** A row has at most one change under way that gives it a name: a rename, a new detail, or Undo of a removal. Until that one is written or refused, everything else about the row stays in the page (§6.3). Other rows are not held up. The worker refuses a change for a name that a waiting change takes away: only another page can send one, before it has seen that change.

**A change is one edit, not a table diff.** `details-ops` returns the single edit to make (§5.3), so M7's "only that cell" holds by construction. The row operations are the only place where Stillhunt deletes a sheet row, and only in this tab. Rows of the Tracker tab are never deleted.

**The written list is published before the reload.** The write returns the details as they are after it, and the drain stores them in the snapshot in the same step that reports the write. If the reload then fails, both pages still show the saved value.

**Details are never written on a read.** Neither load, `ensureSchema`, `ensureFormatting` nor opening a spreadsheet touches the tab, and `TrackerPreview.missingTabs` does not list it. `RULE_VERSION` is unaffected.

**The absence of `details` in a snapshot means "not read yet", and shows as the predefined names without values.** A stored copy without the field is valid, so there is no storage migration. The first read fills it in.

**The popup makes no request for the band.** Copying from the last good copy is what makes it work offline and after a lapsed sign-in (M3).

**A section address ends set-up when a tracker is connected.** Edit and Add promise the section in the page that is already open (M4), and that page can be the set-up page of the install, still showing its last step.

## 5. The tab

### 5.1 Reading

| Tab | Details |
| --- | --- |
| Missing, or every cell blank | The six predefined names without values |
| Header row only | None |
| Header row and rows | The rows in sheet order, by the rules below |

- Row 1 is the header. `Name` and `Value` are found by header text, so columns can be reordered and own columns added. LLD §3.1 defines what happens when a header is missing.
- Name and value are trimmed. A row whose name is blank is ignored. Of two rows whose names fold to the same key the first counts.
- The limits of PRD §3 bind what is written, not what is read: a longer name or value typed in the sheet is shown and copied in full.
- The tab is found by title, ignoring case, like the other side tabs. A tab that is also the main table is not read as details.
- A cached list of tabs that has no `My details` tab is read again on load, so a tab added by hand appears at the next read.

### 5.2 Text

Every value goes out as a `stringValue` in `updateCells`. Sheets stores it as typed: no number, date or formula parsing (M9). The tab Stillhunt creates also has the plain-text number format on both columns, so a value edited by hand there keeps its leading `+` or `0`.

### 5.3 Edits

| Change | Edit in the sheet |
| --- | --- |
| First change, tab missing or blank | Add the tab at the end if missing, header style, plain-text format, header and predefined names with the change applied, all in one `batchUpdate` |
| Name or value changed | That cell |
| Detail added | A row after the last row that holds anything, ignored rows included; the grid grows when it is full |
| Detail removed | Its sheet row is deleted |
| Undo of a removal | A row is inserted at its place and gets its cells back |

"Its place" after a removal is relative to the detail above it, so it stays right when rows were added or moved elsewhere meanwhile. LLD §3.3 has the rule.

### 5.4 A new tracker

`spreadsheets.create` makes the tab as the fifth and last sheet, with header, header style, frozen row and the six names. The plain-text format follows in its own best-effort `batchUpdate`, like the dropdowns (initial §6.1): a failure there is logged and leaves a working tab, because §5.2's `stringValue` does not depend on it.

## 6. The write path

```ts
type DetailEdit = // what a page asks for
  | { kind: "set"; name: string; field: "name" | "value"; text: string }
  | { kind: "add"; name: string; value: string }
  | { kind: "remove"; name: string };
type DetailChange = DetailEdit | ({ kind: "restore" } & RemovedDetail); // what the worker writes
```

`tracker.changeDetail` takes a `DetailEdit` with an id that the page makes and the id of the tracker on the page. A change made for another tracker is refused. It answers a `WriteOutcome`, whose result holds the new list. `tracker.undoRemoval` takes the id of a removal. Only extension pages may call them. A change inherits the queue: persistence, order, retry, the target check that keeps a change from reaching another tracker, the read-only refusal and the demotion after `Forbidden` (add-page §4.2).

| Outcome | What the user sees in Settings |
| --- | --- |
| `done` | "GitHub saved." or "GitHub removed." with Undo |
| `queued` (`Offline`, `RateLimited`, `AuthExpired`) | The change stays in the list, and the section says it is saved when the tracker is reachable |
| `Duplicate` | "“GitHub” is already in the list." under the row; the typed text stays |
| `SchemaInvalid` | "Give this detail a name." under the row; the typed text stays |
| `RowNotFound` | "“GitHub” is no longer in your sheet." and the current list |
| `ReadOnly`, `Forbidden`, anything else | "Could not save: " and the reason, in the section |

### 6.1 Lost answers

A request can reach Google while its answer gets lost. The queue then sends the change again, and by name alone a removal would take the next row of that name, and a rename or a new detail would be refused although it was made. So right before the request goes out, the worker stores with the queue entry what the change found: the value of its row, and for a removal the whole row and how many others share its name. The next try compares that with the tab and writes nothing when the change is already there. When in doubt a removal deletes nothing: a row that has the name with another value is not the one the user removed. The same holds for a removal that had to wait before any request went out: the page sends the value the user saw when they pressed Remove, also for a Remove that it kept until the row's name was saved (§6.3). The section then says "“GitHub” has another value now, so it was not removed."

### 6.2 Undo

The worker keeps each removed row under the id of its removal, from before the request goes out. Undo names only that id. It goes into the queue at once as a `restore`, so it survives a stop of the worker, and changes made after it are written after it. How far the removal got shows when the turn of the `restore` comes:

| The removal | What happens |
| --- | --- |
| Never went out | Neither of the two is written |
| Was sent and its answer was lost | It is not sent again. The `restore` writes nothing when the row is still there. |
| Was written | The `restore` puts the row back |
| Is unknown, or its row is no longer kept | Undo is refused: "The removal can't be undone any more." |

A `restore` is refused with `Duplicate` when the name was given to another value meanwhile. The last five rows are kept for up to a day in `storage.local`, which job sites cannot read, and go with a switch, a disconnect or a discard. The worker deletes older ones when it starts.

### 6.3 A row whose name is being saved

```mermaid
stateDiagram-v2
  [*] --> Settled
  Settled --> NameUnderWay: rename, new detail or Undo is sent
  NameUnderWay --> Settled: written, the row has the new name
  NameUnderWay --> Settled: refused, the row keeps its old name or stays a new row
  NameUnderWay --> InDoubt: no answer and no record of how it ended
  InDoubt --> Settled: the sheet's list is read
```

- **On screen, a row is tied to the name it has in the sheet.** A name under way is only text in the row's field. So a row of somebody else with the same name is always a row of its own, and the two are never mixed up. When the sheet already has the new name with this row's value, and no longer the old one, the change was made and only its answer is missing: that is one row, not two.
- **While the name is under way**, the user can go on typing, and can press Remove. The page keeps what the user has left or pressed, and sends nothing for this row.
- **Written:** what was kept goes out under the new name. A kept Remove is not made when somebody changed the value meanwhile (§6.1).
- **Refused:** what was kept goes out under the name the row still has in the sheet. A new detail that was refused has no row in the sheet: its name and value stay in the fields with the reason under them, and a Remove just takes it off the screen.
- **In doubt:** nothing kept is sent. The page takes the sheet's list, the typed text stays in its field as not saved, and leaving the field again sends it.

A name counts as written or refused only on the worker's word: its answer, or the record in the snapshot of how the last name changes ended (§7). That a change no longer waits is not enough. The record is also how a page learns the end of a change that waited, that lost its answer, or that another page made.

A new detail goes out when the user leaves its row, presses Enter or closes the page, so its name and value travel together.

## 7. The snapshot

| Field | Content |
| --- | --- |
| `details?: Detail[]` | The list of the last good read, or of the last write. Kept by a failed load of the same tracker, absent after a switch or disconnect until the next read. |
| `pendingDetails?` | The queued detail changes of the current tracker with their ids, in order, without the opaque row data of a `restore`. |
| `endedNames?` | How the last 20 renames, new details and Undos ended: the id of the change, and whether it was written or refused. Stored in the same step as the list it led to. A change that is not in it is in doubt (§6.3). |
| `rev?` | Rises with every stored copy. The answer to a load can reach a page after a copy that was stored later; the page leaves the older one alone. |
| `failed` entries of type `detail` | A detail change that failed with no caller waiting. Settings shows and acknowledges them; the board leaves them alone. |

`shownDetails(snapshot)` applies `pendingDetails` to `details` and is the only way a page gets the list. The snapshot lives in `storage.local`, which only extension pages and the worker can read (initial §7), and the copy for job sites is built field by field. A guard test puts a marker value in the details and looks for it in `sh:page`, in the answer of `page.load` and in every RPC a content script may call (M14).

## 8. The popup band

`bandOf(view, snapshot)` decides what the band shows. It is pure and covers PRD §5.3:

| Popup view (add-page §5) | Some value filled in | None filled in |
| --- | --- | --- |
| `loading`, `setup` | Hidden | Hidden |
| `signin` | Buttons | Hidden |
| `readonly` | Buttons | Hidden |
| `form`, `added`, tracker writable | Buttons and Edit | "Save what you paste often." and Add |
| `added`, tracker turned read-only | Buttons | Hidden |

- **Place.** The band is the last child of the popup's `main`, after the footer of either view, so it is last in the tab order. It never shrinks. The form body and the confirmation body are the parts that scroll within 600px. The button list is at most three rows high and scrolls inside.
- **Copying.** The click handler calls `navigator.clipboard.writeText` at once, looked up at that moment, with the value from the snapshot on screen. A document in focus with a user gesture needs no permission. The band has no fallback: a rejected call is the "Couldn't copy" outcome.
- **Outcome.** One outcome at a time, for 2 seconds, replaced by the next copy. Each click takes a number, and only the latest one may set the outcome, so a slow failure cannot overwrite a newer success. The outcome takes the place of Edit in a heading row of fixed height, and the button's icon box and border keep their size, so nothing moves.
- **Announcement.** The popup's one live region announces the outcome. When it ends the region is emptied, rather than read out the form's older message again.
- **Edit and Add** open Settings at the section (§10) and close the popup.

The band takes nothing from the job form and gives it nothing. It is a sibling in `Popup.svelte`, and the draft and `insertRow` never see it.

## 9. The Settings section

`src/ui/settings/my-details/` is a part of the settings feature: a section component, a row component and a controller. It sits after Appearance and before Statuses.

- **Rows have local identities.** A row on screen is not keyed by its name, so renaming it or saving it for the first time keeps focus and typed text.
- **Changes go to the worker at once, and the worker keeps their order.** The one exception is a row whose name is under way (§6.3). The answers are taken in the order of the changes. When the page goes away, the field in focus counts as left.
- **What is not saved yet belongs to the page, not to the section.** What is kept for such a row survives going to the board and back, and goes out from there. A text that was refused is still in its field on the way back, with its reason. When the user closes the page while there is such a text, Chrome asks whether to leave.
- **A wait is shown only when it lasts.** While Google answers at once, nothing extra appears. When the name has to wait in the queue, the row says "Saved once the name is saved." for a kept text, and "Removed once the name is saved." for a kept Remove.
- **The sheet's list is adopted between sends**, never over a field the user is typing in.
- **Saving on leave.** A field is saved on blur or Enter when its text changed. Switching to another window or tab also blurs a field: that saves changed text, but does not make an empty new row disappear, because the user has probably gone to copy its value.
- **Remove and Undo.** The row leaves the list at once and focus goes to Undo. A row whose name is under way stays until the name is settled, and leaves then. Undo goes to the worker with the id of the removal (§6.2).
- **Messages.** One status line under the list for outcomes, one alert under a row for its errors. Both exist before their text changes. A refusal stays in the status line beside the outcome of a later change until the user does something new. "Not saved yet" goes when nothing waits any more.
- **Read-only.** The same list as text, "Not set" for an empty value, no control. The status line stays, so a change refused because access was lost is still explained.

`Section.svelte` takes a description of several paragraphs and gives its heading `tabindex="-1"` and a scroll margin equal to the sticky header.

## 10. Opening Settings at the section

```ts
openAppPage("settings", { section: "my-details" });
// address: options.html#settings/my-details
```

1. The open page gets a hash change, or a new tab opens at the address (board §5.3). The view is the part before `/`.
2. `App.svelte` remembers the section until the Settings view is on screen. With a connected tracker it also leaves set-up or an unfinished Switch. Without one, set-up wins and the section is forgotten.
3. Settings scrolls the heading to just below the sticky header and focuses it.
4. The address is replaced with `#settings`, without a history entry. So a second Edit is a change of address again, and a reload does not jump.

`options.html?onboarding=1`, `#board`, `#settings` and `popup.html` mean what they mean elsewhere in the product (PRD §13.2).

## 11. Privacy and permissions

- Details are in the user's sheet, in the snapshot, while a change waits in the queue, and for up to a day in the rows kept for Undo. A failed change records the detail's name, never its value.
- Stillhunt writes to the clipboard on a click and never reads it. The manifest has no `clipboardWrite` or `clipboardRead`.
- The tooltip shows a value only on hover. The popup shows no value otherwise.
- The privacy page says, under "What is stored in your browser", that the copy of the tracker includes the details and that a removed detail is kept for up to a day, and, under "Who receives tracker data on LinkedIn pages", that the content script does not receive them. Its line about failed changes names the detail.

## 12. Public text

- The README and the homepage carry the line of PRD §12. The README counts five tabs and names `My details`.
- The homepage says that Stillhunt never deletes a job. "Never deletes a row" would not be true of the details tab.
- `docs/branding.md` §4 describes the band and its 32px buttons as the exception to the popup's 44px controls.
- `site/site.test.ts` asserts the homepage and privacy wording.

## 13. Source layout and import rules

- `src/tracker/details.ts` is pure like the rest of `src/tracker`. `details-ops.ts` imports only `src/tracker` and `src/errors.ts`.
- The popup and Settings share only `src/ui/shared/shown-details.ts`. Neither imports the other (add-page §10).
- `src/ui/settings/my-details/` and `src/ui/settings/sections/` do not import each other. The message for a write's outcome, which both need, is `src/ui/settings/outcome.ts`, at the root of the feature.
- Production lint zones enforce the two settings parts, like the board's parts (board §12).

## 14. Testing

| Layer | What |
| --- | --- |
| Unit, pure | `details.ts`: reading rules, limits, the overlay of every change. `details-ops.ts`: the edit for every change on every tab state. `shown-details.ts`, `bandOf`, address parsing, validators |
| Unit, controller | Band: the outcome timer and overlapping copies. Settings: a row whose name is under way (written, refused, in doubt, with a row of somebody else beside it), adopting the sheet's list, errors, new rows, Undo |
| Contract, both backends | Reading rules, each change, refusals that write nothing, extra columns and ignored rows unchanged, nothing written by load, `ensureSchema` and `ensureFormatting` |
| Sheets backend over the fake API | Request bodies: one cell, `stringValue`, the seed batch, grid growth, delete and restore with formulas and formats, displayed text, a tab added by hand |
| Service with the memory backend | Published details, a failed reload, waiting and failed changes, read-only, the content script guard |
| Component | Popup band in each state, Settings section, focus and accessible names, contrast pairs |
| E2E | Few, through page objects: band layout and scrolling within 600px, copying, Edit from an open page, one change end to end against a stand-in for Google |
| Live, opt-in | Text values round trip, delete and restore against the real API |

Manual checks are in LLD §9.

## 15. What can go wrong

The changes are: a new text (`set`), a new detail (`add`), Remove, and Undo of a Remove. They share one path, so they share the answers unless one is named.

| Case | What the user sees | What happens to the data |
| --- | --- | --- |
| The write succeeds, its answer is lost, it is retried | The section says that the change is saved when the tracker is reachable; then the list is right, without an error | Written once (§6.1), except for a very late request (Known limitations). Undo pressed in between brings the row back whole (§6.2). |
| Google is down, slow or signed out | The change stays in the list, marked as waiting | It waits in the queue, in order, also across a restart. After the retry cap it is dropped, and the Tracker section says so. |
| Google or the rules refuse the change | The reason, in the status line or under the row; typed text stays, also when a rename that waited is refused; a removed row comes back | Nothing is written. What the page kept for a row whose rename was refused goes out under the name the row still has; for a refused new detail nothing goes out (§6.3). All other changes go on. |
| Two changes overlap, or one starts before the other ended | Both outcomes; a refusal is not replaced by a later success | One after another in the order made, in the page and in the worker, also from two open pages. A change to a row whose name is being saved goes out only when that has ended (§6.3), so it cannot reach another row of that name. From another page that does not know of it yet, it is refused with the reason, and the typed text stays. |
| The page closes midway, or the user goes to the board | Nothing more in that page. A change that waited and is refused later shows the next time Settings opens. | Every change is with the worker since the field was left, and closing the page leaves the field. Only what was kept for a row whose name is being saved is not: it survives going to the board, and Chrome asks before the page closes. A page closed all the same loses that text, and a kept Remove is not made. Undo is gone with the section. |
| The worker stops midway | "Something went wrong. Try again.", then the list as it is, for which the page asks at once. After a removal, Undo is still offered. | The entry and what it found are stored before the request, so the next worker goes on as after a lost answer. If it is not known how a name change ended, what was kept for that row is not sent; the text stays in its field. |
| The sheet was changed elsewhere | The sheet's list, with a row of somebody else beside the one whose name is being saved; "“GitHub” is no longer in your sheet." when the row is gone, also when text was being typed in it | A change goes to the row that has the name now, and to no other. Undo is refused when the name was given to another value. |

**Known limitations**

- **Can overwrite data.** Two people who change the same value: the later one wins, as PRD §6 asks. The same holds for a value that waited offline.
- **Can lose data.** Text typed in the last field can be lost when the browser itself is killed, or when the page closes while the worker is starting and Chrome does not deliver its messages.
- **Can lose data.** A request has 20 seconds. When Google carries out a Remove only after that, and a retry has removed the row meanwhile, the row below it is deleted too, and the user is not told. Undo of a Remove can put the row back twice in the same way. Google Sheets cannot tie a deletion to what the row holds.
- **Can lose data.** A change is lost when the worker is killed in the moment before it stored it. The section says "Something went wrong. Try again." and shows the old text.
- **Can lose data.** Text typed in a row whose name is still being saved is lost when the user closes the page although Chrome asks, or when the browser is killed. Offline that lasts until the name is saved.
- **Can lose data.** When a new detail had to wait and is refused after the page was closed, because its name was added by hand meanwhile, the value typed for it is gone. The user is told that the detail couldn't be saved. With the page still open, the value stays in its field.
- Offline, a detail with a new name can't be removed until the name is saved.
- **Can lose data.** Undo brings back the notes on a removed row, but not comment threads: Google does not give them to Stillhunt with the row.
- A formula in the user's own column of a removed row comes back as it was written. If rows above were added or removed before Undo, it can point to another row.
- A refusal that comes while the user is on the board or after the page closed is told only if the change had been waiting.
- A row whose cells take over 200,000 characters comes back with its name and value only.
- A retry takes a row that another person gave the same name and the same value meanwhile for its own. The list then holds what was asked for, in their row.
- When the answer to a rename or a new detail is lost and the value of that row is then changed by hand, the retry reports the change as failed although it was made. Text kept for that row is then not sent: it stays in the field of a new detail, and is reported as not saved for a renamed one.
- When an answer is lost and the tab is then blanked by hand, the retry fills it with the predefined names and the change.

## 16. Risks

| Risk | Mitigation |
| --- | --- |
| Deleting a row deletes the wrong one when the sheet changes between the read and the write | The read and the write are one step of the worker, milliseconds apart, as for every other write. Undo restores the row that was deleted. |
| The band pushes form fields out of view | Only the form body scrolls; e2e checks the footer and the band at 600px with three rows of buttons. |
| A shared sheet shows personal data to others | Settings says so where the details are entered (PRD §6). |
| Chrome refuses the clipboard, for example when the popup loses focus | The outcome is shown in words and the button can be clicked again. |
