# Stillhunt: product requirements (settings tidy-up)

Date: 2026-12-18. Extends the [initial PRD](2026-12-16-initial.md), the [add-page PRD](2026-12-17-add-page.md) and the [board PRD](2026-12-18-board.md); where they differ, this file wins. Sections cited as "initial §n", "add-page §n" and "board §n" are in those files.

## 1. Status mode default

- A new tracker's set-up (initial §4.1) offers the status modes in this order: **Status history (several labels)** first and preselected, **One status per job** second.
- In Settings, the **Status history** section lists the two modes in this order: **Keep history: every status, newest last** first, **Replace: one status per job** second. The radio shows the tracker's mode.

## 2. Statuses section

The **Statuses** section of the settings page (add-page §6) shows the tracker's labels:

- Each category appears with its colour square and its label pills. There are no job counts anywhere in the section: the board shows where jobs are.
- Labels the sheet lists without a valid category appear under a read-only **No category** group.
- The **New label** form's Category select lists only the tracker's categories. Every new label gets a category. With no categories the **Add label** button is disabled.
- **Labels found in your data** lists the labels used in rows but missing from the Statuses tab, with the text "These are not in your label list yet. Add puts a label under In progress." **Add** files the label under the category named "In progress" (matched ignoring case and extra spaces), or under the first category when there is none. With no categories there is no Add button.
- Categories, colours and label names are edited in the sheet (board §14).

## 3. Board status filter

A status filter in the board header, next to the date filter (board §5.1, §8):

- **Button text:** "Any status" with nothing picked; the label when one is picked ("No status" for jobs without a status); "N statuses" for several.
- **Popover:** a list of checkboxes. "No status" first, when some job has no status. Then each category's labels, in board column order, with the category's colour dot. Then under **Other**: Statuses labels whose category is not a board column, and the labels used in rows but not in the Statuses tab — including any picked label the Statuses tab does not list, so it can be unticked.
- Several labels can be picked. A job passes when its current label (the last one, board §3) matches any pick, ignoring case.
- Search, the date filter and the status filter combine with AND (board §8). **Clear** resets all three.
- The picks are kept in this browser with the date filter (board §8.2) and survive reloads.
- The picks are not tied to a tracker: after switching trackers they still apply, and Clear removes them.
- A card moved to a status that is not picked leaves the filtered board at once.
- Esc or a click outside closes the popover and focus returns to the button (board §12).