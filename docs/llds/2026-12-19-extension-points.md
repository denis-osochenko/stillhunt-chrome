# Extension points

Date: 2026-12-19. What to touch to add a job site, a storage backend or an app view, and the rules that keep the hardening in place. Extends the earlier LLDs; where they differ, this file wins. Architecture: [extension points HLD](../hlds/2026-12-19-extension-points.md). File placement: [source layout LLD](2026-12-19-source-layout.md).

## 1. Rules that must not be broken

1. **A site's origins are written once**, in its `SITES` entry. The entrypoint's `matches` literal repeats them and `test/guards/site-entrypoints.test.ts` checks the two are equal.
2. **No site name in site-neutral code.** `src/content/` and `src/ui/` name a site through the adapter (`adapter.name`, `flagLabels`) or the catalog (`siteNames()`, `siteById`). Only `ui/kit/SiteList.svelte`, the catalog, the site folder and its entrypoint spell a site's name.
3. **The content script stays small.** A site entrypoint imports its adapter, `content/start-site.ts` and `service/contract/page-services.ts` only: no Svelte, no `src/ui`, no validators. `npm run check:bundle` and the lint zone on `./src/entrypoints/*.content.ts` hold this.
4. **`backend-factory.ts` imports no backend.** A backend reaches the service only through its `BackendProvider` in the worker's provider list.
5. **The stored `sh:backend` shape is fixed** at `{ type, sheetId, sheetName }`; only the codec in `backend-config.ts` reads or writes those names. `configKey` stays `<type>:<id>`.
6. **A method is declared once**, in `RPC` (`service/contract/tracker-rpc.ts`), with its callers. Never widen a method to `content` without a review of what it returns.
7. **Fail closed** (HLD §9.1): no handler but `ui.openOptions` runs while `ready()` is false; `sh:queue` is never dropped by the gate.
8. **The token never goes in a URL** (HLD §9.3). **No bare `https:` in the Picker CSP** (HLD §9.4).

## 2. Add a job site

For a site with id `<id>` and display name `<Name>`:

1. `src/sites/<id>/adapter.ts`: the `SiteAdapter` (`id`, `name`, card reading, page health, `flagLabels` for words that are not the capitalised flag). Map the site's own markers onto `JOB_FLAGS`. Beside it `selectors.ts`, `strings.ts` and any site-only parsing (`time.ts`, `url.ts`), each with its test.
2. `src/sites/<id>/adapter.test.ts`: runs `runAdapterContract` (`test/contracts/site-adapter.ts`) once per saved page.
3. `test/fixtures/<id>/default.html` (more variants beside it) and `test/helpers/<id>.ts` exporting the fixture list with each page's card count and samples. `tools/extract-fixture.ts` writes LinkedIn pages; a new site gets the same `--name <variant>` handling.
4. `src/sites/registry.ts`: add the adapter to `ADAPTERS`.
5. `src/sites/catalog.ts`: add the `SITES` entry (`id`, `name`, `origins`, `setting`, `script: "content-scripts/<id>.js"`, `css`, `blurb`) and widen `SiteSettingKey`.
6. `src/tracker/settings.ts`: add the `SettingKey` `<id>Pages` with the label `<Name> page changes`, validated `On`/`Off`, not seeded. `src/backends/ops/settings-ops.ts` normalises it like `linkedinPages`.
7. `src/entrypoints/<id>.content.ts`: `registration: "runtime"`, `matches` equal to the entry's `origins`, and `main: (ctx) => { const adapter = adapterById("<id>"); if (adapter) startSite({ adapter, ctx, services: pageServices() }); }`.
8. `eslint.config.js`: one line in the "sites may not import each other" zone for `./src/sites/<id>`. The entrypoint zones already match `*.content.ts`; `test/guards/lint-rules.test.ts` needs no change.
9. `e2e/`: a page object and a spec for the site's page, if the site has a public fixture to serve.

No manifest edit (the build moves catalog origins to optional), no worker edit (site access, health and registration read the catalog), no UI edit (the site list, nudge, notices and copy read the catalog).

## 3. Add a storage backend

For a backend of type `<type>`:

1. `src/backends/types.ts`: add `<type>` to `BACKEND_TYPES`. Typecheck then lists every switch on the type.
2. `src/backends/<type>/`: the `TrackerBackend` implementation, built on `backends/ops/` where the backend is a table store, and `provider.ts` exporting a `BackendProvider` (`build`, `create`, `inspect`; `canEdit` and `moveToFolder` only if the backend has them).
3. `src/backends/<type>/backend.test.ts`: runs `runBackendContract` (`test/contracts/backend/suite.ts`) against the backend, with a fake of its storage under `test/fakes/<type>/`.
4. `src/entrypoints/background.ts`: add the provider to the list passed to `createBackendFactory`.
5. `src/service/backend-config.ts`: add the stored shape of `<type>` to the codec (the stored names may differ from `{ id, name }`), with a round-trip test.
6. `src/service/validate.ts`: the id check for `tracker.create`, `tracker.open` and `tracker.inspect` params (for Google Sheets a Drive file id, `FILE_ID` from `picker/src/protocol`).

**Errors.** A backend throws `TrackerError` with a code of `TRACKER_ERROR_CODES`, or adds one. `wayOut` (`src/errors.ts`) maps every code: null is a refusal, anything else means "unavailable" and keeps the change in the queue. `isShut` holds for allow, open here and set up again: pages are read-only, and the last good copy is shown with the error. Throw with `unsentError` when nothing can have been written, so the try is not counted. The queue and the pages use these two functions and no list of codes.

**The storage UI.** What the pages say and do differently for `<type>` is one entry in `src/ui/storage/`:

1. `ui/storage/<type>/entry.ts`: a `StorageUi` (`ui/storage/types.ts`) with its `words`, `link` (null where there is no page to open), `out` (text and button for each way out, also for those the storage never raises), `signIn`, `watched` and `asksAccess`.
2. `ui/storage/index.ts`: add it to `STORAGES`. `ui/storage/settings.ts`: add its `trackerBlock` (or null) and `accountSection` to `SETTINGS_PARTS`. `ui/storage/setup.ts`: add its set-up to `SETUP_PARTS`. Typecheck lists all three while they are missing.
3. Set-up (`StorageSetupUi`): the `card` on the storage step, `flow(host)`, the `steps` it owns by step name, `openHere` (where set-up starts for a tracker this computer has never opened), `checking`, `notMoved` and `doneNotes`. The flow (`ui/storage/<type>/flow.svelte.ts`) is a `SetupFlow` and holds its own state; its steps get `{ ctl: SetupView, flow }`. A new step name goes into `Step` (`ui/storage/types.ts`), with its heading in `ui/onboarding/headings.ts` and its segment in `progress.ts`. The set-up controller keeps the storage choice, the shared steps and the step machine and names no storage; a step's storage is the one whose entry lists it.
4. `REQUEST_RULES` (`backends/types.ts`): the longest file name and whether `tracker.create` needs a picked file, which `service/validate.ts` checks.
5. `ui/storage/index.test.ts` checks every way out of every entry. `test/guards/storage-types.test.ts` fails when a file outside the storage folders and the lists names a type.

The popup and the board import `ui/storage` but neither `ui/storage/settings.ts` nor `ui/storage/setup.ts`, so they bundle nothing that only Settings or set-up shows; an entry imports no screen. Lint zones hold both. The content script takes only `wayOut` and keeps its own texts.

## 4. Add an app view

For a view `<view>`:

1. `src/platform/app-page.ts`: add `{ id: "<view>", title: "<title>" }` to `APP_VIEWS`. Hash, routing and page title follow from the table.
2. `src/ui/app/App.svelte`: add `<view>: true` to `RENDERED` (typecheck fails until it is there) and a branch that mounts the view.
3. `src/ui/<view>/`: the view's root component and its parts, by the source layout rules. A link to it uses `openAppPage("<view>")` or `hashOf("<view>")`.
4. `src/ui/app/AppHeader.svelte`: the navigation entry, if the view is reachable from the header.
5. Tests: `src/ui/app/router.test.ts` and `src/ui/shared/app-view.test.ts` cover new views through the table; add the view's own tests and an e2e spec if it has a flow.

## 5. Files

| File | Holds |
| --- | --- |
| `src/sites/types.ts` | `JOB_FLAGS`, `JobFlag`, `JobCard`, `PAGE_HEALTH_STATES`, `SiteAdapter`. |
| `src/sites/registry.ts` | `ADAPTERS`, `adapterById`. |
| `src/sites/catalog.ts` | `SITES`, `siteById`, `siteNames`, `scriptId`. |
| `src/content/start-site.ts` | `SiteServices`, `startSite`. |
| `src/service/contract/page-services.ts` | `pageServices()`. |
| `src/service/contract/site-health.ts` | `SiteHealth`, `parseSiteHealths`, `readSiteHealths`, `onSiteHealths`, `createHealthWriter`. |
| `src/tracker/page-view.ts` | `PageRow`, `PageTones`, `PageSnapshot`. Imports only from `src/tracker`. |
| `src/backends/types.ts` | `BACKEND_TYPES`, `BackendType`, `DEFAULT_BACKEND`, `BackendConfig`, `BackendProvider`, `TrackerBackend`. |
| `src/backends/google-sheets/provider.ts` | `googleSheetsProvider(client)`. |
| `src/backends/google-sheets/format-requests.ts` | Validation, conditional format, header style and category fill requests; `requests.ts` keeps the row and table requests. |
| `src/service/backend-factory.ts` | `createBackendFactory({ providers })`. |
| `src/service/backend-config.ts` | `readBackendConfig`, `writeBackendConfig`, `configKey`, the stored-shape codec. |
| `src/service/stores.ts` | `ServiceStores`, `chromeStores()`. |
| `src/service/connection.ts` | `ConnectionCore`, `TrackerConnection`. |
| `src/service/storage-init.ts` | `createStorageInit(): () => Promise<boolean>`. |
| `src/service/worker.ts` | The `ready` gate, `CONTENT_FORCE_MIN_MS`, `WRITE_METHODS`, the handlers. |
| `src/service/contract/tracker-rpc.ts` | `RPC`, `RpcMap`, `RPC_CALLERS`. |
| `src/platform/app-page.ts` | `APP_VIEWS`, `AppView`, `DEFAULT_VIEW`, `openAppPage`. |
| `src/platform/auth.ts` | `checkToken` (tokeninfo by POST). |
| `picker/index.html` | The Picker CSP. |

## 6. Details

- **Health writes**: `createHealthWriter` (`contract/site-health.ts`) chains each read-modify-write of `sh:siteHealth` on one promise; the `site.health` handler calls it. Do not write the key from anywhere else.
- **Forced-load window**: the worker keeps the time of the last content-forced backend read; the injected clock drives it in tests. A forced load inside the window returns `toPageSnapshot(stored)` even when the stored snapshot carries an error.
- **Fail-closed gate**: one check at the top of the RPC dispatch in `startWorker`, before any handler; it removes `sh:snapshot` once, on the first refusal or when start-up sees `ready()` false, whichever comes first. The log line comes from `storage-init.ts`, not the gate.
- **Page snapshot reader**: a stored `sh:page` without `freshMinutes` reads as 720, without `tones` as `{}`; `content/` never sees a partial copy.
- **Backend config**: `readBackendConfig` returns null for a stored value it cannot decode; it never throws.

## 7. Testing notes

- Backend contract: `test/contracts/backend/harness.ts` holds the shared types and set-up; one file per operation group (`load`, `insert-row`, `set-status`, `update-cells`, `header-edits`, `schema`, `settings`); `suite.ts` exports `runBackendContract(name, make)`.
- Fake Sheets API: `test/fakes/sheets/model.ts`, `apply-request.ts`, `api.ts`.
- `connection.test.ts` runs against plain in-memory stores, without `fakeBrowser`.
