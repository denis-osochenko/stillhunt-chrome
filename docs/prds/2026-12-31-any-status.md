# Any status

Date: 2026-12-31. Extends the [initial PRD](2026-12-16-initial.md), the [add-page PRD](2026-12-17-add-page.md) and the [board PRD](2026-12-18-board.md); where they differ, this file wins. Sections cited as "initial §n", "add-page §n" and "board §n" are in those files.

## 1. Product

Every job search has steps of its own: "Phone screen", "Pair coding", "Referred". The user can set any of them at the moment they need it, wherever a status is set: by typing it, or by dropping a card on **New status**. They do not have to leave the job to prepare the status in Settings or in the sheet first.

It succeeds when moving a job to a status that does not exist yet takes one gesture: open the status field, type the name, press Enter.

## 2. Principles

- **One gesture for finding and adding.** The user types what they want. If the status exists, they pick it; if not, they add it in the same list. There is no separate "create" mode.
- **What exists comes first.** Matching statuses are shown above the offer to add a new one, so the list does not fill up with near-copies.
- **Always with a category.** The category decides the column, the colour and the place in the sheet. It is always shown before the status is added, and one is already chosen, so it costs nothing when the choice is right.
- **A new status is a real status.** It joins the `Statuses` tab, so it has a colour and is offered for every other job. The extension does not create one-off statuses.
- **Nothing extra is written.** A new status is saved only together with the job that uses it.

## 3. The status picker

One picker sets the status in the popup form, the board's add dialog, the card panel and the card menu. It takes the place of the dropdown of add-page §4.2 and board §7.3, and of the **All statuses** list of board §7.2.

```
 Status
┌──────────────────────┐
│ Phone screen|        │
└──────────────────────┘
┌──────────────────────────────────────────┐
│ Add “Phone screen” as a new status under │
│   (o Phone screen)                 Saved │
│   (o Phone screen)               Applied │
│ ▌ (o Phone screen)           In progress │  highlighted
│   (o Phone screen)                 Offer │
│   (o Phone screen)                Closed │
└──────────────────────────────────────────┘
```

### 3.1 Open

- Closed, the field shows the current status in its category's colour.
- When it opens, the field becomes a text box with the cursor in it and the placeholder "Find or add a status". The list opens under it.
- With nothing typed, the list shows every status, grouped by category in board column order (board §9.1). The current status is marked and highlighted, so Enter changes nothing. In the card menu, where "No status" is not offered, nothing is highlighted for a job without a status, and Enter does nothing until the user picks a row.
- A status that is used in the sheet but missing from the `Statuses` tab is listed too, under "In progress" (initial §5.4 fallback).
- The empty choice, "No status", is offered in the popup form and the add dialog, and in the panel only for a job without a status.

### 3.2 Type

- Typing filters the list to the statuses that contain the text, ignoring case, accents, spaces and punctuation: `tech-int` finds "Tech interview". Symbols such as `+`, `#` and emoji count, so `C++` does not find every status with a "c". The matching part is marked.
- When statuses match, the first one is highlighted, or the one whose name is exactly the text. "No status" is highlighted only for a text that it starts with, so typing "sta" and Enter does not empty the field.
- **Offer to add.** Unless the text is the name of a status in the `Statuses` tab (ignoring case and extra spaces, initial §5.2), the list ends with one row per category, in the same order. Each row shows the new status in that category's colour, and the category's name. The heading is "Add “Phone screen” as a new status under", or "Or add “interview” as a new status under" when other statuses match.
- When nothing matches, the "In progress" row is highlighted. A tracker without that category highlights the first one.
- A tracker with no categories shows a single row, "Add “Phone screen”", and the status is added without a category.
- Typing the exact name of a status that is used in the sheet but missing from `Statuses` offers both: the status as it is, and adding it under a category.

### 3.3 Pick

- Enter or a click on a row picks it and closes the list.
- Esc, or a click outside, closes the list and changes nothing; the typed text is dropped. In the panel and the add dialog, Esc closes only the list.

### 3.4 Names

- The name is trimmed and extra spaces inside it become one. The user's capitals are kept. Control characters that come along with pasted text are left out: nobody can see them, and an Excel file cannot hold them.
- Up to 100 characters; the field does not accept more.
- A name cannot contain a comma, a semicolon or a line break, because the sheet uses them between statuses. The text box turns a line break in pasted text into a space, so only the other two are ever refused there. While the text has one, the list shows only "A status can't contain a comma or semicolon: the sheet uses them between statuses." and Enter does nothing.
- A name that is longer than its card, zone or menu is cut off there with "…"; the card panel shows more of it.
- The name is stored as text: one that starts with `=` or looks like a number or a date comes back unchanged.

## 4. Where it is used

### 4.1 Card panel

Picking a status in the panel is a move (board §7.5). The list is wider than the field when the field is narrow, and may cover the fields below it.

### 4.2 Card menu

- **Move to · most used** is as in board §7.2.
- **Other status… ▸**, in place of **All statuses ▸**, opens the picker in a fly-out, with the text box at its top.
- The cursor is in the text box as soon as the fly-out is opened with a click, Enter or the right arrow key. Opening it by hovering does not move the cursor, and the fly-out stays open while the pointer crosses other items for a moment on its way to it.

### 4.3 Dragging a card

- While a card is dragged, every category column shows one more zone at its bottom, **+ New status**, under the zones for its statuses. It is lower than they are and has no pill, so it does not compete with them. It is always in sight: in a low window the zones above it scroll. The message of an earlier move is hidden during a drag, because it would cover this zone.
- Dropping a card there puts the card at the top of that column with a text box in place of its status pill, in the column's colour, the cursor in it and the placeholder "Name the status". The column gives the category, so the user only types the name.

```
┌ IN PROGRESS 4 ────────────┐
│ ┌───────────────────────┐ │
│ │ Spotify               │ │
│ │ Backend Engineer      │ │
│ │ (o Phone screen|    ) │ │
│ │ Enter to save, Esc to │ │
│ │ cancel                │ │
│ └───────────────────────┘ │
```

- Nothing is written until the name is confirmed.
- A click or a drag elsewhere reaches the card that was under the pointer when the button went down: the naming ends, and the board changes, only with the click or after the drag.
- An open card panel that lies over the board stays aside until the naming ends, as it does during the drag.

| The user | What happens |
| --- | --- |
| Presses Enter with a name | The job moves to the new status (§5). |
| Clicks elsewhere with a name typed | The same as Enter. |
| Presses Esc, or leaves with no name or with a name that is not allowed (§3.4) | The card goes back to where it was. |
| Types the name of an existing status | The line under the box reads "You already have this one, under Closed. Enter uses it." Enter moves the job to that status, in that status's own column. Without a category the line reads "You already have this one. Enter uses it." |
| Closes or reloads the page, or leaves the board with the browser's Back | The card is back where it was. |

- The rules for names (§3.4) are the same; the message about commas is shown under the text box.
- The No status column has no zones (board §7.1).

### 4.4 Popup and add dialog

- Picking a new status only fills in the field. Under it a line reads "New status. It joins your list under Applied when you add the job." The line stays while the job is being added. The status is added to the tracker by **Add to tracker**, together with the job.
- **Clear**, or picking another status, forgets the new one.
- The draft (add-page §4.2, board §7.4) keeps the new status and its category.
- In the popup the list opens below the field, and the popup may grow up to Chrome's limit of 600px to make room. The list may cover the footer and the My details band while it is open, and scrolls inside itself when it is longer. Closing the list returns the popup to its height.

### 4.5 View-only trackers

The status is plain text and nothing can be added (add-page §4.3).

## 5. Adding a new status

- **Together or not at all.** The row in `Statuses` and the job's new status, or the new job, are saved in one step. If the job cannot be saved, for example because it changed in the sheet, the status is not added either.
- **Where it goes:** a new row at the end of the `Statuses` tab, with its category. Existing rows are not changed or moved.
- **At once in the extension:** the status is offered for every other job right away, also while the change is waiting to be saved. If two waiting changes use the same new status, it is added once, and it is added even when the first of them fails.
- **Colours and order** follow as for any status: the row in the sheet gets its category's colour and place, and job sites show it in that colour.
- **The message** after a move reads "Moved Wrike to Phone screen, a new status under In progress" with **Undo**.
- **Undo** puts the job back (board §7.5), and also removes the status from `Statuses` if this move added it, its row is unchanged and still the last one, and no job uses it, now or in its history. Otherwise the status stays.
- **Offline, signed out or a slow Google:** as for any change, it waits and is saved later (board §7.5). Undo of a waiting move cancels both the move and the new status.
- **The tracker changed meanwhile:**
  - The status was added in the sheet in the meantime, perhaps under another category: the sheet's row counts, no second one is added, and the job gets that status.
  - The chosen category was renamed or removed: the status is added with an empty category and so counts as "In progress" (initial §5.4 fallback).

## 6. Settings

Statuses can also be added ahead of time with **Add label** and from "Labels found in your data" (initial §4.3). **Default status** (add-page §5.1) offers only the statuses in the tracker.

## 7. Accessibility

- The picker works fully from the keyboard: the arrow keys move through the rows while the cursor stays in the text box, Enter picks, Esc closes.
- Screen readers get the field's name "Status", the highlighted row, its category, and how many statuses match.
- A row to add a status is named in full: "Add Phone screen under In progress".
- The message about names that are not allowed is announced.
- After a pick or Esc, focus returns to the field, or to the card's menu button. After naming a dropped card, focus goes to that card. It stays with the card when the saved copy sorts it into another place, and when the change is refused and the card goes back.
- Dragging is not needed to add a status: the card menu and the panel do the same.
- Enter that confirms a word in an input method (for example Japanese) does not pick a row.
- All colour pairs meet 4.5:1 in both themes; the category is always written, not told by colour alone.

## 8. What the extension writes

Added to initial §6, add-page §7 and board §13:

| When | What |
| --- | --- |
| A job is moved to a new status, or added with one | One row at the end of `Statuses`, in the same save as the job's change. |
| Undo of such a move | That row removed, if §5 allows it, in the same save as the rest of the undo. |

This holds for Google Sheets and Excel trackers alike. No new permission is asked for.

## 9. Not covered

- Renaming, removing, reordering or recategorising statuses. This is done in the sheet.
- Adding categories or changing colours.
- Editing or deleting earlier entries of a job's status history.
- One-off statuses that are not added to `Statuses`.
- Setting a new status as the default for new jobs in Settings.
- Guessing the category from the name.
- Setting a status from a job site's page.

## 10. Approach

Chosen: **type it, in the status field itself.** A clickable prototype compared three pickers in the panel, the card menu and the popup.

Considered and rejected:

- **"+ New" beside each category of a plain list.** The category is clear, but the list gets busier, there is no search, and nothing stops the user from adding a status they already have.
- **A "New status…" row that opens a small form.** Familiar, but it has the most steps, and it treats a new status as an exception.
- **Add every new status under "In progress" without asking.** The fewest steps, and what typing in the sheet does, but "Referred" or "Ghosted" would land in the wrong column without a word.

The browser's own dropdown cannot hold a text box, so the picker is built by us. The price is that its keyboard and screen reader behaviour (§7) is ours to get right.

## 11. Public text

The README's board line and its Settings line mention that statuses can be added while moving or adding a job.

## 12. Acceptance

The feature is accepted when every must-have holds, checked in a browser against the built extension, and through what is in the sheet or the file.

| # | Must-have | From |
| --- | --- | --- |
| M1 | In the panel, the card menu, the popup and the add dialog, the user can type a name that does not exist, press Enter, and the job gets that status. | §3, §4 |
| M2 | Every existing status can still be found and picked in each of these places, by mouse and by keyboard alone. | §3, §7 |
| M3 | The category is shown before the status is added, "In progress" is highlighted when nothing matches, and any other category can be picked instead. | §3.2 |
| M4 | The name of an existing status, in any case and with extra spaces, never creates a second one. | §3.2, §5 |
| M5 | Dropping a card on **+ New status** and typing a name moves the job to that status in that column's category. Esc, or no name, puts the card back and writes nothing. | §4.3 |
| M6 | The status and the job's change are saved together: after a conflict or any other failure, neither is in the tracker. | §5 |
| M7 | In the popup and the add dialog, nothing is written before **Add to tracker**, and the draft keeps the new status and its category. | §4.4 |
| M8 | Undo restores the job and removes the status it added, but never a status that a job uses or that was there before. | §5 |
| M9 | A change made offline is saved later with its new status, once, also when several waiting changes use it. | §5 |
| M10 | A name with a comma or a semicolon is refused with its message, and a pasted line break becomes a space. Names that look like a formula, a number or a date come back unchanged. | §3.4 |
| M11 | The new status has its category's colour on the board and in the sheet, in Google Sheets and Excel trackers alike. | §5, §8 |
| M12 | A view-only tracker offers no way to add a status. | §4.5 |
| M13 | In the popup the whole picker can be reached within 600px, also when the My details band is shown. | §4.4 |

Everything else in this file is part of the feature but does not block acceptance.
