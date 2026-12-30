# Stillhunt: product requirements (Excel file storage)

Date: 2026-12-22. Extends the [initial PRD](2026-12-16-initial.md), the [add-page PRD](2026-12-17-add-page.md), the [board PRD](2026-12-18-board.md), the [settings tidy-up PRD](2026-12-18-settings-tidy.md) the [job sites PRD](2026-12-19-job-sites.md) and the [my-details PRD](2026-12-25-my-details.md); where they differ, this file wins. Sections cited as "initial §n", "add-page §n", "board §n", "job sites §n" and "my-details §n" are in those files.

## 1. Product

The user chooses where the tracker lives:

- **Excel file (recommended, the default).** An `.xlsx` file on the user's computer. Stillhunt reads and writes the file directly and does not talk to Google at all. Backing the file up and syncing it is the user's responsibility, with any cloud storage they like; Stillhunt suggests a synced folder, for example Google Drive's, and does nothing more. This is the same on every operating system.
- **Google Sheets.** A sheet in the user's Drive, reached through Google's API, exactly as in the earlier PRDs. Nothing is removed from it.

Why: with Google Sheets one board move costs about 5 reads, and Google allows 60 reads a minute per user, so about 12 quick moves use up the limit and later changes wait. Every change also waits for the network. A file on disk has neither problem.

Both hold the same tracker: the same tabs, columns, labels, colours, order and settings (initial §5). The popup, the board, Settings, My details and job sites work the same on both, except where this file says otherwise.

## 2. Users

- **New job seeker.** Sets up a tracker without a Google sign-in. Keeps the file in a synced folder if they want a backup.
- **Busy job seeker.** Moves many cards in a row and must not hit a limit.
- **Browser-only job seeker.** Cannot or does not want to install anything, or uses several devices. Chooses Google Sheets.

## 3. Goals and principles

**Goals**

- A change to an Excel tracker is saved within 0.5 s with 2,000 rows, with no request limit.
- A new user gets from install to a working Excel tracker without signing in to anything in Stillhunt.
- The user understands, before choosing, what each option needs and where the data is.

**Principles.** All earlier principles hold. In addition:

- **The file is the only store.** As with the sheet (board §3), the browser keeps a copy to show, and the changes that are still on their way to the file (§5).
- **No silent data loss.** Every save reads the file first, applies the change to what it finds, and refuses on a conflict (board §7.5). A save replaces the file whole or not at all. A change that is not saved is always reported. Everything in the file that is not Stillhunt's (tabs, columns, formulas, formats, comments, charts) is kept. Using the file in Excel at the same time is outside this promise, and the user is told so (§4.2, §4.5).
- **Say what Stillhunt cannot see.** Chrome gives Stillhunt one file and its name, not its folder. Stillhunt never claims that the file is backed up or synced, and says plainly that this is up to the user.
- **One answer to every file problem.** Any error reading or writing makes Stillhunt read-only, says why, and offers set-up again (§7.2). Only Chrome withdrawing file access is treated apart, because it is routine and one click fixes it (§7.1).

**A failure even if everything else works:** a lost or damaged tracker file; a user who believes the file is synced when it is not; a permission question on every use.

## 4. Onboarding

Set-up (initial §4.1) starts with the storage choice. The Google sign-in moves behind the Google Sheets choice.

| Step | Excel file | Google Sheets |
| --- | --- | --- |
| 1 | Where should your tracker live? (§4.1) | The same |
| 2 | – | Sign in with Google |
| 3 | Create or open (§4.2) | Create or open |
| 4 | Name and place (§4.3), or pick a file (§4.4) | As initial §4.1 |
| 5 | Show your tracker on job sites (job sites §5) | The same |
| 6 | Done (§4.5) | Done |

### 4.1 Storage choice

```text
Where should your tracker live?
Either way it's yours: a normal spreadsheet you can open, edit and keep.

┌ Excel file                    Recommended ┐  ┌ Google Sheets                             ┐
│ A file on your computer. Changes save     │  │ A sheet in your Google Drive. Nothing     │
│ almost instantly, with no limits and no   │  │ to install, and it opens on any device.   │
│ Google sign-in.                           │  │ Changes take a moment, and Google limits  │
│ Backup and sync are up to you: keep it in │  │ how many you can make per minute.         │
│ a folder your cloud storage syncs, such   │  │                                           │
│ as Google Drive, OneDrive or Dropbox.     │  │ Needs a Google sign-in.                   │
└───────────────────────────────────────────┘  └───────────────────────────────────────────┘

You can switch later in Settings.
```

- Each card is a button that goes to the next step. Excel file comes first and carries the "Recommended" tag. Nothing is created here.
- The order, the tag and the text are the same on every operating system.
- **A browser that does not let extensions open files** (for example Brave with its default settings): the Excel card is disabled and reads "This browser doesn't let Stillhunt open files. Use Google Sheets, or Google Chrome." Google Sheets gets the tag.

### 4.2 Create or open (Excel)

| Choice | Text |
| --- | --- |
| **Create a new tracker** | "A new Excel file, set up and ready. Name and place come next." |
| **Open an existing tracker** | "Pick an Excel file you already use." |

Under the choices, for both: "**Don't edit this file in Excel while you use Stillhunt. Changes made in both at the same time can be lost.**"

"Wrong Google account?" is not shown. **Back** returns to the storage choice.

### 4.3 New Excel tracker

```text
New tracker
Status mode   (o) Status history (several labels)   ( ) One status per job
File name     [Job tracker 2026-12          ].xlsx

┌ Tip: save it in a synced folder ─────────────────────────────────────┐
│ Keeping it backed up and in sync is up to you. The easy way: save it │
│ in a folder your cloud storage already syncs, such as Google Drive,  │
│ OneDrive, Dropbox or iCloud Drive.                                   │
└──────────────────────────────────────────────────────────────────────┘

[Choose where to save]   Back
```

- **Choose where to save** opens the system save dialog with the name filled in. Saving there creates the tracker. Closing the dialog returns to the form.
- Any folder is accepted. The tip is advice, not a condition, and links to no service.
- **Existing files.** Choosing an existing file in the save dialog empties it at once, before Stillhunt can look at it; the system's own "Replace?" question is the only guard. So the form says, under the button: "Already have a tracker file? Go **Back** and open it; saving over it erases it."

### 4.4 Open an existing Excel file

- The system file dialog shows `.xlsx` files only. Closing it returns to the choice.
- Then as for a spreadsheet in initial §4.1: a file with `Company` and `Title` opens at once; any other is previewed with what would be added, and nothing is written before **Use this file**.
- Chrome asks once more for permission to change the file. Refused: "Stillhunt needs to change this file to keep your tracker." with **Try again** and **Pick another**.
- Files that are refused, with nothing written:

| File | Message |
| --- | --- |
| Password-protected | "“<name>” has a password, so Stillhunt can't read it. Remove the password in Excel, or pick another file." |
| Not a readable `.xlsx` | "“<name>” isn't an Excel file Stillhunt can read. In Excel, save it as .xlsx and try again." |
| Holds something Stillhunt could not keep unchanged when saving, or uses the name of one of its tabs for something else (the job list itself, a chart sheet) | "“<name>” contains <what>, which Stillhunt can't keep safely. Pick another file, or create a new tracker." |

- **An Excel file downloaded from Google Sheets** (File > Download > Microsoft Excel) opens like any other, with its labels, colours and settings. This is the way to move a Google Sheets tracker to Excel.

### 4.5 Done

```text
All set
Tracker: Job tracker 2026-12.xlsx

Good to know
• Chrome may ask for access to this file again. If it offers "Allow on every visit", choose it.
• Don't edit this file in Excel while you use Stillhunt. Changes made in both
  at the same time can be lost.
• On another computer, wait for your cloud storage to finish syncing, then open the same file there.

[Open board]
```

The three notes are also in Settings (§6). There is no link to the file (§8).

## 5. Reading and saving

- **Read:** when an extension page opens, when it becomes visible again, on Refresh, after every save, and within 2 s of a change made to the file by another program while an extension page is open. Job sites show the last good copy and read the file only while Stillhunt has access.
- **Every read tidies the file, as with Google Sheets** (initial §5.5, §6). Whenever Stillhunt reads a compatible file, one that reads with no errors, it sorts the rows, updates the colours and adds missing tabs. Opening Stillhunt, **Refresh** and every other read do exactly the same. The file is written only when something was out of place. A file that does not read cleanly is not written.
- **Save:** changes run one at a time, in order, and each is written to the file at once. "Saved" is shown only after that. As with Google Sheets (initial §4.5), a change that cannot be written because of the file or the access to it waits in this browser and is saved when the file is back: within 2 s while an extension page is open, else when the next one opens. The user sees "Not saved yet" with the reason, and how many changes wait. For a job from the popup: "Saved here. Can't use “<name>”: <reason>. The job will be added when the file can be used again." A change that waited 7 days is dropped, and the user is told.
- **A change that is refused** for what it is, for example a conflict, behaves as "any other failure" in the earlier PRDs: the card goes back (board §7.5), the popup keeps what was typed (add-page §4.2), and the message gives the reason.
- **Deleting a detail** (my-details §6) deletes its row, as Excel does it: the rows below move up, and formulas, charts, links and tables follow. A formula that pointed at exactly this row shows `#REF!`. **Undo** puts the whole line back in its place, with the user's own columns, formats, comments and links. When the file contains something that points at the tab and that Stillhunt can't keep right, Remove is refused: "Can't remove <name>: the file contains <what>, which Stillhunt can't keep safely. Delete the row in Excel."
- **References.** As in Google Sheets, formulas, charts and named ranges keep pointing to the same jobs when rows move. A file with references Stillhunt cannot keep right is not compatible, and is handled like any other content it can't keep (§4.4).
- **Formulas.** Stillhunt does not calculate. A formula cell shows the result last saved in the file, with the note "Formula in the file. Updates when the file is opened in Excel or Google Sheets." The file is marked so that they recalculate it on opening.
- **Two computers.** If both change the file before the cloud storage has synced, it may keep two copies. Stillhunt cannot see the second one and does not merge them. The Done step and Settings warn about it.

## 6. Settings

The **Tracker** section shows the storage type next to the name, for example "Job tracker 2026-12.xlsx · Excel file". For an Excel tracker:

- The line "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs." and the notes of §4.5.
- **Set up again** when there is a file problem (§7.2).
- **Switch** starts at the storage choice (§4.1), for both types. Waiting changes are asked about first, as with Google Sheets. Switching copies no data; the choice step then says "Your current tracker stays where it is. To bring its jobs along, open a copy of it as an existing tracker." with "How to move a Google Sheet to Excel" expanding to: "In Google Sheets choose File > Download > Microsoft Excel (.xlsx), save it where you want to keep it, then open it here."
- **Account** is replaced by one button, **Disconnect**: "Stillhunt forgets this file. The file itself is not changed." Waiting changes are asked about first: "Some changes are not in the file yet. If you disconnect now, they are lost for good.", with **Discard and disconnect** and **Keep them**. It also gives back job-site access, as in job sites §9.
- Finishing a switch from Google Sheets to Excel also signs out of Google. Switching back asks for the sign-in again.

An existing Google Sheets user sees no change and no suggestion to switch, apart from the new choice under **Switch**.

## 7. File access and file problems

### 7.1 When Chrome withdraws access

Chrome drops access when the last Stillhunt tab closes and when the browser restarts, unless the user chose "Allow on every visit". Stillhunt asks for it back only on a click, and where possible on a click the user makes anyway. The user does not go through set-up again for this.

| Where | Without access |
| --- | --- |
| Popup | The form shows as usual, from the last good copy. **Add to tracker** and **Open board** ask for access as part of the click. If it is refused, the add fails and what was typed is kept. |
| Board and Settings | Read-only, from the last good copy, with the notice "Allow access to “<name>” to see the latest copy and make changes." and **Allow**. |
| Job sites | The last good copy is used. The Tracker button stays in its normal state; its hover text says "Showing the copy from 14:05. Open Stillhunt to update it." Clicking it opens the board. |

If Chrome shows its own question, the notice adds: "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again."

### 7.2 Any other problem reading or writing

There is one state for all of them: the file is missing, moved, renamed, locked by another program, not writable, damaged, or holds something Stillhunt can't keep.

- **Board and Settings** become read-only (as add-page §4.3: controls that write are hidden) and show the last good copy with the notice "Can't use “<name>”: <reason>. Showing the copy from 14:02." and a **Set up again** link. **Set up again** opens set-up at the storage choice (§4.1).
- **Popup:** the same message and **Set up again**, no form.
- **Job sites:** the last good copy is used, and the Tracker button shows `Tracker error` (initial §4.2) with the reason.
- **Reasons,** in plain words: "it was moved, renamed or deleted", "another program is using it", "it can't be changed", "it isn't a readable Excel file", "it contains <what>, which Stillhunt can't keep safely".
- **My details:** Settings shows the list as text. The popup still copies from the last good copy, without **Edit**. Both also hold without access (§7.1).
- **Getting out of it:** any later read that succeeds, for example **Refresh** after closing Excel, makes Stillhunt editable again and saves what waits (§5). **Set up again** with the same file does so too.

### 7.3 Another computer

- **One tracker per Chrome profile**, as with Google Sheets: switching or disconnecting on one computer applies to every computer that uses the profile. Before a switch to Excel the page says "This changes the tracker on every computer that uses this Chrome profile."
- A computer that has never opened the file shows set-up at **Create or open** (§4.2) with the line "Your tracker is the Excel file “<name>”. Open it on this computer." The popup shows the same line with **Set up tracker**.

## 8. Differences on screen

Chrome gives extensions no way to open a file on the computer or to show its folder. So for an Excel tracker the file name is shown as plain text where it tells the user which tracker they are looking at, and every button or link that opens the sheet is hidden. The name is always the full file name, for example "Job tracker 2026-12.xlsx"; one too long for its place is cut short, with the full name as the tooltip. Nothing changes for Google Sheets.

### 8.1 Every place that opens the sheet

| # | Place | Google Sheets | Excel file | What is left |
| --- | --- | --- | --- | --- |
| 1 | Board header, under "Stillhunt" | Tracker name ↗, a link | **File name**, plain text, no ↗ | The same line, not clickable. |
| 2 | Settings header | **Open sheet** | **Hidden** | "Settings" and **← Board**. The name is in the Tracker section just below. |
| 3 | Settings, Tracker section | Tracker name, a link | **File name**, plain text, followed by "Excel file" (§6) | The one place with the hint "On your computer, in the folder where you saved it." |
| 4 | Set-up, Done step | Name, and **Open sheet** | **File name**, no link | The notes of §4.5 and **Open board**, already the main button. |
| 5 | Popup, after adding a job | **Add another** (quiet) and **Open sheet** (filled) | **Hidden** | **Add another** alone, at the right of the footer and filled, so the footer still has one main button. The board is one click away in the popup header. |
| 6 | Popup, "Already in your tracker" notice | Hint and **Open sheet** | **Hidden**, hint changed | "Change the company or title to add a different role. To update this one, find it on the board." |
| 7 | Board, Add job dialog, the same notice | Hint and **Open sheet** | **Hidden**, hint changed | "Change the company or title to add a different role. To update this one, close this and open its card." |
| 8 | Popup, view-only tracker | Text and **Open sheet** | **Screen not used** | A file that can't be changed shows the file problem message with **Set up again** (§7.2), so the popup never ends without an action. |
| 9 | Card menu | **Open row in sheet ↗** | **Hidden** | **Open details** is always there, and **Open link ↗** when the job has a link. A read-only board shows only these. |
| 10 | Card panel, top band | **Open row in sheet ↗** | **Hidden** | The column name at the left and ✕ still at the far right. No row number is shown: it means nothing without the sheet open. |

The popup header ("Adding to <file name>") shows the name as plain text for both types.

### 8.2 Wording

"Sheet" and "spreadsheet" become "file" wherever a text speaks about the user's tracker:

| Place | Excel file |
| --- | --- |
| Settings, Tracker | "The Excel file your jobs are kept in." |
| Settings, Adding jobs | "Saved in the Settings tab of your file, so every browser uses them." |
| Settings, Board | "Column order and when a job needs a nudge. Saved in your file." |
| Settings, Job sites | "Saved in your file; Chrome asks for access in each browser." |
| Settings, Statuses | "… from the Categories tab in your file …" |
| Settings, My details | "Kept in the My details tab of your file, so anyone who can open the file can read them." and "“GitHub” is no longer in your file." |
| Board, refresh tooltip | "Reload from file" |
| Board, a move that meets a conflict | "Globex changed in the file. Showing its current status." |
| Card, duplicate tooltip | "Two rows share this company and title. Edit one of them here or in the file." |
| Panel notes | "Number or date in the file", "Changed in the file.", and the formula note of §5 |

Google sign-in, account and rate-limit messages never appear with an Excel tracker.

## 9. What the extension writes

As initial §6, add-page §7, board §13 and job sites §11, into the file. In addition:

| When | What |
| --- | --- |
| Create an Excel tracker | A new `.xlsx` with the four tabs of initial §5 and the My details tab, seed, header style, filter, dropdowns and colour rules. They look and work the same in Excel and in Google Sheets. |

## 10. Public text

- **One line:** "Stillhunt organises your job search in a spreadsheet you own, an Excel file or a Google Sheet, and shows it on the job sites you browse."
- **Manifest description:** "Organise your job search in an Excel file or Google Sheet you own. Optionally, see each job's status on job sites like LinkedIn."
- **Store listing name:** "Stillhunt – job search tracker in Excel or Google Sheets".
- **README and homepage:** set-up starts with the storage choice; requirements say that a Google account is needed only for Google Sheets, and that backing up and syncing an Excel file is up to the user.
- **Privacy policy:** with an Excel tracker Stillhunt reads and writes only the file you choose and sends nothing to Google or anyone else. If you keep the file in a folder your cloud storage syncs, that service uploads it under your agreement with it. The browser keeps a copy and a reference to the file; the file's name and the storage type sync through your Chrome profile. The Google sections apply to Google Sheets only.

## 11. Not covered

- Syncing or backing up the Excel file, checking that its folder is synced, showing sync status, or help with a particular cloud storage.
- Finding or merging conflict copies made by cloud storage.
- Copying a tracker between Google Sheets and Excel with one click.
- Reaching the Excel file through Google's API, or from a device without the file.
- `.xls`, `.xlsm`, `.csv`, Numbers and OpenDocument files.
- Suggesting Excel to existing Google Sheets users.

## 12. Approach

Chosen: **the file is the tracker.** Stillhunt holds Chrome's permission for one file and, for every change, reads it, checks it and writes it back. It is a second storage backend next to Google Sheets, with the same rules for conflicts.

Considered and rejected:

- **The Excel file in Drive through Google's Drive API.** Nothing to install, but it needs the sign-in and the network for every sync, and replaces the whole file with no dependable protection against a simultaneous edit.
- **The tracker lives in the browser and the file is a synced copy.** Hides file problems best, but edits made in Excel would have to be merged in, and a merge mistake loses data.
- **A folder permission instead of one file.** Could detect conflict copies, but gives Stillhunt access to everything in that folder.
- **A companion desktop app.** Would keep access without questions, but is a second thing to install, sign and update.

What a throwaway test showed (Chromium 161 on a Mac; the restart also in the owner's Chrome):

| Question | Result |
| --- | --- |
| Can the extension's background code read and write the file? | Yes, while it has access; about 0.1 s for a tiny file. |
| Does access survive closing the last tab or a restart? | Not by itself. |
| Does a click in the popup bring it back? | Yes, without a Chrome question, and it carries over to the board. Chrome may change this, so §7 also works when it asks. |

## 13. To check before release

| Check | If it fails |
| --- | --- |
| "Allow on every visit" is offered to an extension and lasts across restarts | Remove that advice from §4.5 and §7.1. |
| With the file open in Excel, on Windows and on a Mac, a read or save by Stillhunt either works or shows the state of §7.2, and never damages the file | Fix before release. Changes overwritten by using both at once are accepted; the user is warned. |
| A file created by Stillhunt keeps its colours, dropdowns and filter in Excel and in Google Sheets, and after being edited and saved by each | Fix before release. |

## 14. Acceptance

How the finished feature is checked: in a browser, against the built extension, through what the user sees and through the file itself. How it is built inside is free, except for the names and browser calls in §14.2 and §14.3.

### 14.1 Must-have and nice-to-have

The feature is accepted when every must-have holds.

| # | Must-have | From |
| --- | --- | --- |
| M1 | Set-up starts with the storage choice. A new Excel tracker is created without a Google sign-in, in both status modes. | §4.1–§4.3 |
| M2 | The new file is a valid `.xlsx` with the four tabs of initial §5 and the My details tab, the seed, header style, filter, dropdowns and colour rules. | §9, initial §5 |
| M3 | Closing a file dialog changes nothing and returns to the step before it. | §4.3, §4.4 |
| M4 | An existing tracker file opens at once, with its labels, colours and settings. A file without `Company` and `Title` is previewed, and nothing is written before **Use this file**. | §4.4 |
| M5 | A password-protected file and a file that is not a readable `.xlsx` are refused with their message and stay byte for byte the same. | §4.4 |
| M6 | Adding a job from the popup and from the board, moving a card and editing a job are saved to the file at once, with the right row, dates and status history. | §5, board PRD, add-page PRD |
| M7 | Every read sorts the rows, updates the colours and adds missing tabs. A file with nothing out of place is not written. | §5 |
| M8 | A save keeps what is not Stillhunt's: extra tabs and columns, formulas, cell formats, comments, links and the user's own conditional formatting. A file that has these is opened, not refused. Charts, named ranges and references to moved rows are kept right, or the file is refused with the message of §4.4; they are never damaged. | §3, §5 |
| M9 | A change made to the file by another program is picked up, and is not overwritten by the next save. A change that conflicts with it is refused and reported. | §3, §5, §8.2 |
| M10 | Several changes made quickly one after another are all saved, in order. | §3, §5 |
| M11 | Withdrawn access: the last good copy is shown read-only with **Allow**, and one click brings editing back. In the popup, **Add to tracker** asks as part of the click; if access is refused, what was typed is kept. | §7.1 |
| M12 | Any other file problem: read-only, the reason, and **Set up again**. A later successful read makes Stillhunt editable again. A failed save leaves the file as it was and is reported; the change waits and is saved when the file is back. | §5, §7.2 |
| M13 | The tracker is still there after a browser restart. | §7.1 |
| M14 | No request goes to Google while an Excel tracker is used. | §1, §10 |
| M15 | Google Sheets works as before. | §1, §6 |
| M16 | My details works as in its PRD, in the file: values stay as typed, a detail is deleted with its row, and Undo puts the whole line back. | §5, my-details PRD |

Everything else in this file is nice-to-have for acceptance, though still part of the feature. That includes the save time of §3, the exact wording of §8.2, hiding every link of §8.1, the disabled card of §4.1, switching and disconnecting (§6), another computer (§7.3) and the public text (§10).

### 14.2 Names on screen

- A control's accessible name is its text in this file, for example "Choose where to save", "Use this file", "Allow", "Set up again" and "Disconnect". The two storage cards are buttons whose names start with "Excel file" and "Google Sheets". The name field is labelled "File name" and its value has no `.xlsx`.
- Notices and errors have the role `alert` or `status`.
- Controls that exist today keep their role and name: the choices of §4.2, the status modes, the popup's fields and buttons, the board's columns, cards and card menu, and the Settings sections. The exceptions are the texts this file changes.
- The addresses stay: `options.html?onboarding=1`, `options.html#board`, `options.html#settings` and `popup.html`.

### 14.3 Browser calls

A test cannot click through the system's file dialogs, so it replaces the browser's functions with ones that return a test file. For this to work:

- Files are chosen only with `window.showSaveFilePicker` and `window.showOpenFilePicker`, looked up at the moment of the click. The proposed name goes in `suggestedName`. If the functions do not exist, the browser is one that does not let extensions open files (§4.1).
- The file is read and written only through the handle these return, with its standard methods: `getFile`, `createWritable`, `queryPermission` and `requestPermission`. The handle's `name` is the file name.
- The product has no switch, setting or special build for tests.
