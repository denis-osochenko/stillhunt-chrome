# Stillhunt: low-level design (2 and 3 days in LinkedIn's date filter)

Date: 2026-12-22. What to know before changing the code of this feature. Requirements: [PRD](../prds/2026-12-22-date-windows.md).

## 1. Files

| File | Holds |
| --- | --- |
| `src/sites/types.ts` | `DateMenu`, and the optional `SiteAdapter.dateMenu(doc, href)`: a site without it gets no choices. |
| `src/sites/linkedin/date-menu.ts` | `findDateMenu`: finds the open dropdown and where the choices go. Labels and windows are in `strings.ts`, selectors in `selectors.ts`. |
| `src/sites/linkedin/url.ts` | `searchWithin(href, days)`: the search URL with `f_TPR` set; null off the results page. |
| `src/content/date-options.ts` | `addDateOptions`, `removeDateOptions`: site-neutral rows, marked `.sh-date-option`. |
| `src/content/page.ts` | Calls it from the MutationObserver and on start; `dispose` removes the rows. |

## 2. Details

- **The dropdown exists only while open.** LinkedIn mounts a `[popover]` with radio inputs named by `aria-label`. `fillDateMenu` runs in the observer callback, before the debounce, so the rows are there at first paint.
- **A row is a copy of an unticked native row**, so it follows LinkedIn's generated class names. The copy loses `id`, `componentkey` and `aria-hidden`.
- **One path to the search:** only the radio's click navigates. The browser forwards a label click to it, the row forwards the rest. Clicks do not reach LinkedIn's handlers.
- **LinkedIn's radios are React state.** Never tick or untick them.
- `.sh-date-option` is in `OWN` (`observe.ts`), so adding rows does not trigger another pass.

## 3. Testing notes

- `test/fixtures/linkedin/date-menu.html` keeps the dropdown's structure without LinkedIn's class names. `dateMenuPage(ticked)` (`test/helpers/date-menu.ts`) reproduces the order LinkedIn uses with a choice ticked.
- The e2e page has no filter bar: `openDateFilter` puts the saved dropdown on it.
