# My details

Date: 2026-12-25. What to know before changing the code of this feature. Extends the [initial LLD](2026-12-16-initial.md); where the two differ, this file wins. Requirements: [PRD](../prds/2026-12-25-my-details.md). Architecture: [HLD](../hlds/2026-12-25-my-details.md).

## 1. Rules that must not be broken

1. **Reading writes nothing.** Only `editDetails` creates or changes the tab. Never add it to `ensureSchema`, formatting or sorting.
2. **Absent is not empty.** `schema.details` is left out for a missing or blank tab and is `[]` for a tab with only its header. Do not default one to the other outside the Settings section.
3. **The user's cells are not ours.** A change writes the one cell it names. Ignored rows and extra columns stay as they are.
4. **Rows of this tab may be deleted**, and only the named row, only on Remove. No other tab loses rows.
5. **Details never reach a content script.** `toPageSnapshot` and `page.load` have tests for it.
6. **Values go out as `stringValue`** (`cellData`), never through `values.update` with `USER_ENTERED`.

## 2. `details-ops.ts` and `details-tab.ts`

- `editDetails(table, change)` returns the new table and a `step` (`none`, `create`, `cells`, `insertRow`, `deleteRow`). The memory backend takes the table; the Sheets backend turns the step into requests. A new kind of change goes into the op, so that both behave the same (`test/contracts/backend/details.ts` runs against both).
- `editDetailsTab` reads with fresh metadata, because it needs the grid size: users trim empty rows and columns, so the requests append what is missing.
- Sheets refuses to delete the last row that is not frozen; `deleteRequests` appends a row first.
- An inserted row takes its format from the row above, or from the row below when the row above is the header.
- `rowFormulas` reads the tab with `FORMULA` only when the removed row has cells of the user. The formula in a Value cell is not kept: the detail's value is its text.
- A Value cell with a formula is replaced by the text when the user changes that value in Settings.

## 3. The Settings controller

- A `Row` keeps its identity through a rename, so the focus stays in its field. `reconcile` matches rows to details by every name the sheet may have for the row (`Hold.names`).
- `take` ignores a snapshot older than the newest one seen. After each write the controller reads the stored snapshot itself: the worker stores it before it answers, but the change event may arrive later.
- `sent` holds the texts on their way. Without it, Enter followed by leaving the field would write twice.
- The fields show a text on one line (`shown`), as an input drops line breaks; `saved` and `sent` keep the breaks made in the sheet. A change is a difference from the text shown, so leaving an untouched field never writes.
- `commit` gets the reason: `move` (to the row's other field) keeps a new row without a name quiet, `leave` drops a blank one. Going to the buttons under the list counts as `move`, because a row that disappears would move the button away under the pointer; the buttons' own `focusout` drops the row.
- A refused write shows its reason at the row, and the text stays; leaving the field again retries it. `RowNotFound` goes to the line under the list, as the row is gone.
- `src/ui/settings/shared/outcome.ts` turns outcomes into text for this section and the ones in `sections/`.

## 4. Popup

- `PopupServices.copy` looks up `navigator.clipboard` at the click. There is no fallback: a refusal is shown.
- The visible outcome is `aria-hidden`, because the live region says the same. The region has `aria-atomic="false"`, so a copy does not repeat the form's last outcome.
- The button area is 8px taller than three rows: room for the focus ring, which the scroll container would cut.

## 5. Known limits

- After a reload of the Settings page, a change that is still queued is not shown until it is written.
- A queued change that fails is reported by the section only while its page stays open; it is not in `sh:failed`, which lists job changes.
- Undo of a queued removal that got through meanwhile puts back the name and the value, not the user's extra cells.

## 6. Testing notes

- `test/helpers/details-world.ts` is a tab behind a worker for the section's tests: offline, refusals, held answers and edits by hand.
- The fake Sheets API supports `deleteDimension`, formulas in any tab and column formats; `api.sheet(title)` is the stored tab, for a test that edits it like a user.
- `e2e/my-details.spec.ts` checks what needs a browser: the clipboard call on a click, the 600px limit, the focused heading below the fixed header.
