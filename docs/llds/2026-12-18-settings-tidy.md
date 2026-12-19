# Stillhunt: low-level design (settings tidy-up)

Date: 2026-12-18. What to know before changing the code of this feature. Extends the [initial LLD](2026-12-16-initial.md), the [add-page LLD](2026-12-17-add-page.md) and the [board LLD](2026-12-18-board.md); where they differ, this file wins. Requirements: [PRD](../prds/2026-12-18-settings-tidy.md).

## 1. Files

- `src/ui/onboarding/controller.svelte.ts`: the set-up form's default `statusMode` is `"history"`, so the set-up step preselects Status history (PRD §1).
- `src/ui/settings/sections/StatusModeSection.svelte`: the History radio ("Keep history: every status, newest last") comes first, the Single radio ("Replace: one status per job") second; the radios show the tracker's mode, falling back to `mode ?? "history"` while the mode is unknown (PRD §1).
- `src/ui/settings/sections/LabelsSection.svelte`: the Statuses section — no job counts; the New label form's Category select has no empty option, so every new label gets a category; `addUnknown` picks the category named "In progress" by `fold` (`src/tracker/keys.ts`), else the first category (PRD §2).
- `src/ui/board/model/statuses.ts`: `passesStatus(selected, current)` — a row passes when its current label matches any pick; `statusOptions(schema, unknown, hasNoStatus, selected)` returns the popover's checkbox groups, each with `kind: "none" | "category" | "other"` and `color: string | null` (the category's colour, null for the other kinds; the component derives its dot tone from it). Other holds the schema labels whose category is not a board column, then the labels the sheet uses but Statuses lacks, then picks found nowhere else, deduped by fold; `statusFilterLabel(selected)` builds the button text (PRD §3).
- `src/ui/board/toolbar/StatusFilter.svelte`: the header button and popover, placed and closed like `DateFilter.svelte` (PRD §3).
- `src/ui/board/state/view-state.ts`: `statuses: string[]` stored in `sh:board` with the date filter; anything but an array of strings reads as `[]` (PRD §3).

## 2. Rules

1. `BoardView.statuses` holds label names as picked; `""` means No status and `[]` means no filter. Comparisons always use `fold`, so case and extra spaces never split a pick from a label.
2. `buildBoard` applies the search, date and status filters with AND; `total` counts before filtering, `visible` after (board LLD §2).
3. A parsed tracker with no "Status mode" row is in Single mode (`parseSettings`, `src/tracker/tabs.ts`); only the onboarding preselects History.
4. The status-filter popover's `#each` keys are `${kind}:${group}`, since a user category may be named "Other" or "No status".