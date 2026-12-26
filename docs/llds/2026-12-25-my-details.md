# My details

Date: 2026-12-25. What to know before changing the code of this feature. Requirements: [PRD](../prds/2026-12-25-my-details.md). Design: [HLD](../hlds/2026-12-25-my-details.md).

## 1. Files

| File | Holds |
| --- | --- |
| `src/tracker/details.ts` | Types, limits, predefined names, error texts, `parseDetails`, `applyDetailChange`, `shownDetails`. |
| `src/backends/ops/details-ops.ts` | `detailsBase` (the table, seeded when the tab is missing or blank), `planDetail` (change → one cell, one row in or one row out), `applyDetailEdit`. |
| `src/backends/google-sheets/details.ts` | `changeDetail`: fresh metadata, read the tab, plan, one `batchUpdate`. |
| `src/ui/popup/details-band.svelte.ts`, `DetailsBand.svelte` | `bandModel` (what shows), `createCopier` (outcome and its two seconds), the markup. |
| `src/ui/settings/details/rows.ts` | `reconcile`: rows keep their identity and typed text while the sheet changes under them. |
| `src/ui/settings/details/controller.svelte.ts` | Save on leave, add, remove, Undo, messages. |
| `src/ui/settings/details/DetailsSection.svelte`, `DetailRow.svelte` | The section and one row. |

## 2. Rules that must not be broken

- Never write the tab on a read. Only a user's change creates it.
- Never send details to a content script: `toPageSnapshot` copies rows only.
- Values are stored and copied as text. Keep the plain-text number format on value cells.
- Never touch columns beyond `Value` except to move a whole row out and back.
- A row is addressed by name. Row numbers go stale between the read and the write.

## 3. Details

- **Missing tab metadata.** The Sheets session caches the tab list. A load that does not find `My details` in the cache reads the metadata again, because another computer may have created the tab.
- **Hand-typed numbers and dates.** A load reads unformatted values; when the tab holds a number or a boolean, it reads that tab once more formatted, so a value is what the sheet shows.
- **Removing the last grid row** needs a row appended first: Sheets refuses to delete every unfrozen row.
- **Restore** writes the removed cells back, not the trimmed text. A column the API did not describe falls back to the shown text.
- **The Settings overlay.** A change sent from the page is laid over the list, in order, until a snapshot arrives after its answer. Dropping one earlier than that shows an older change that is still in the list.
- **Drafts.** A field is edited when `nameDraft` or `valueDraft` is not null, set on `input`. Comparing the input's text with the saved text would take a sheet change for typing.
- **Pointer down.** A field's blur fires on the press. Saving, errors and the removal of an empty row wait for the release, so the click lands where it was aimed.
- **Focus leaving a row** is checked after a tick: a window that loses focus leaves the field focused, and its empty new row must stay.
- **A queued change that is refused later** is not in `sh:failed`. An open Settings page says the name is gone; a closed one says nothing, like the other settings writes.

## 4. Testing notes

- `test/contracts/backend/details.ts` runs the reading and writing rules on the memory and Sheets backends.
- `e2e/details.spec.ts` runs the built extension against the fake Sheets API: `e2e/pages/fake-google.ts` routes the service worker's Google calls to it and stubs the sign-in.
- The fake Sheets API does not compute formulas and keeps no notes; a restored formula reads as its text.
