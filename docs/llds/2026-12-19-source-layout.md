# Stillhunt: low-level design (source layout)

Date: 2026-12-19. Where a file goes and how it is named. Extends the [initial LLD](2026-12-16-initial.md); where the two differ, this file wins.

## 1. Where a new file goes

Folders:

1. A folder is one nameable thing: a layer (`tracker`), a feature (`ui/board`), or a part of a feature (`ui/board/panel`).
2. A folder holds at most 12 non-test files under `src/ui` and 20 elsewhere in `src`. A folder over the cap is split by part, never by kind.
3. A file used by one part lives in that part. Used by two or more parts of a feature: the feature's `shared/`. Used by two or more features: `ui/shared/` (logic) or `ui/kit/` (components).
4. Parts of a feature do not import each other. They import the feature's `state/`, `model/` and `shared/`. The feature root imports the parts it mounts; no part imports the root. `state/` imports no part and not the root. A test file is exempt: a test in a part may mount the feature root.
5. Nothing is nested deeper than `src/ui/<feature>/<part>/file`.
6. A part gets its own folder only when it holds three or more files; fewer stay in the feature root or its `shared/`. No folder of one or two files is made for symmetry.
7. No new barrel `index.ts`: `ui/board/model/index.ts` (it builds the board, so it is a module, not a barrel) is the only `index.ts`.

Names:

1. `PascalCase.svelte` is a component; `kebab-case.ts` is a module; `.svelte.ts` holds runes.
2. A file is named for its concept, never for a bucket: no `utils`, `helpers`, `common` or `*-logic` files in `src/`.
3. A name may repeat across folders only when it means the same thing in each: a role (`types.ts`, `controller.svelte.ts`, `services.ts`, `App.svelte`, `main.ts`, `index.html`) or the same concept at another layer (`dates.ts` and `columns.ts` in `tracker/` and `ui/board/model/`). Otherwise the two files take distinct names.

Imports:

1. Imports inside a feature or layer stay relative.
2. Imports that cross a layer or a feature use the `@/` alias WXT defines for `src/` (`@/service/contract/snapshot`), and `@@/` for the repo root (`@@/test/helpers/until`).
3. Code outside `src/` and `test/` (`picker/`, `site/`, `tools/`, `e2e/`) imports by relative path.

## 2. Tests

1. A test sits beside its subject and carries its name: `StatusFilter.svelte` → `StatusFilter.test.ts`; `edits.ts` → `edits.test.ts`; `controller.svelte.ts` → `controller.svelte.test.ts`.
2. One subject, several test files: `<subject>.<aspect>.test.ts` (`tracker-service.pending.test.ts`, `Board.perf.test.ts`). With runes: `<subject>.<aspect>.svelte.test.ts`.
3. A test that needs the whole feature mounted is named for the root component and what it checks: `Board.layout.test.ts`.
4. Test files are capped at 800 lines. Over that, split by aspect.
5. Setup shared by several test files is written once, in `test/helpers/<feature>.ts` (`test/helpers/board.ts`, `test/helpers/linkedin.ts`, `test/helpers/services.ts`). No test fixtures under `src/`.

## 3. Guards

Guard tests under `test/guards/`:

- `folder-size.test.ts`: every folder stays under its cap (12 under `src/ui`, 20 elsewhere in `src`).
- `test-names.test.ts`: every `*.test.ts` under `src/` starts with the base name of a file in its folder, except the stylesheet tests on a short exempt list.
- `import-style.test.ts`: every relative import stays inside its unit; a unit is `src/<layer>` or `src/ui/<feature>`, and all of `test/` is one unit.
- `file-size.test.ts`: 450 lines per non-test file under `src/`, 800 lines per test file.

Lint zones in `eslint.config.js`, proved by `test/guards/lint-rules.test.ts`:

- `src/content` imports nothing from `src/service`.
- `src/ui` and the page entrypoints (options, popup, linkedin content script) read `src/service` through `src/service/contract/` only; test files and the background entrypoint are exempt.
- `src/service/contract/` imports nothing from the worker files beside it; test files are exempt.
- Parts of `src/ui/board` do not import each other or the board root, and `state/` imports no part or the root; test files are exempt.

## 4. The tree

`src/` top level:

```text
src/
  config.ts  errors.ts  svelte.d.ts
  entrypoints/      WXT entrypoints: background.ts, linkedin.content.ts, the options and popup pages
  tracker/          pure format logic: columns, column-names, labels, categories, status, colors, tone, formulas, sort, keys, dates, tabs, parse, rows, settings, title, types, page-view (the page's view of the tracker)
  platform/         generic rpc, storage keys, auth, picker client, file handles (IndexedDB) and file dialogs, app page (the view table), install hook, site grants, start-once
  sites/            types.ts, registry.ts, catalog.ts, and one folder per site (linkedin/)
  backends/
    types.ts  memory.ts
    ops/            table-ops  row-ops  settings-ops  formula-cells  tabs
    ooxml/          the .xlsx engine: zip, xml, path, package, workbook, sheet, sheet-parts, strings, styles, number-format, comments, compatibility, a1, formula, row-map, ref-map, ref-walk, ref-lists, ref-parts, references
    excel-file/     file-store, document, inspect, template, tracker-format, rule-formula, backend, provider, types
    google-sheets/  client, api-types, requests, format-requests, mapping, move-rows, sheet-state, side-tabs, formatting, sorting, inspect, provision, access, backend, provider
  service/
    contract/       tracker-rpc  snapshot  page-snapshot  page-services  outcomes  site-health  sites  drafts
    (root)          tracker-service  connection  direct-write  site-access  stores  stale-snapshot  drain  queue  published  access  validate  worker  backend-factory  backend-config  storage-init  draft-cleanup  types
  content/          site-independent page logic of the content script: start-site, classify, time, decorate, observe, page, ui
  ui/               the pages' views, in the tree below
```

`src/ui/board/`:

```text
ui/board/
  Board.svelte  AddDialog.svelte  NoticeLine.svelte  Toasts.svelte  board-draft.ts  edge-scroll.ts
  state/     controller.svelte.ts  overlay.svelte.ts  edits.ts  cells.ts  view-state.ts  midnight.ts  notice.ts  toast-queue.svelte.ts
  model/     pure board rules: cards, columns, dates, menu, pending, search, statuses, types, index (buildBoard)
  columns/   Column.svelte  CollapsedColumn.svelte  DropZones.svelte  Card.svelte  CardMenu.svelte  drag.ts  card-text.ts
  panel/     CardPanel.svelte  PanelBand.svelte  PanelField.svelte  PanelHistory.svelte  UpdatedOn.svelte  field-edit.svelte.ts  panel-size.svelte.ts  panel-motion.ts  focus-return.ts  panel-text.ts  cell-rules.ts  focus-trap.ts
  toolbar/   BoardActions.svelte  DateFilter.svelte  StatusFilter.svelte  count-text.ts
  shared/    escape.ts  motion.ts  card-el.ts  http-link.ts
```

The rest of `src/ui/`:

```text
ui/
  app/         App.svelte  AppHeader.svelte  router.ts
  board/       the board feature
  settings/
    Settings.svelte  AboutFooter.svelte
    sections/  AccountSection.svelte  AppearanceSection.svelte  BoardSection.svelte  LabelsSection.svelte  PreferencesSection.svelte  StatusModeSection.svelte  StorageSection.svelte  setting-picker.svelte.ts  outcome.ts  chain-count.ts  tracker-stats.ts
  onboarding/  Onboarding.svelte, its controller (the step machine), google-steps.ts (sign-in, account and Picker steps), progress, the sites step state and status-examples.ts; steps/ holds one component per shared or Google step, storage/ the storage choice, the Excel steps and excel-steps.ts
  popup/       the toolbar popup: Popup.svelte, its controller, header and added view
  job-form/    JobForm.svelte and the form logic the popup and the board's add dialog share
  kit/         shared components: BrandBar, FileNotes, IconButton, Mark, Notice, Ripples, Section, SiteList, StatusPill, StatusSelect, and tone-style.ts
  styles/      tokens, fonts, base and component stylesheets, with their tests
  shared/      services.ts  can-write.ts  error-text.ts  sheet-url.ts  color-scheme.ts  app-view.ts; file/ holds what pages need for a tracker file: access, watch, notice, words
```

`test/` and `site/`:

```text
test/
  setup.ts
  guards/     rules about the repo and product: file-size  folder-size  test-names  import-style  no-nul  lint-rules  repo-files  workflows  package-scripts  config-imports  polling  product-name  style-guard  manifest  icons
  env/        the test environment checking itself: environment  setup  svelte-setup  rune-env
  contracts/  site-adapter.ts, and backend/: harness, one file per operation group, suite
  fakes/      sheets/ (the fake Sheets API: model, apply-request, api), excel/ (a file handle, the handle store and dialogs) and the fake site grants
  fixtures/   saved page HTML, one folder per site (linkedin/default.html, ...); excel/, one workbook per folder as XML parts
  helpers/    shared test setup, one file per feature
  live/       opt-in tests against the real API
site/         site.test.ts and site-demo.test.ts, beside the pages they check
```