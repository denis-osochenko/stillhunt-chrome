# Live Sheets tests

An opt-in suite that runs the extension's own Sheets code against the real Google Sheets and Drive APIs. It checks what the fake API only assumes, above all the formula argument separator of each spreadsheet locale. It is never part of `npm test` or the PR checks. A weekly scheduled workflow runs it (see below).

## Get a token

1. Load the built extension in Chrome and sign in through its options page. This stores which Google account you used.
2. Open `chrome://extensions`, find Stillhunt and click "service worker" to open its console.
3. Run `chrome.storage.local.get("sh:account").then(({ "sh:account": a }) => chrome.identity.getAuthToken({ interactive: false, scopes: ["https://www.googleapis.com/auth/drive.file"], account: a }, (t) => console.log(t)))` and copy the printed token. It works for whichever Google account you signed in with. It is a `drive.file` access token and expires after about an hour. Treat it as a password.

## Run

```
SH_LIVE_TOKEN=<token> npm run test:live
```

Without `SH_LIVE_TOKEN` every test is skipped with a message and the command exits 0.

## What it does

- Creates one spreadsheet named `stillhunt live test <timestamp>` in the root of the account's Drive.
- Formats it, loads it, inserts three rows, sets a status and checks the row order.
- For each of `en_US`, `de_DE`, `uk_UA`, `pt_BR` and `de_CH` switches the spreadsheet locale and runs the formatting pass.
- Adds labels with non-ASCII letters (`Співбесіда`, `Größe`).
- Deletes the `Statuses` tab and checks that the extension re-creates it.
- Deletes the spreadsheet through Drive at the end, even when a test fails. If that call fails, a warning names the spreadsheet id: delete it by hand.

## Weekly CI run

`.github/workflows/scheduled.yml` runs this suite every Monday 05:00 UTC (and on manual dispatch). It mints an access token from a long-lived refresh token with `tools/live-token.ts` and masks it in the log. Repository secrets: `LIVE_GOOGLE_CLIENT_ID`, `LIVE_GOOGLE_CLIENT_SECRET`, `LIVE_GOOGLE_REFRESH_TOKEN` (a `drive.file` refresh token of a throwaway Google account, for an OAuth client that allows it). While `LIVE_GOOGLE_REFRESH_TOKEN` is empty the job prints a notice and skips.
