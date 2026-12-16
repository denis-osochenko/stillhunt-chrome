# Releasing

Runbook for the owner. Do the steps in order the first time. After that, only steps 6 to 8 repeat, plus any step whose inputs changed. Never put a secret, a key or a personal email in the repo.

Constants used below: site `https://denis-osochenko.github.io/stillhunt-chrome/`, Picker page `https://denis-osochenko.github.io/stillhunt-chrome/picker/`, privacy policy `https://denis-osochenko.github.io/stillhunt-chrome/privacy.html`, repository `https://github.com/denis-osochenko/stillhunt-chrome`.

## 1. Reserve the store item and get its ID and key

1. Build a draft zip. `npm run zip` needs the real Google values from step 2, so for this first upload make a plain build with `WXT_EXTENSION_KEY` unset (`WXT_PICKER_URL=https://picker.invalid/ npm run build`) and zip the contents of `.output/chrome-mv3`. It is only a draft and is never published.
2. In the Chrome Web Store developer dashboard, create a new item and upload the draft zip.
3. Copy the **item ID** (32 letters a to p). The store assigns it and a release manifest carries no `key`.
4. Open the item, **Package > View public key**, and copy the public key. Put it in `.env.local` as `WXT_EXTENSION_KEY=<public key>`. Dev builds then get the same extension ID as the store item, so the OAuth client and the Picker origin below work in development too. Never commit `.env.local`.

## 2. Google Cloud project

Use a dedicated project for the published extension, not the development one.

1. Enable the **Google Sheets API**, **Google Drive API** and **Google Picker API**.
2. **Data access / scopes**: add only `https://www.googleapis.com/auth/drive.file`. Add no other scope.
3. **OAuth client**: create one of type **Chrome extension** with the store item ID from step 1. Its client ID becomes the secret `WXT_GOOGLE_CLIENT_ID`.
4. **OAuth consent screen** (Google Auth platform > Audience): user type External. Set the app name, the support email, the application homepage `https://denis-osochenko.github.io/stillhunt-chrome/` and the privacy policy `https://denis-osochenko.github.io/stillhunt-chrome/privacy.html`, and authorised domain `github.io` if the form asks for one. Then move the publishing status from **Testing** to **In production**. In Testing, tokens expire after 7 days and only listed test users can sign in. `drive.file` is not a sensitive scope, so no Google verification review is needed.
5. **API key** (the Picker needs one): create it and restrict it. Application restriction: Websites, referrer `https://denis-osochenko.github.io/stillhunt-chrome/*`. API restriction: **Google Picker API** only. Its value becomes the secret `WXT_PICKER_API_KEY`.
6. Copy the **project number** (project settings). It becomes the secret `WXT_PICKER_APP_ID`.

## 3. Repository settings

1. **Settings > Pages > Source: GitHub Actions.** The `Pages` workflow then deploys `site/` (homepage, privacy policy) and the Picker page under `/picker/` on every push to `main` that touches `site/` or `picker/`. Run it by hand (`workflow_dispatch`) after changing a variable below.
2. **Variables** (Settings > Secrets and variables > Actions > Variables):
   - `PICKER_ALLOWED_ORIGINS`: the store origin `chrome-extension://<store item ID>`, plus a development origin if you test against the hosted Picker (`chrome-extension://<your dev extension ID>`). Comma-separated. The Picker page accepts messages only from these origins. Without the store origin, picking a spreadsheet fails in the published extension.
   - `WXT_PICKER_URL`: `https://denis-osochenko.github.io/stillhunt-chrome/picker/`. The release build refuses anything that is not https or points at `localhost` or `*.invalid`.
3. **Settings > Code security > Private vulnerability reporting: Enable.** `SECURITY.md` tells reporters to use it; without it they have no private channel.
4. **Secrets** (same page): `WXT_GOOGLE_CLIENT_ID`, `WXT_PICKER_API_KEY`, `WXT_PICKER_APP_ID` from step 2. The release workflow maps them as environment on the zip step only.

## 4. One origin for every Pages site

`github.io` is a single origin shared by all of the owner's GitHub Pages sites, and the API key's referrer restriction and the Picker's origin check both live at that level. Another Pages site of the same account can open the Picker or use the key. A custom domain for this site is the stricter option: point the Pages site at it, then change `WXT_SITE_URL` or the default `SITE_URL` in `src/config.ts`, the key's referrer, the OAuth consent screen URLs and `WXT_PICKER_URL`.

## 5. Store listing

- **Single purpose**: dims and labels LinkedIn job postings the user has already dealt with, using a job tracker spreadsheet in the user's own Google Drive, and sorts the results by posting time.
- **Permission justifications**:
  - `storage`: keeps a copy of the tracker, pending changes and the connected spreadsheet in the browser.
  - `identity`: Google sign-in, to read and write the user's own tracker spreadsheet.
  - `https://sheets.googleapis.com/*`: reads and writes the tracker through the Google Sheets API.
  - `https://www.googleapis.com/drive/v3/files/*`: moves a newly created tracker into the folder the user picked.
  - Content script on `https://www.linkedin.com/*`: dims, labels and reorders job cards on the results list the user has open.
- **Data-use disclosures** must match the privacy policy: no data is sold or shared, no analytics, no remote code. Personal and sensitive data: the extension handles authentication information (the Google sign-in token, used only to call Google) and reads the company, title and status of job cards on pages the user opens; none of it leaves the browser except to Google for the user's own spreadsheet. Certify the three limited-use statements.
- **Privacy policy URL**: `https://denis-osochenko.github.io/stillhunt-chrome/privacy.html`.
- **Short description** (132 characters at most): `Dims LinkedIn jobs you've already handled and shows each one's status, using a job tracker in your own Google Sheet.`
- **Description** starts with the single purpose, includes the not-affiliated line and carries the Terms note from step 8 word for word.
- **Screenshots** (1280x800 or 640x400): a results list with dimmed cards and reason pills, the Tracker button states, the settings page, and a tracker sheet with coloured rows. Use sample data and no real names.

## 6. Manual QA

Run on the exact zip that will be uploaded (download it from the GitHub Release), in a real Chrome with a real Google account.

- Sign-in, sign-out and an account switch.
- Create a tracker and open an existing spreadsheet through the hosted Picker. The Picker page console shows no CSP violation.
- Colours on a sheet whose locale uses a decimal comma, and repainting a `Categories` colour cell.
- A view-only spreadsheet: the settings page says so, and nothing is written.
- An offline write that drains when the browser is back online.
- A non-English LinkedIn page: the button reads "English only", sorting and marks are off.
- LinkedIn in dark mode: pills, the fresh highlight and the button are readable.
- An extension update with a LinkedIn tab open: the button turns into "Reload page" and nothing throws.
- Sign-in on a fresh Chrome profile with the published OAuth client (consent screen in production, no test-user wall).
- Run `npm run test:live` once with a real token (`test/live/README.md`). It has never run against the real API, so fix anything it finds before the first release.

## 7. Cut a release

1. Bump `version` in `package.json` (the manifest takes it from there) and commit.
2. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`. The tag must equal `v` plus the `package.json` version, or the workflow fails.
3. The `Release` workflow has two jobs. `build` (read-only) runs the audit and the full gate with coverage, then `npm run zip`. The zip build fails when the Google client ID, API key or project number is missing or a placeholder, or the Picker URL is not a public https URL. `release` (the only job with write access) creates the GitHub Release with the zip and generated notes.
4. Download the zip from the GitHub Release and upload it to the store item. Fill in the changes, submit for review. The workflow does not upload to the store.
5. Once the listing is public, replace the `EXTENSION_ID` placeholder in the Install link of `README.md` with the store item ID and commit.

## 8. LinkedIn terms

The extension cannot be made compliant by design. Checked 2026-12-16 (User Agreement effective 2025-11-03):

- User Agreement section 8.2 forbids to "Overlay or otherwise modify the Services or their appearance (such as by inserting elements into the Services…)".
- The help page "Prohibited software and extensions" names extensions that "modify the appearance of" the site, and gives account restriction as the risk.

Dimming, pills, the button and reordering fall under that wording. That other extensions do the same does not change the text. Releasing is the owner's decision, taken with this risk. These rules keep the risk low and must never be broken:

- No automation: the extension never clicks, applies, scrolls or submits for the user.
- No LinkedIn data stored or sent anywhere.
- No requests to LinkedIn.
- No `web_accessible_resources` in the manifest.
- Tracker text lives only in closed shadow roots.
- "LinkedIn" is never part of the product name or the icon.

Put the Terms note in the store description, word for word (it is `LINKEDIN_TERMS_NOTE` in `src/ui/onboarding/terms.ts`, and the README and homepage carry it too):

> LinkedIn's User Agreement does not permit browser extensions that change how its pages look. Stillhunt only dims, labels and reorders job cards in your own browser; it never automates actions and never copies LinkedIn data anywhere. LinkedIn may still restrict accounts that use such tools. Use it at your own risk.

Re-read both pages before each store submission. If the wording changed, update this section, the note (`LINKEDIN_TERMS_NOTE`, README, `site/index.html`, store description) and the privacy policy where needed.
