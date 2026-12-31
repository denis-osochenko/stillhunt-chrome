# Stillhunt

Stillhunt organises your job search in a spreadsheet you own, an Excel file or a Google Sheet, and shows it on the job sites you browse. It is a Chrome extension and does five things:

- **A tracker you own.** It creates, formats and colours an Excel file on your computer or a Google Sheet in your own Drive: one row per job, your own statuses and categories, rows coloured and sorted by status.
- **A board.** See every application on a board and move it along in a click; the spreadsheet stays yours.
- **Optional: job sites that know your search.** Turn it on per site and each job shows its current status from your tracker; jobs you have already dealt with are dimmed. Off until you turn it on.
- Add any job page to your tracker from the toolbar: paste the company and title, and Stillhunt adds the row.
- Keep what you paste often in your spreadsheet, and copy it from the popup in one click.

LinkedIn is the first supported site. After you turn LinkedIn on, the LinkedIn Jobs results list answers three questions at a glance:

- **Have I already dealt with this posting?** The card is strongly dimmed, with the reason.
- **Am I already talking to this company about another role?** The card is lightly dimmed, with the reason (for example `In tracker: HR screening · added 30 Oct`).
- **What is new?** Cards are sorted newest first, and postings under 12 hours old get a green background.

It also adds **Past 3 days** and **Past 2 days** to LinkedIn's **Date posted** filter. Picking one opens the same search with that window straight away; there is no need to press **Show results**.

Nothing is hidden. Dimmed cards stay readable and clickable.

## Is it safe?

Job sites may not welcome extensions that change how their pages look. Many extensions do exactly that on LinkedIn, and Stillhunt is built to stay on the quiet side: it never automates anything, never sends requests to LinkedIn on its own and never copies LinkedIn data anywhere. It only dims, labels and sorts job cards and adds two choices to the date filter, in your own browser. We believe that is safe, but LinkedIn may still restrict accounts that use such tools, so the decision is yours. You can turn it off at any time.

Your job site isn't listed? [Ask for it](https://github.com/denis-osochenko/stillhunt-chrome/issues/new?template=job_site_request.yml) or [add it yourself](https://github.com/denis-osochenko/stillhunt-chrome/blob/main/CONTRIBUTING.md#adding-a-job-site).

Stillhunt is an independent project. It is not affiliated with, endorsed by or sponsored by LinkedIn or Google.

## Install

1. Open the [Chrome Web Store page](https://chromewebstore.google.com/detail/stillhunt/gkmmglekedfpmfdjdlphpmkbogbcehjo) and click **Add to Chrome**.
2. Optional: pin the extension from the puzzle-piece menu so the popup is one click away; the board opens from the popup.

You need Google Chrome (or another Chromium browser with Manifest V3 support, version 140 or newer). A Google account is needed only if you keep your tracker in Google Sheets.

If you keep it in an Excel file, backing the file up and syncing it is up to you: save it in a folder your cloud storage already syncs, such as Google Drive, OneDrive, Dropbox or iCloud Drive. Some browsers don't let extensions open files, for example Brave with its default settings; there, use Google Sheets.

## Set up

The settings page opens when you install. It walks you through these steps:

1. **Choose where your tracker lives.** An **Excel file** on your computer (recommended) saves almost instantly, with no limits and no Google sign-in. **Google Sheets** keeps it in your Google Drive, opens on any device and needs a Google sign-in: Stillhunt asks for access to the files it creates or that you pick, and cannot see the rest of your Drive. You can switch later in Settings.
2. **Start a new tracker or use one you already have.** For a new one, choose how statuses work (one status per job, or a history of statuses), a name and a folder. For an existing one, pick the Excel file on your computer or the spreadsheet in the Google file picker. If it is not a tracker yet, Stillhunt shows what it would add and asks before it touches the file.
3. **Show your tracker on job sites.** Optional, off by default. Ticking LinkedIn makes Chrome ask for access to www.linkedin.com; you can change this later in Settings > Job sites.
4. **Done.** Open the board and start adding jobs.

## Use

After you turn LinkedIn on, open a LinkedIn job search (for example <https://www.linkedin.com/jobs/>). Stillhunt switches on once a list of job results appears, including when you get there by clicking around inside LinkedIn.

- The **Tracker** button (bottom left) re-reads your tracker. Hover it to see when it was last loaded and how many rows it has.
- If the button turns red it tells you why: **Set up tracker**, **Sign in again**, **Tracker error**, **Can't read this page** (LinkedIn changed its layout, so Stillhunt needs an update), **English only** (see below) or **Reload page** (Stillhunt was updated while the tab was open).
- Your tracker is an Excel file or a Google Sheet with five tabs: `Tracker` (one row per job), `Statuses` (your status labels and their categories), `Categories` (paint a category's `Color` cell to set its row colour), `Settings` and `My details` (names and values you copy from the popup). Rows are coloured and kept sorted by the category of their latest status. Add jobs and change statuses on the board, from the toolbar popup or in the spreadsheet itself.
- The **board** (the board icon in the toolbar popup) shows each job as a card in a column per status category. Drag a card to another status, use its ⋮ menu or open it. A status that is not in your list yet can be typed there, and is added to your list. Search, filter by date, edit a job's fields on its card, and add jobs with **+ Add job**. Changes go straight to your spreadsheet.
- The settings view (⚙ on the board, or Chrome's Options menu) shows your tracker, lets you change the status mode, add statuses ahead of time, switch or disconnect the tracker, and discard changes that could not be saved.

### With an Excel file

- Don't edit the file in Excel while you use Stillhunt. Changes made in both at the same time can be lost.
- Chrome may ask for access to the file again, for example after a restart. If it offers "Allow on every visit", choose it.
- If the file was moved, is open in another program or can't be read, the board turns read-only and says why. It shows the last copy until the file can be read again.
- On another computer, wait for your cloud storage to finish syncing, then open the same file there.
- To move a Google Sheets tracker to Excel, choose File > Download > Microsoft Excel (.xlsx) in Google Sheets, then **Settings > Switch tracker** and open the downloaded file.

### Matching rules

- Company and Title are compared after Unicode normalisation, trimming, collapsing spaces and ignoring upper and lower case. Accents written in different ways match, and hidden zero-width characters are ignored. Punctuation counts: `Engineering Manager - Spark` is not `Engineering Manager Spark`.
- A company written differently in the tracker (for example `NDA (Forsyth Barnes)` and `Forsyth Barnes`) does not match.
- LinkedIn replaces the posting time with "Viewed" once a card is clicked. A card you click during the session keeps its place. A card that already shows "Viewed" when the page loads has no known time and sorts after the timed ones.

### Limits

- LinkedIn in English only. On another language the button reads **English only**, sorting and the Viewed, Applied and Saved marks are off, and dimming from your tracker still works.
- Chromium browsers only. Only LinkedIn Jobs.

## Privacy

The full policy is at <https://denis-osochenko.github.io/stillhunt-chrome/privacy.html>. In short:

- There is no Stillhunt server, no analytics and no telemetry.
- Stillhunt has no access to any job site until you turn it on.
- With an Excel file, Stillhunt reads and writes only the file you choose and sends nothing to Google or anyone else. If you keep the file in a synced folder, your cloud storage uploads it, not Stillhunt.
- With Google Sheets, your tracker lives in your own Google Drive. Stillhunt asks for `drive.file` plus `openid`. `drive.file` is its only data access: it sees just the spreadsheets it created or you picked, and the folder you choose. `openid` only tells it which of your Google accounts signed in (an ID number, not your name, email or profile); that ID stays in this browser.
- A copy of the tracker is kept in your browser. Only Stillhunt's own content script, in an isolated world, receives company, title, status and date per row (never your notes, salary or links), and it shows them inside closed shadow roots. LinkedIn's page scripts do not receive them.
- Stillhunt never stores or sends LinkedIn data and sends no requests to LinkedIn.
- With Google Sheets it talks only to Google (sign-in, Sheets, Drive) and to one static page that hosts the Google file picker. With an Excel file it talks to nobody.

## Update

The Chrome Web Store updates the extension for you. A LinkedIn tab that was open during the update shows **Reload page**.

## Development

Setup, tests and the Google Cloud steps are in [CONTRIBUTING.md](CONTRIBUTING.md). Design: [requirements](docs/prds/2026-12-16-initial.md), [high-level design](docs/hlds/2026-12-16-initial.md), [low-level design](docs/llds/2026-12-16-initial.md). Excel file storage: [requirements](docs/prds/2026-12-22-excel-storage.md), [high-level design](docs/hlds/2026-12-22-excel-storage.md), [low-level design](docs/llds/2026-12-22-excel-storage.md). Report a problem in the [issue tracker](https://github.com/denis-osochenko/stillhunt-chrome/issues). Security reports: see [SECURITY.md](SECURITY.md).

## Licence

[PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and contribute, but you may not sell it. The source is available but this is not an OSI open source licence.
