# Stillhunt: high-level design (extension points and hardening)

Date: 2026-12-19. Where a job site, a storage backend and an app view plug in, how the worker's RPC and service code is laid out, and four hardening rules. Extends the [initial HLD](2026-12-16-initial.md), the [board HLD](2026-12-18-board.md) and the [job sites HLD](2026-12-19-job-sites.md); where they differ, this file wins. The checklists for each extension point are in the [extension points LLD](../llds/2026-12-19-extension-points.md).

## 1. Overview

The product has one job site (LinkedIn), two storage backends (Google Sheets and an Excel file, see the [Excel storage HLD](2026-12-22-excel-storage.md)) and two app views (board, settings). Each of the three is a plug-in point: a new member is a new file set plus one entry in a list, and the code around it does not change. Site-specific text, origins and wiring live behind the site adapter and the site catalog; backend-specific calls live behind a backend provider; views live in one table.

```mermaid
flowchart LR
  subgraph Sites["Job site"]
    Catalog["sites/catalog.ts: SITES"]
    Adapter["sites/id/adapter.ts: SiteAdapter"]
    Entry["entrypoints/id.content.ts"]
  end
  subgraph Backends["Storage backend"]
    Provider["BackendProvider"]
  end
  subgraph Views["App view"]
    AppViews["platform/app-page.ts: APP_VIEWS"]
  end
  Entry -- "startSite" --> Content["content/ (site-neutral)"]
  Adapter --> Content
  Catalog --> Worker["Worker: site access, health, RPC table"]
  Catalog --> UI["Extension pages"]
  Provider --> Factory["service/backend-factory.ts"]
  Factory --> Service["TrackerService"]
  AppViews --> Router["ui/app/router.ts, App.svelte"]
```

## 2. Key decisions

| # | Decision | Why |
| --- | --- | --- |
| X1 | A site's origins are declared once, in its catalog entry. The adapter has no host patterns; the entrypoint's `matches` literal is checked against the entry by a guard test. | WXT needs a literal in the entrypoint; one source plus a guard keeps the two from drifting. |
| X2 | The job flags are a site-neutral set, `JOB_FLAGS = ["viewed", "saved", "applied"]`. A site maps its own words onto them; the adapter supplies display labels (`flagLabels`). | The content layer reasons about flags without knowing the site. |
| X3 | Backends plug in through `BackendProvider`, keyed by `config.type`. The factory imports no backend. | Adding a backend touches its own folder and the worker's provider list only. |
| X4 | The stored `sh:backend` shape stays `{ type, sheetId, sheetName }`. In memory the config is `{ type, id, name? }`; a codec in `backend-config.ts` is the only code that knows the stored names. | `sh:backend` lives in `storage.sync`, shared with browsers on older versions. |
| X5 | Set-up starts with the choice of storage, and each backend has its own set-up steps. | What the user has to do differs: a sign-in and a Picker for Google Sheets, file dialogs and a Chrome permission for a file. |
| X6 | `mainTabId` is an optional hint that only `ui/shared/sheet-url.ts` reads. `LoadResult.writeRefused` reports a write the backend refused while loading. | Drive and Sheets concepts stay out of the generic interface. |
| X7 | One RPC table declares each method's types and callers on one line. | A method is added or changed in one place. |
| X8 | `TrackerService` reaches storage only through injected `ServiceStores`; connection logic is its own class. | The service can be tested without `fakeBrowser`, and each file has one job. |
| X9 | Fail closed while storage is unprotected (§9.1). | A content script must never read the full tracker. |
| X10 | One forced reload per 5 s from a job-site page (§9.2). | A page must not be able to drive the Sheets quota. |

## 3. Job site

A job site is three pieces:

- **Adapter** (`src/sites/<id>/`): `SiteAdapter` with `id`, `name`, the card reading and page-health logic, and `flagLabels?: Partial<Record<JobFlag, string>>`. `JobCard.flags` is `JobFlag[]`. `adapterById(id)` in `sites/registry.ts` returns the adapter or null. Adapters do not import each other.
- **Catalog entry** (`src/sites/catalog.ts`, job sites HLD §3): id, name, origins, setting key, script and CSS file, blurb. `siteNames(sites = SITES)` joins the names for UI copy: `"LinkedIn"`, `"A and B"`, `"A, B and C"`, `""` for none. The UI names sites only through the catalog; `kit/SiteList.svelte` is the one component that lists them by name.
- **Entrypoint** (`src/entrypoints/<id>.content.ts`): `registration: "runtime"`, a literal `matches` equal to the entry's origins, and a `main` that only calls `startSite({ adapter, ctx, services: pageServices() })`.

`content/start-site.ts` holds the start-up every site shares: the context-invalidated guard, `startOnce`, `startPage`, and the warning on a bad health state. It takes its services as a `SiteServices` object (`snapshot`, `onSnapshot`, `load`, `openOptions`, `reportHealth`, `readSiteOn`, `watchSiteOn`) and imports nothing from `src/service`. `service/contract/page-services.ts` builds that object (`pageServices()`) by structural match, without importing `src/content`.

The content layer is site-neutral. `content/classify.ts` takes a `SiteText` (`{ name, flagLabel(flag) }`, built by `siteText(adapter)`; the default label is the flag capitalised), so a flagged card reads `<label> on <name>`. Button descriptions name `adapter.name`. The chip's kind is `"site"` (`Badge.kind: "tracked" | "company" | "site"`).

A guard test checks every `SITES` entry has an adapter with the same id, an entrypoint `src/entrypoints/<id>.content.ts` whose `matches` equal the entry's `origins`, and `script === "content-scripts/<id>.js"`. The adapter contract runs once per saved page in `test/fixtures/<id>/`, and checks that every flag a sample card carries is in `JOB_FLAGS`.

### 3.1 Page health per site

`sh:siteHealth` (`storage.local`) holds `Record<siteId, { state: PageHealth; at: number }>`. `parseSiteHealths(v)` returns `SiteHealth[]` (`{ siteId, state, at }`) in catalog order; a value of any other shape, including a single record, reads as `[]`. A report replaces only its own site's record. `createHealthWriter` in `contract/site-health.ts` chains the writes of concurrent reports on one promise, so none is lost.

The `site.health` validator rejects a `siteId` that is not in the catalog with BadRequest, and nothing is stored. Page services expose `health.read()` and `health.subscribe(cb)` over the list. The app shows one notice per site that reported `layout-changed` within 7 days, titled `<name> page layout changed`, body `<name> changed its page layout on <date>.` followed by the standing sentence. Settings receive `layoutChanged: { site: string; on: string }[]`.

## 4. Storage backend

```ts
// backends/types.ts
export const BACKEND_TYPES = ["excel-file", "google-sheets"] as const;
export type BackendType = (typeof BACKEND_TYPES)[number];
export interface BackendConfig { type: BackendType; id: string; name?: string }
export interface BackendProvider {
  readonly type: BackendType;
  readonly local?: true;                       // on this computer: direct writes, no cached loads
  build(config: BackendConfig, opts?: { readOnly?: boolean }): TrackerBackend;
  create(opts: { title: string; statusMode: StatusMode; fileId?: string }): Promise<BackendConfig>;
  inspect(id: string): Promise<TrackerPreview>;
  canEdit?(id: string): Promise<boolean>;      // absent: every tracker is editable
  moveToFolder?(id: string, folderId: string): Promise<void>; // absent: no folders
  adopt?(picked: BackendConfig, current: BackendConfig | null, keepId: boolean): Promise<BackendConfig>;
  release?(keep: BackendConfig | null): Promise<void>; // forgets everything local but `keep`
}
```

- `createBackendFactory({ providers })` picks the provider by `config.type` and caches one backend per config. A stored config whose type has no provider resolves `current()` to null (the app shows setup). `canEdit` resolves true when the provider has none; `moveToFolder` rejects with `TrackerError("BadRequest")` when the provider has none, and `TrackerService.create` reports `folderMoveFailed: true`.
- `background.ts` passes `[excelFileProvider(fileHandles()), googleSheetsProvider(defaultSheetsClient())]`. `tracker.inspect` names the backend type, as `tracker.create` and `tracker.open` do.
- `backend-config.ts` reads and writes `sh:backend` through the codec of X4: `{ type: "google-sheets", sheetId: "S", sheetName: "N" }` ⇄ `{ type: "google-sheets", id: "S", name: "N" }`. An unknown stored `type` reads as null. `configKey` is `<type>:<id>` (`google-sheets:S`), so a queued write drains to the sheet it was stamped with, whichever version queued it.
- The RPC contract takes its types from the list: `TrackerSnapshot.backend` is `BackendType | null`; `CreateParams.type` and `OpenParams.type` are `BackendType`, and the validators reject any value outside `BACKEND_TYPES`. The in-memory test backend is labelled `"google-sheets"`; no production type names it. An Excel tracker is stored under the same three names, with a random id and the file name.

## 5. App views

```ts
// platform/app-page.ts
export const APP_VIEWS = [{ id: "board", title: "board" }, { id: "settings", title: "settings" }] as const;
export type AppView = (typeof APP_VIEWS)[number]["id"];
export const DEFAULT_VIEW: AppView = "settings";
export function openAppPage(view: AppView, opts?: { onboarding?: boolean }): Promise<void>;
```

`ui/shared/app-view.ts` maps a hash to a view by looking it up in `APP_VIEWS`, else `DEFAULT_VIEW`. `ui/app/router.ts` reads the page title from the table; `setup` keeps the settings title. `App.svelte` declares `RENDERED: Record<AppView, true>`, so a view added to the table without a branch to render it fails typecheck; its last branch tests `view === "settings"` explicitly.

## 6. RPC table

`service/contract/tracker-rpc.ts` declares `RPC`, one line per method with its params, result and callers (`rpc<Params, Result>(callers)`). `RpcMap` and `RPC_CALLERS` are derived from it. In `worker.ts` the handlers that only forward to `service.write` come from one `WRITE_METHODS` map; `tracker.insertRow` stays explicit.

| Method | Callers |
| --- | --- |
| `page.load`, `site.health`, `ui.openOptions` | page, content |
| `tracker.load`, `tracker.refresh`, `tracker.reconnect`, `tracker.inspect`, `tracker.create`, `tracker.open`, `tracker.disconnect` | page |
| `tracker.insertRow`, `tracker.setStatus`, `tracker.updateCells`, `tracker.undoStatus`, `tracker.setStatusMode`, `tracker.addLabels`, `tracker.setSetting` | page |
| `tracker.cancelPending`, `tracker.ackFailed`, `tracker.discardPending` | page |
| `site.choose`, `site.dismiss`, `auth.changed` | page |

A content script (a caller of kind `content`) is refused every page-only method.

## 7. Service, connection and stores

```mermaid
flowchart TB
  Worker["worker.ts: RPC handlers"] --> TS["TrackerService: load, write, retry"]
  TS -- "create, open, reconnect, disconnect" --> Conn["TrackerConnection (connection.ts)"]
  TS --> Drain["drain.ts: write queue"]
  Conn --> Stores["ServiceStores (stores.ts)"]
  TS --> Stores
  Drain --> Stores
  Conn --> Factory["BackendFactory"]
  TS --> Factory
  Stores -- "chromeStores()" --> Chrome["chrome.storage"]
```

- `ServiceStores` groups the storage the service uses: `config` (read, write), `access` (read by target, write, clear), `snapshot` (read, write) and `failed`. `chromeStores()` is the default; tests pass plain in-memory stores. `TrackerService`, `TrackerConnection` and `drain.ts` call storage only through it.
- `TrackerConnection` holds `create`, `open`, `reconnect` and `disconnect`. It works on a `ConnectionCore` the service provides: `backends`, `stores`, `queue`, `now`, `serial`, `dropInflight`, `handle`, `loadNow`. `TrackerService` keeps the four methods as one-line delegates, so the worker's view of the service is unchanged.

## 8. Page snapshot

`tracker/page-view.ts` declares the page's view of the tracker, used by both `content/` and `service/contract/`:

```ts
export type PageRow = Pick<TrackerRow, "company" | "title" | "status" | "addedOn">;
export type PageTones = Record<string, Tone>;
export interface PageSnapshot { rows: PageRow[]; loadedAt: number | null; freshMinutes: number; tones: PageTones; error?: { code: string; message: string } }
```

The reader in `page-snapshot.ts` fills a stored copy that lacks `freshMinutes` or `tones` with `720` and `{}`.

## 9. Hardening rules

### 9.1 Fail closed while storage is unprotected

`createStorageInit()` returns `() => Promise<boolean>`: true once `storage.local` and `storage.sync` are restricted to trusted contexts. Each call retries what has not succeeded yet. The worker takes it as `WorkerDeps.ready` and gates every handler on it:

- While `ready()` is false, every handler except `ui.openOptions` rejects with `TrackerError("Unknown", "Stillhunt could not protect its stored data. Restart Chrome and try again.")`. `service.load`, `service.write` and `service.retry` are not called.
- `sh:snapshot` is removed from `storage.local` once: on the first refused call, or at worker start when `ready()` is already false. `sh:queue` is kept, so no queued write is lost.
- When a later call finds `ready()` true, the extension works again without a restart and the queue drains.
- The console message: "Could not restrict storage access; the tracker copy stays readable by content scripts on job sites. Will retry."

### 9.2 Forced reloads from a job-site page

`CONTENT_FORCE_MIN_MS = 5_000`. A `page.load { force: true }` from a `content` caller reads the backend at most once per 5 s. Within the window it does not call `service.load` and returns the page view of the stored snapshot, error included; with no stored snapshot it falls through to the normal 30 s reload. A `page` caller is never limited.

### 9.3 tokeninfo by POST

`checkToken` posts to `https://oauth2.googleapis.com/tokeninfo` with no query string: `method: "POST"`, `Content-Type: application/x-www-form-urlencoded`, body `access_token=<token>`. The token never appears in a URL. A 400 or 401 means the token is invalid, as with GET.

### 9.4 Picker CSP

The Picker page (`picker/index.html`) carries:

```text
default-src 'none'; script-src 'self' https://apis.google.com; frame-src https://docs.google.com; img-src 'self' data: https://*.googleusercontent.com https://*.gstatic.com; font-src 'self'; style-src 'self' 'unsafe-inline'; connect-src https://*.googleapis.com; base-uri 'none'; form-action 'none'
```

No directive holds a bare `https:`. A host is added only when the Picker, run with a real account, reports a violation for it, and the CSP test names it.

## 10. Testing

- The adapter contract runs over every saved page of a site; the backend contract runs per provider (`test/contracts/backend/`, one file per operation group); the fake Sheets API lives in `test/fakes/sheets/` (`model.ts`, `apply-request.ts`, `api.ts`).
- The RPC table test lists every method with its expected callers, so a changed permission fails.
- Workflow guards read the parsed YAML (`test/helpers/workflow.ts`), not the file text.
- `npm run test:live` checks the Sheets code against the real API; it is run by hand before a release, never in CI.
- `.ts` files under `test/`, `e2e/`, `tools/` and `picker/src/` are capped at 800 lines.
