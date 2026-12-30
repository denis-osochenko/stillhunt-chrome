# My details

Date: 2026-12-25. Extends the [initial PRD](2026-12-16-initial.md), the [add-page PRD](2026-12-17-add-page.md) and the [board PRD](2026-12-18-board.md); where they differ, this file wins. Sections cited as "initial §n", "add-page §n" and "board §n" are in those files.

## 1. Product

Application forms ask for the same few things every time: a name, a phone number, a LinkedIn or GitHub link. **My details** keeps them as name and value pairs in the tracker. The popup shows the names, one click copies a value to the clipboard, and the user pastes it wherever it is needed.

It succeeds when copying a detail takes two clicks from any page: the toolbar icon, then the detail.

## 2. Principles

- **One click in the popup.** Chrome closes the popup when the user clicks back into the page, so every copy starts from a freshly opened popup. Nothing has to be unfolded first.
- **Separate from the job.** Details belong to the user, not to the job being added. They sit outside the form and below its buttons, and are never part of what **Add to tracker** writes.
- **Only what is filled in.** The popup shows a detail only when it has a value. Settings shows all of them.
- **Copy only.** Stillhunt never fills in a form and never reads the page to guess a field.

## 3. The details

A detail is a **name** and a **value**. Values are plain text, not only links.

- **Predefined names**, in this order: `Full name`, `Email`, `Phone`, `LinkedIn`, `GitHub`, `Website`. They start without a value. They are ordinary details: the user can rename or remove any of them, and a removed one does not come back.
- **Own details:** the user adds as many as needed.
- **Name:** required, trimmed, up to 40 characters, unique ignoring case and extra spaces.
- **Value:** optional, trimmed, one line, up to 500 characters. It is not checked for being a link, an email or a phone number, and is copied exactly as stored.

## 4. In the sheet

A **My details** tab, one row per detail:

| Name | Value |
| --- | --- |
| Full name | Alex Morgan |
| Phone | +48 555 010 199 |
| LinkedIn | https://linkedin.com/in/alex-morgan-example |
| Website | |

- **Row order is the order** in the popup and in Settings. The user reorders by moving rows in the sheet.
- The tab can be edited by hand. Changes reach the extension on its next read of the tracker (initial §4.5).
- **Values are stored as text.** A leading `+` or `0` in a phone number survives, and a value starting with `=` is not run as a formula.
- **Reading:** a row without a name is ignored. When two rows have the same name, the first one counts and the other is ignored. The rest of the tab (extra columns, ignored rows) is left untouched.
- **When the tab is created:**
  - A new tracker is created with the tab and the predefined names.
  - An existing tracker gets the tab on the user's first change in Settings → My details, with the predefined names and that change. It is never added on open or on read. Until then Settings shows the predefined names without values.
  - A completely blank tab is treated like a missing one. A tab with only its header row means the user removed every detail, and stays that way.

## 5. The popup

### 5.1 Place and look

A band in the header's pine colour at the very bottom of the popup, below the footer with **Clear** and **Add to tracker**. The header and this band frame the form.

```
┌──────────────────────────────────────────┐
│ [#] Stillhunt                    (board) │  pine
│ Company / Title / Link                   │  pine
├──────────────────────────────────────────┤
│ Status [o Saved   v]  Salary [       ]   │
│ + Add a note                             │
├──────────────────────────────────────────┤
│ [Clear]              [Add to tracker]    │
├──────────────────────────────────────────┤
│ My details                          Edit │  pine
│ [Full name ⧉] [Email ⧉] [Phone ⧉]       │  pine
│ [LinkedIn ⧉] [GitHub ⧉]                 │  pine
└──────────────────────────────────────────┘
```

- **Heading row:** "My details" on the left (13px semibold, `--sh-bar-text`), **Edit** as an underlined text button on the right (`--sh-bar-muted`). Edit opens Settings at the My details section.
- **Buttons:** one per detail with a value, in sheet order, wrapping onto new lines with 8px gaps. Each holds the name and a 14px copy icon. 32px tall, 8px corners, 14px semibold, `--sh-bar-text` on a faint paper tint with a `--sh-bar-line` border, the same look as the settings header's **Open sheet** button. This height is an exception to the popup's 44px controls (branding §4), so that six details fit in two rows.
- The whole button is the click target, not only the icon.
- A name too long for one line is cut with an ellipsis. Hovering a button shows its value as a tooltip.
- **Padding:** 12px on top, 16px at the sides and bottom.
- **Both themes** use the same band, because the pine bar does not change with the theme.
- **Height:** the popup stays within 600px. When space runs out, the form fields scroll first; the footer and the band stay in view. The band shows up to three rows of buttons and scrolls inside itself beyond that.

### 5.2 Copying

| Outcome | The button | The heading row |
| --- | --- | --- |
| Copied | Turns solid paper with pine text; the copy icon becomes a check | "LinkedIn copied" in place of **Edit** |
| Failed | Keeps its colours, with a paper border | "Couldn't copy LinkedIn" in place of **Edit** |

- The outcome shows for 2 seconds, then the band returns to rest. Copying another detail replaces it at once and restarts the 2 seconds.
- Buttons do not change size, so nothing moves.
- The popup stays open, so the user sees the confirmation.
- Copying does not change the job form or its draft (add-page §4.2).
- Copying works offline and needs no new permission.

### 5.3 In each popup state

| State (add-page §4.2) | The band |
| --- | --- |
| No tracker connected | Not shown |
| Not signed in, or sign-in lapsed | The details of the last good copy, without **Edit**. Not shown when there is no copy or no detail has a value. |
| Read-only tracker | The details, without **Edit**. Not shown when no detail has a value. |
| Connected, some values filled in | The details and **Edit** |
| Connected, no value filled in | One row: "My details", under it "Save what you paste often.", and an **Add** button on the right that opens Settings at the My details section |
| Confirmation after adding a job | As for Connected, below the confirmation's footer |

## 6. Settings

A **My details** section on the existing Settings page, right after **Appearance** and before **Statuses**. Settings stays one scrolling page; the section is not a page or tab of its own.

**Getting there:**

- **From the popup:** **Edit**, or **Add** when nothing is filled in (§5.3). Settings opens scrolled to the section, with its heading just below the fixed header and keyboard focus on the heading. If a Stillhunt page is already open, it is used instead of opening another one.
- **From the board:** the board's Settings button opens Settings at the top, as always. My details is the third section, a short scroll down.

Its description is "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup." and, as a second paragraph, "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them."

- **The list:** one row per detail in sheet order, with a **Name** field (160px), a **Value** field (the free width) and a remove button with a bin icon. An empty value shows the placeholder "Not set". One pair of column headings, Name and Value, sits above the list.
- **Saving:** a field saves when the user leaves it or presses Enter, if its text changed. There is no Save button. The line under the list then reads "GitHub saved."
- **Add a detail** (outlined button under the list) appends an empty row and puts the cursor in its Name. It saves when the user leaves the row or presses Enter, and nothing is written until it has a name. A new row left without a name and a value disappears.
- **Remove** takes the detail out at once, without a question. The line under the list reads "GitHub removed." with **Undo**, which puts it back in its place with its value. Undo is offered until the next change in the section or until the page closes.
- **While a new name is being saved**, other changes to that row wait for it: a value typed meanwhile and **Remove** follow as soon as the name is saved or refused. When that takes long, for example offline, the row says "Saved once the name is saved." or "Removed once the name is saved."
- **Errors** appear under the row and nothing is written until they are fixed; the typed text stays in the field:
  - Name left empty: "Give this detail a name."
  - Name already used: "“GitHub” is already in the list."
- **A write that cannot reach Google now** says it will be saved when the tracker is reachable, and a failed one shows the reason, like the other sections (initial §4.3).
- **The detail changed in the sheet meanwhile:** a change is applied to the row with that name. If that row is gone, nothing is written, and the section says "“GitHub” is no longer in your sheet." and shows the current list. A **Remove** that had to wait is not made when the value was changed meanwhile, and the section says "“GitHub” has another value now, so it was not removed."
- **Read-only tracker** (add-page §4.3): names and values as plain text, "Not set" for an empty value, no write controls.
- Below 720px wide, the section's heading and list stack, and Name and Value stay side by side.

## 7. Accessibility

- Each popup button is named "Copy LinkedIn". The outcome is announced through the popup's one live region.
- The check icon and the words tell the outcome, never the colour alone.
- In the popup the band comes last in the tab order, after the footer. Focus stays on the button after copying, and Company keeps the initial focus.
- Every Settings field has its own accessible name: "Name", "GitHub value". The remove button is named "Remove GitHub". After a removal, focus moves to **Undo**.
- All colour pairs meet 4.5:1 in both themes.

## 8. Privacy

- Details live in the user's own sheet, and in the copy of the tracker kept in this browser. They are never sent to a job site: Stillhunt's content script does not receive them.
- Stillhunt writes to the clipboard only on a click, and never reads it.
- Anyone the sheet is shared with can read the details. Settings says so where they are entered (§6).
- The privacy page states, under "What is stored in your browser", that the copy of the tracker includes the details the user saved, and, under "Who receives tracker data on LinkedIn pages", that the content script does not receive them.

## 9. What the extension writes

Added to initial §6:

| When | What |
| --- | --- |
| Create a tracker | The My details tab with the predefined names and no values. |
| Settings: the first change on a tracker without the tab | The My details tab with the predefined names and the change. |
| Settings: a name or value changed | That one cell. |
| Settings: a detail added | A row after the last one. |
| Settings: a detail removed, or Undo | That row, removed or put back in its place. |

## 10. Not covered

- Filling in application forms, or suggesting a detail for the field on the page.
- Reordering details in Settings (rows are moved in the sheet).
- Values with several lines, such as a cover letter; files, such as a CV.
- Several sets of details, for example one per language.
- Copying details from the board or from a job site.
- A keyboard shortcut per detail.
- Carrying details over when the user switches to another tracker.

## 11. Approach

Chosen: **a tab of its own in the sheet, and a pine band below the popup's buttons.**

Considered and rejected for storage:

- **The Chrome profile.** Private when the sheet is shared, and independent of the tracker, but the user could not see or edit the details in the sheet.
- **Rows in the Settings tab.** No new tab, but the details mix with the app's settings, need a name prefix that is easy to break by hand, and are awkward to reorder.

Considered and rejected for the popup:

- **Between the form and its buttons.** Reads as part of adding the job.
- **Below the buttons on the form's own background.** The separation is weak, most of all in the dark theme.
- **A foldable strip, or a button in the header.** Costs an extra click on every copy.
- **Rows showing the values.** Five details already push form fields out of view.

## 12. Public text

The README and the homepage mention it in one line: "Keep what you paste often in your sheet, and copy it from the popup in one click."

## 13. Acceptance

How the finished feature is checked: in a browser, against the built extension, through what the user sees and through what is in the sheet. How it is built inside is free, except for the names and browser calls in §13.2 and §13.3.

### 13.1 Must-have and nice-to-have

The feature is accepted when every must-have holds.

| # | Must-have | From |
| --- | --- | --- |
| M1 | The popup shows one button per detail that has a value, in sheet order, below the footer. One click copies exactly the stored value. | §2, §5.1, §5.2 |
| M2 | The outcome of a copy, done or failed, is shown in words for 2 seconds and is replaced by the outcome of the next copy. The popup stays open, and what was typed in the job form is kept. | §5.2 |
| M3 | The band follows the state of the popup: with **Edit**, without it, with **Add** when nothing is filled in, or not shown. After a lapsed sign-in the details of the last good copy can still be copied. | §5.3 |
| M4 | **Edit** and **Add** open Settings at the My details section, with keyboard focus on its heading, and use a Stillhunt page that is already open. | §5.1, §6 |
| M5 | A new tracker is created with the My details tab: its header and the six predefined names, without values. | §4, §9 |
| M6 | On a tracker without the tab, or with a completely blank one, Settings shows the predefined names, and opening or reading writes nothing to it. The first change creates the tab with the predefined names and that change. A tab with only its header row stays empty. | §4 |
| M7 | A changed name or value is saved when the user leaves the field or presses Enter, and only that cell is written. A new detail is written after the last row, once it has a name. | §6, §9 |
| M8 | **Remove** takes out the detail's row at once, and **Undo** puts it back in its place with its value. | §6, §9 |
| M9 | Values are stored as text and come back unchanged: a leading `+` or `0`, a value that starts with `=`, a value that looks like a number or a date. | §3, §4 |
| M10 | A name that is empty or already used, ignoring case and extra spaces, is refused with its message. Nothing is written, and the typed text stays. | §3, §6 |
| M11 | A tab edited by hand is read by the rules of §4: row order, rows without a name, repeated names. Extra columns and ignored rows are unchanged after every kind of change in Settings. | §4 |
| M12 | When the sheet changed meanwhile, a change goes to the row that has the name now. If no row has it, nothing is written, and Settings says so and shows the current list. | §6 |
| M13 | On a read-only tracker, Settings shows the details as text and offers no control that writes. A change that Google refuses, or that cannot reach Google, is reported in the section. | §6 |
| M14 | The details are not in anything that Stillhunt's content script can read, and adding a job writes none of them. The extension asks for no new permission. | §2, §5.2, §8 |

Everything else in this file is nice-to-have for acceptance, though still part of the feature. That includes the sizes, colours and height of §5.1, the tooltip, the order of focus in §7, the wording that §13.2 does not name, and the public text (§8, §12).

### 13.2 Names on screen

- A control's accessible name is its text in this file: "Edit" and "Add" in the band, "Add a detail" and "Undo" in Settings. A copy button is named "Copy" and the detail's name, a remove button "Remove" and the detail's name (§7).
- In Settings the section has a heading "My details". Every name field is labelled "Name" and holds the name. A value field is labelled with the saved name and "value", such as "GitHub value"; in a new row that has no saved name yet it is labelled "Value".
- The outcomes, errors and messages quoted in §5.2 and §6 are shown word for word. Those of the popup are in an element with the role `status`; those of Settings are in one with the role `alert` or `status`.
- Controls that exist today keep their role and name.
- The addresses stay: `options.html?onboarding=1`, `options.html#board`, `options.html#settings` and `popup.html`.

### 13.3 Browser calls

A test cannot sign in to Google or look into the system's clipboard, so it puts stand-ins in their place. For this to work:

- Google is reached as today: with a token from `chrome.identity.getAuthToken`, through the documented methods of the Google Sheets API v4 and the Google Drive API v3, at their public addresses. The tab is titled `My details`.
- The connected tracker is stored as today, so that a tracker connected before the feature still works after it.
- The clipboard is written with `navigator.clipboard.writeText`, `navigator.clipboard.write` or `document.execCommand("copy")`, looked up at the moment of the click.
- The product has no switch, setting or special build for tests.
