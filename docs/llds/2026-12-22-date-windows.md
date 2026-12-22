# Stillhunt: low-level design (2 and 3 days in LinkedIn's date filter)

Date: 2026-12-22. What to know before changing the code of this feature. Requirements: [PRD](../prds/2026-12-22-date-windows.md).

## 1. Files

| File | Holds |
| --- | --- |
| `src/sites/linkedin/date-menu.ts` | `findDateMenu`: finds the open dropdown and where the choices go. Labels and windows are in `strings.ts`, selectors in `selectors.ts`. |
| `src/sites/linkedin/date-options.ts` | `addDateOptions`: the rows, marked `.sh-date-option`. `extendDateFilter`: watches for the dropdown, fills it, returns the clean-up. |
| `src/sites/linkedin/url.ts` | `searchWithin(href, days)`: the search URL with `f_TPR` set; null off the results page. |
| `src/sites/types.ts`, `src/content/page.ts` | The only shared part: the optional `SiteAdapter.extendPage(doc)`. `startPage` calls it once and runs the returned clean-up when the page stops (site off, or extension updated). |

Everything about dates stays in the LinkedIn folder. A feature only one site has goes behind `extendPage`, not into `src/content/`.

## 2. Details

- **The dropdown exists only while open.** LinkedIn mounts a `[popover]` with radio inputs named by `aria-label`. `extendDateFilter` has its own MutationObserver, which runs before the next paint, so the rows are there from the start.
- **A row is a copy of an unticked native row**, so it follows LinkedIn's generated class names. The copy loses `id`, `componentkey` and `aria-hidden`.
- **One path to the search:** only the radio's click navigates. The browser forwards a label click to it, the row forwards the rest. Clicks do not reach LinkedIn's handlers.
- **LinkedIn's radios are React state.** Never tick or untick them.
- Adding the rows fires the observer once more; `addDateOptions` then finds nothing missing and stops there.

## 3. Testing notes

- `test/fixtures/linkedin/date-menu.html` keeps the dropdown's structure without LinkedIn's class names. `dateMenuPage(ticked)` (`test/helpers/date-menu.ts`) reproduces the order LinkedIn uses with a choice ticked.
- The e2e page has no filter bar: `openDateFilter` puts the saved dropdown on it.
