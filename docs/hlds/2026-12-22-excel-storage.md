# Stillhunt: high-level design (Excel file storage)

Date: 2026-12-22. How the [Excel file storage PRD](../prds/2026-12-22-excel-storage.md) is built. Extends the earlier HLDs, mainly the [initial HLD](2026-12-16-initial.md) and the [extension points HLD](2026-12-19-extension-points.md); where they differ, this file wins. Rules for changing the code: [LLD](../llds/2026-12-22-excel-storage.md). Sections cited as "PRD §n" are in the Excel file storage PRD.

## 1. Overview

The Excel file is a second storage backend, type `excel-file`, behind the same `BackendProvider` and `TrackerBackend` interfaces as Google Sheets. The worker stays the one owner of tracker state and does all file reading and writing. An extension page does only what needs a click: it opens the system file dialogs and asks Chrome for access.

```mermaid
flowchart LR
  subgraph Page["Extension page"]
    Pick["showSaveFilePicker, showOpenFilePicker"]
    Ask["requestPermission on a click"]
    Watch["1 s watch"]
  end
  subgraph Worker["Service worker"]
    TS["TrackerService"]
    BE["ExcelBackend"]
    OX["Workbook layer: zip, XML, sheets, styles, references"]
  end
  IDB[("IndexedDB: file handle by id")]
  Sync[("storage.sync sh:backend: type, id, name")]
  File["The .xlsx file"]
  Pick -- "handle" --> IDB
  Pick -- "tracker.inspect, create, open" --> TS
  Ask -- "tracker.refresh" --> TS
  Watch -- "tracker.check" --> TS
  TS --> BE
  TS --> Sync
  BE -- "handle by id" --> IDB
  BE --> OX
  BE -- "getFile, createWritable" --> File
```

## 2. Key decisions

| # | Decision | Why |
| --- | --- | --- |
| E1 | The worker reads and writes the file through a `FileSystemFileHandle` kept in IndexedDB. | One owner of tracker state, one serial chain, and job sites and the popup work without an open app page. IndexedDB is the only store that keeps a handle over a browser restart. |
| E2 | Our own small workbook layer instead of a spreadsheet library. It parses only the XML parts it needs and copies every other zip entry byte for byte. | Libraries rebuild the file from their own model and lose what they do not know (charts, comments, extensions). Nothing of the user's may be lost (PRD §3). No runtime dependency is added. |
| E3 | The same pure table operations as Google Sheets (`backends/ops/`), on a `TrackerDocument` read from the file. | The two storages cannot disagree on what a change means. |
| E4 | An Excel write bypasses the write queue: it runs on the serial chain and either succeeds or fails. | PRD §5: nothing waits to be saved later. |
| E5 | A write is read, change, check, replace. The file's stamp (modified time and size) is compared again right before writing; when it differs the whole write starts again from a fresh read. | A change by another program is never overwritten by an older copy. |
| E6 | Every reference to a job row is rewritten when rows move. References that cannot be kept right are refused when the file is read, not when a row happens to move. | A file is either usable or not; it does not become unusable in the middle of a move. |
| E7 | Every file problem has a `File…` error code, and any failed load of an Excel tracker makes the snapshot read-only. | The existing view-only paths in the UI then hide every control that writes. |
| E8 | Changed cells hold inline strings; the shared string table is only read. | An edit leaves no copy of the old text in the file, and unrelated parts stay untouched. |
| E9 | Our colour rules use a compact formula in Excel files. | Excel limits a formula to 8192 characters and a text in it to 255; the Sheets form repeats the normalised cell per label. |

## 3. Storage of the connection

| Store | Content |
| --- | --- |
| `storage.sync` `sh:backend` | `{ type: "excel-file", fileId, fileName }` for an Excel tracker. `fileId` is a random UUID made when the file is picked. |
| IndexedDB `sh-files`, store `handles` | The file handle under its `fileId`. Local to the browser. A browser that opens the file of the synced config stores its handle under that same id, so one computer does not disconnect another. The handles of files that are not the tracker are removed when a tracker is connected or disconnected. |

`sh:backend` syncs, the handle does not. A browser that has the config without the handle reports `FileNotHere`, and set-up asks for the file (PRD §7.3).

## 4. Workbook layer

`src/backends/excel-file/`, no DOM (the worker has none):

- **Container** (`container/`). `zip.ts` reads and writes the archive with `CompressionStream`; an unchanged entry is copied in its compressed form. `xml.ts` is a tree parser and serialiser that keeps attribute order, prefixes, comments and unknown elements. `package.ts` holds parts, relationships and content types.
- **Sheets** (`book/`, `format/`). `workbook.ts` opens and saves the workbook and refuses files it cannot keep; `sheet.ts` finds, creates and moves rows and cells; `cells.ts` converts cell values; `styles.ts` finds or adds the few styles we write and reads fills, theme and tint included; `number-format.ts` gives the text a number shows.
- **References** (`refs/`). `formula-refs.ts` finds and rewrites the cell references of one formula. `row-map.ts` says where each job row goes. `move-refs.ts` applies a row map to everything in the workbook that points at the tracker tab: formulas in every tab, defined names, charts, pivot sources, conditional formats, validations, links, comments, tables, filters, merged cells and form controls.
- **Look.** `rules.ts` writes our colour rules and dropdowns; `template.ts` makes a new workbook.

### 4.1 Reference rules

Rows 2 to the last non-blank row are the job rows. For a row change (an insert, a sort, or both):

| Reference | Becomes |
| --- | --- |
| One cell in a job row | The cell in the row's new place. |
| A range inside one job row | The same columns in the row's new place. When the list has only one job, only a formula in that row reads as "this row"; elsewhere it reads as the whole list. |
| A range that covers every job row | The same range, one row longer after an insert. |
| Whole columns, the header row | Unchanged. |
| Rows below the job rows | Shifted by an inserted row. |
| The range of a filter, the hidden filter name | Always from the header to the last job row. |
| The cells a colour rule, validation or similar applies to | Follow their rows; the list may split into several ranges. |
| A range over several job rows, but not all | Refused: `FileUnsupported`. |

Also refused: merged cells over several job rows, an array formula over several job rows, a table with a totals row, a what-if data table in the tracker tab, a pivot table placed on the tracker tab, a formula over several tabs at once, a relative defined name, text in the last row of the grid, a colour rule or dropdown on another tab that points at a job row relatively, and a digital signature.

A cell formula that is part of a shared group is written out in full before its row moves. `calcChain.xml` is dropped when rows move, and the workbook is marked to recalculate on opening when it has formulas.

## 5. Backend

`ExcelBackend` implements `TrackerBackend`:

- **`load`** reads the file and tidies it in memory: missing or blank side tabs get the seed, colour rules and dropdowns follow `Formatting version`, rows are sorted. The file is written only when one of these changed something. A failure to write is a failed load.
- **Writes** run the table operation on a fresh document, apply its edits to the workbook, sort, and replace the file once. A formula cell is never overwritten (`FormulaCell`).
- **`currentStamp`** and **`lastStamp`** tell the service whether the file differs from the last copy it read or wrote.

The file is replaced through `createWritable`: Chrome writes a temporary file and swaps it in on `close`; a failure before that aborts and leaves the file as it was.

### 5.1 Errors

| Code | Reason text | From |
| --- | --- | --- |
| `FileAccess` | access is needed | `queryPermission({ mode: "readwrite" })` is not `granted` |
| `FileNotHere` | the file has not been opened in this browser | No handle for the id |
| `FileMissing` | it was moved, renamed or deleted | `NotFoundError` |
| `FileLocked` | another program is using it | `NoModificationAllowedError`, `NotReadableError`, or the file keeps changing |
| `FileReadOnly` | it can't be changed | Any other failed write |
| `FileUnreadable` | it isn't a readable Excel file | Zip, XML or structure errors |
| `FileProtected` | it has a password | An encrypted workbook |
| `FileUnsupported` | it contains …, which Stillhunt can't keep safely | §4.1 |

None is retryable. The message of each is the reason in plain words; the UI adds the file name.

## 6. Service

- **Direct writes.** `TrackerService.write` hands an op for an Excel tracker to `direct-write.ts` instead of the queue. After a success the tracker is read again. After a failure with a `File…` code the stored snapshot becomes read-only with that error and `writeFailedAt`, so the notice stays until the next real read. A lock or a refused write cannot be seen by looking at the file, so `tracker.check` does not clear those two by itself.
- **Fresh enough.** For an Excel tracker `load({ maxAgeMs > 0 })` returns the stored snapshot when the file's stamp equals `snapshot.stamp`; age does not matter. A snapshot with `writeFailedAt` is returned as it is for `maxAgeMs`. `maxAgeMs: 0` always reads.
- **`tracker.check`** (page only) compares the stamp and the error state with the stored snapshot and reads the file only when they differ. The app page calls it every second while an Excel tracker is connected, and when it becomes visible.
- **Snapshot.** Two optional fields: `stamp` and `writeFailedAt`. A failed load of an Excel tracker sets `readOnly`.
- **Connection.** `tracker.inspect` takes the backend type; `tracker.create` takes the picked `fileId`. After a config change the factory tells every provider which id to keep (`retain`).

```mermaid
sequenceDiagram
  participant P as Extension page
  participant W as Worker
  participant F as File
  P->>W: tracker.setStatus
  W->>F: getFile, read, stamp A
  W->>W: table operation, conflict check, sort, build the new file
  W->>F: stamp again
  alt stamp is still A
    W->>F: createWritable, write, close
    W->>F: read again
    W-->>P: done, new snapshot
  else the file changed meanwhile
    W->>F: start again from a fresh read
  end
```

## 7. Pages

- `ui/shared/file-access.ts` is the only code that touches the file dialogs and `requestPermission`; components get it as `services.files`. `ui/shared/file-state.ts` turns a snapshot into `access`, `problem`, `notHere` or `ok`, and holds the words that differ between a sheet and a file.
- **Set-up** starts at the storage step. The Google steps are unchanged behind their card. Google's silent sign-in check runs only after that choice. The Excel steps are the file form, the write-permission step and the refused-file step.
- **Access** is asked for by **Allow** on the board and in Settings, and by **Add to tracker** and **Open board** in the popup. When the request is still open after 300 ms Chrome is showing its question, and the notice adds the "Allow on every visit" advice.
- **Links to the sheet** come from `sheet-url.ts`, which has none for an Excel tracker.
- **Job sites.** `toPageSnapshot` passes the error code and the reason. The Tracker button treats `FileAccess` as its normal state, and a click on it opens the board.

## 8. Accepted limits

| Item | Position |
| --- | --- |
| Using the file in Excel at the same time | Accepted by the PRD; the stamp check narrows the window to the moment of the write. |
| References built from text (`INDIRECT`, `OFFSET` from a fixed cell) | Not followed, as in Google Sheets. |
| Cached results of formulas and charts | Kept as last saved; Excel and Google Sheets refresh them on opening. |
| Zip64 archives | Refused as not readable. |
| Status labels over 200 characters | Not coloured in an Excel file: a text in a formula holds 255. |
| Pictures, shapes and charts placed on the tracker tab | Kept, but they stay where they are on the tab when rows move. |
