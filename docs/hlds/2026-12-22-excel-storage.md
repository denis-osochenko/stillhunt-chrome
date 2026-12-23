# Stillhunt: high-level design (Excel file storage)

Date: 2026-12-22. How the Excel file storage is built. Extends the [initial HLD](2026-12-16-initial.md) and the [job sites HLD](2026-12-19-job-sites.md); where they differ, this file wins. The product is in the [Excel storage PRD](../prds/2026-12-22-excel-storage.md).

## 1. Shape

The tracker lives in one of two backends. Google Sheets is unchanged. The Excel backend keeps the tracker in an `.xlsx` file the user chose; Chrome gives the extension a handle to that one file and nothing else. Stillhunt does not talk to Google for an Excel tracker.

The write rules of the Google backend (one board move, one status, the conflict check of the expected values) are the same for the Excel backend. The business rules live in one place, the in-memory write engine over a table document; each backend only loads and saves that document.

## 2. Parts

| Part | Role |
| --- | --- |
| xlsx codec | Reads and writes the `.xlsx` package: the parts Stillhunt changes, the parts it copies unchanged, the refusals of an unsafe file. No browser API. |
| Excel backend | Runs the in-memory engine on the file's document: read the file, apply the operation, write the file back when something changed. |
| File handle store | Keeps the browser's file handle for each stored Excel tracker in the extension's IndexedDB, so the service worker and the pages can both reach it. |
| Service | Connects, creates, reads and writes an Excel tracker without the write queue, and reports file problems as a read-only last good copy. |
| Pages | Set-up picks the file and creates or opens it; the board, popup and Settings show the file's state; the job-site button shows it too. |

## 3. Reading and saving

- Every operation reads the whole file, applies the change to what it finds, and writes the whole file back only when the content changed. A failed operation writes nothing.
- A read tidies the file (sorts rows, refreshes colour rules and dropdowns, adds missing tabs) and writes only when something was out of place.
- Changes are never queued. A change is saved at once or it fails, and the caller gets the failure.
- Formulas are kept with their rows. Stillhunt does not calculate them.
- Parts of the file that Stillhunt does not own (other tabs, charts, comments, formats) are copied unchanged. A file that holds something Stillhunt cannot keep safely is refused before anything is written.

## 4. File problems

Any problem reading or writing the file makes the tracker read-only and shows the last good copy with the reason. Chrome dropping access is handled apart: the page asks once more inside a click. The reasons are the ones of PRD §7.2; the worker reports them as the `File*` error codes.

## 5. Pages

- Set-up has a storage choice first. The Excel path picks a file with the browser's save or open dialog, looked up at the click, asks Chrome for write access before the file is read, and never writes before the user confirms.
- The board, popup, Settings and the job-site button show the file name as plain text and hide every link that would open a sheet.
- While an Excel tracker is open on a visible page, the file is read every 2 seconds, so a change made in Excel shows quickly. Google Sheets is never read this way.

## 6. Public text

The homepage, README, manifest description and privacy policy say that an Excel file is kept on the user's computer, that backup and sync are the user's job, and that Stillhunt sends nothing to Google for an Excel tracker.
