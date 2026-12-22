# Stillhunt: product requirements (2 and 3 days in LinkedIn's date filter)

Date: 2026-12-22. Extends the [initial PRD](2026-12-16-initial.md) and the [job sites PRD](2026-12-19-job-sites.md); where they differ, this file wins. Sections cited as "job sites §n" are in the latter.

## 1. Why

LinkedIn's **Date posted** filter jumps from 24 hours to a week. Someone who checks every two or three days either misses jobs or goes through a week of old ones. LinkedIn's search accepts any window (`f_TPR=r<seconds>` in the URL) and names it on the filter button; only a way to pick it is missing.

## 2. What the user sees

While LinkedIn is on (job sites §6), the open **Date posted** dropdown on the results page (`/jobs/search-results/`) has two more choices that look like LinkedIn's own:

```text
○ Past month
○ Past week
○ Past 3 days
○ Past 2 days
○ Past 24 hours
      [Reset] [Show results]
```

- A click on either opens the same search with that window at once, without **Show results**. Keywords, location and every other filter stay; the open job and the page number reset.
- A choice LinkedIn already shows is not added again: LinkedIn lists an active 2 or 3 day window itself, ticked, at the top.
- With **Past 24 hours** ticked LinkedIn moves it to the top; the two choices are then last.
- LinkedIn turned off: the choices go at once, also from an open dropdown (job sites §10).
- Pages in another language, or a dropdown Stillhunt does not recognise: nothing is added, everything else works.

There is no setting and no new permission.

## 3. Wording

Two sentences of the LinkedIn note (job sites §8.1) read, everywhere it appears: "…it never automates anything, never sends requests to LinkedIn on its own and never copies LinkedIn data anywhere. It only dims, labels and sorts job cards and adds two choices to the date filter, in your own browser."

## 4. Not covered

- Other windows, or a window the user types in.
- The date choices in LinkedIn's **All filters** panel.
- Remembering the last window.

## 5. Approach

Chosen: **rows in LinkedIn's own dropdown that open a URL.** Considered and rejected:

- **Wait for Show results**, as LinkedIn's own choices do. The dropdown's state belongs to LinkedIn's code; Stillhunt would have to intercept its button and fake its radios.
- **A separate Stillhunt control** near the filters. Sturdier, but one more thing on the page, away from where the user looks for a date.
