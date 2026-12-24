# Contributing

## Dev setup

Node 22.9 or newer.

One command does the whole local setup (install, extension key, `.env.local`, extension ID, build; it prompts for the Google values and is safe to re-run): `npm run setup` (`-- --yes` for non-interactive). The manual steps below are what it automates.

```bash
npm install
npm run dev          # WXT dev server (loads the extension in a fresh Chrome profile)
npm run build        # output in .output/chrome-mv3; Picker URL defaults to the published page (see below)
npm test             # Vitest (build first: the manifest test reads .output)
npm run coverage     # Vitest with v8 coverage and thresholds
npm run check:bundle # content script size budget
npm run lint
npm run format:check # Prettier check
npm run typecheck
npm run perf         # timing budgets of the board and of an Excel save
npm run test:office  # LibreOffice opens the files the Excel backend writes (needs Docker)
npm run e2e          # Playwright smoke test of the built extension (see below)
npm run test:live    # opt-in tests against the real Google Sheets API (see below)

npm run picker:serve # serve the Picker page on http://localhost:5174/
npm run picker:build # bundle the Picker page into picker/dist/
npm run site:serve # serve the website on http://localhost:5175/
npm run site:build # bundle the website into site/dist/
```

The full gate before a pull request: `npm run typecheck && npm run lint && npm run format:check && npm run build && npm test && npm run check:bundle`.

## Layout

- `src/entrypoints/`: WXT entrypoints (background, LinkedIn content script, options page).
- `src/tracker/`: pure tracker format logic. `src/backends/`: storage backends (Google Sheets and in-memory). `src/service/`: the worker's tracker service and write queue. `src/platform/`: sign-in, storage, RPC and Picker client.
- `src/content/`: site-independent page logic (classification, freshness, sorting, decoration, observer, wiring). `src/sites/`: site adapters (`linkedin/` holds all LinkedIn-specific markup and strings).
- `src/ui/`: the Svelte UI. `app/`: the options app shell — set-up, board and settings views, hash routing. `board/`: the kanban board. `job-form/`: the add-job form the popup and the add dialog share. `kit/`: shared components (BrandBar, StatusSelect, Notice, Section). `onboarding/`: the tracker set-up flow. `popup/`: the toolbar popup. `settings/`: the settings page and its sections. `shared/`: services (the injected `Services` object), view names and hashes, the theme, the sheet link, the write-permission test, user-facing error copy. `styles/`: design tokens and shared CSS.
- `picker/`: the Google Picker page (TypeScript, bundled by Vite). `site/`: the public homepage and privacy policy (bundled by Vite; shares the extension's design tokens and font).
- `e2e/`: Playwright smoke test. `test/`: test-only code (shared contract suites, fakes, helpers, fixtures, live tests, repo guards and environment checks). Unit tests sit next to the code as `*.test.ts`.
- `tools/`: dev scripts. `docs/`: [requirements](docs/prds/2026-12-16-initial.md), [high-level design](docs/hlds/2026-12-16-initial.md), [low-level design](docs/llds/2026-12-16-initial.md) (read its section 1 before changing code), and the [source layout](docs/llds/2026-12-19-source-layout.md) (where a file goes and how it is named).

If LinkedIn changes its markup, save a fresh job search page and regenerate the fixture:

```bash
npm run extract-fixture -- test-data/example-page.html test/fixtures/linkedin.html
```

Saved pages can contain private data (for example messages). Save them as `test-data/example-page.html` (only that name and its `_files` folder are git-ignored) and commit only the extracted fixture.

## Adding a job site

Open a [Job site request](.github/ISSUE_TEMPLATE/job_site_request.yml) issue first to discuss the site. Then:

1. Create `src/sites/<id>/` with an adapter, selectors and strings, a fixture in `test/fixtures/<id>.html` and a test calling `runAdapterContract` (`test/contracts/site-adapter.ts`).
2. Add it to `ADAPTERS` in `src/sites/registry.ts`.
3. Add its lint zone line in `eslint.config.js`.
4. Add a content-script entrypoint with `registration: "runtime"`.
5. Add an entry to `SITES` in `src/sites/catalog.ts`: the site's origins, setting key, script and CSS files, and a one-line blurb; and its `SettingKey` (`<Name> page changes`) in `src/tracker/settings.ts`.

No manifest edit: the build makes the site's origins optional permissions.

## End-to-end and live tests

- `npm run e2e` loads `.output/chrome-mv3` in Chromium and checks the content script, the install flow and the toolbar action on the stored LinkedIn fixture. Build first with `npm run build:e2e` (the e2e build keeps LinkedIn as a required host permission, so the worker registers its script at start) and install the browser once: `npx playwright install chromium`. `EXTENSION_DIR` points the run at another extension directory. CI runs it in its own job.
- `npm run test:office` builds the image of `test/office/Dockerfile` and converts the files the Excel backend writes with LibreOffice; `SOFFICE=<path>` uses a local LibreOffice instead. CI runs it in its own job.
- `npm run test:live` runs the Sheets code against the real API. It needs `SH_LIVE_TOKEN`, a `drive.file` access token from the extension's service-worker console. Without it every test is skipped. It is never part of CI. See `test/live/README.md`. Run it before a release and after any change to formula or request generation.

Everything builds and tests without Google credentials; a fake OAuth client ID is used. You only need the setup below to sign in to Google.

## Google setup

Do this once. Keep every secret out of the repo: `.env.local` and `*.pem` are git-ignored.

### 1. Make the extension key (pins the extension ID)

```bash
mkdir -p ~/.stillhunt
openssl genrsa 2048 | openssl pkcs8 -topk8 -nocrypt -out ~/.stillhunt/key.pem
openssl rsa -in ~/.stillhunt/key.pem -pubout -outform DER | base64 | tr -d '\n'
```

The last command prints one long line: the public key. Put it in `.env.local` (create it by copying `.env.example`) as `WXT_EXTENSION_KEY=<that line>`. Never share or commit `key.pem`.

Get the extension ID:

```bash
npm run extension-id
```

(It reads `WXT_EXTENSION_KEY` from the environment; or pass the key as an argument: `npm run extension-id -- "<key>"`. If your shell does not have the variable, run `export WXT_EXTENSION_KEY="<key>"` first.) It prints 32 letters a to p. That is your extension ID.

### 2. Google Cloud project (development)

1. Go to <https://console.cloud.google.com/> and create a new project (any name).
2. APIs & Services > Library: enable **Google Sheets API**, **Google Drive API** and **Google Picker API**.
3. APIs & Services > OAuth consent screen: user type **External**, publishing status **Testing**. Fill in the app name and your email. Under **Test users**, add your own Google account. (The production project is set up differently by the owner.)
4. APIs & Services > Credentials > Create credentials > **OAuth client ID**: application type **Chrome extension**, item ID = the extension ID from step 1. Copy the client ID into `.env.local` as `WXT_GOOGLE_CLIENT_ID`.
5. Credentials > Create credentials > **API key**. Restrict it: Application restrictions = Websites, referrer `http://localhost:5174/*`; API restrictions = Google Picker API only. Copy it into `.env.local` as `WXT_PICKER_API_KEY`.
6. Project settings (dashboard) > **Project number**: copy it into `.env.local` as `WXT_PICKER_APP_ID`.

`WXT_PICKER_URL` is optional. Unset, `npm run dev` uses `http://localhost:5174/` and every build (`npm run build`, `wxt build --mode development`, `npm run zip`) uses the published page, `https://denis-osochenko.github.io/stillhunt-chrome/picker/`. Set it in `.env.local` or the environment to use another page; a build then fails unless it is an https URL.

The Picker page only accepts messages from your extension. It trusts the origins in `PICKER_ALLOWED_ORIGINS` (comma-separated, each `chrome-extension://<id>`) and the origin derived from `WXT_EXTENSION_KEY`. They are injected when the page is built, so no tracked file changes. `npm run picker:build` needs at least one of them (set it in `.env.local` or the environment) and writes the bundled page (`index.html` plus hashed assets) to `picker/dist/`. `npm run picker:serve` serves the page on `http://localhost:5174/` and falls back to the origin of a committed test key when neither is set.

### 3. Rebuild

```bash
npm run build
```

Reload the extension in `chrome://extensions`. The extension ID must equal the one printed in step 1 (check on the extensions page).

How the variables flow: WXT loads `.env` and `.env.local`. `wxt.config.ts` reads `WXT_GOOGLE_CLIENT_ID` and `WXT_EXTENSION_KEY` into the manifest (`oauth2.client_id`, `key`); `src/config.ts` reads the `WXT_PICKER_*` ones through `import.meta.env`.

## Licence of contributions

By contributing, you agree that your contribution is licensed under the repository licence, the PolyForm Noncommercial License 1.0.0 (see `LICENSE`).
