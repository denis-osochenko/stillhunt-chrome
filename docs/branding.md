# Stillhunt: brand

Status: **Draft** · Product requirements: [PRD](prds/2026-12-16-initial.md)

## 1. Name

**Stillhunt**: one word, capital S only. Not `StillHunt`, `Still Hunt` or `stillHunt`. Lower case `stillhunt` is used only in identifiers: the repository, package name, and CSS/storage prefixes.

Store listing name: **Stillhunt – job search tracker in Excel or Google Sheets**. "LinkedIn" is never part of the name. Where a listing or page says which site works, it says so as the current support ("works with LinkedIn"), not as the product's identity.

### Why Stillhunt

A *still hunt* is a hunting technique: instead of chasing, you move slowly, stop often, stay quiet and watch for what's new. That describes both the product and the job search it supports:

- **Patience over volume.** The product doesn't apply for you or spray applications. It helps you see clearly and keep a good record.
- **Quiet.** It doesn't hide anything or add banners and popups. It dims, sorts and labels inside LinkedIn's own UI, so the page still looks like LinkedIn.
- **Watching for what's new.** Fresh postings stand out. Postings you've already handled step back, and the ones you're interviewing for show their status.
- **A record of the hunt.** Your applications live in a sheet you own.

The name is also short, easy to say, and unlike anything else in the category, which is full of `Job…`, `Apply…` and `…Track` compounds.

### Availability (web search, 2026-11-19)

- No app, browser extension, GitHub project or job tool named "Stillhunt" was found.
- The only uses are in games: [Stillhunt](https://classicreload.com/stillhunt.html), a 1996 DOS game, and [Still Hunt](https://www.destinypedia.com/Still_Hunt), a weapon in Destiny 2. Neither is in our category.
- Names considered and rejected because job trackers or LinkedIn extensions already use them: Jobtrail, Huntlog, Applyline, ApplyTrace, JobCairn, Rolecall, Rolebook, JobLedger, JobTally, Applymark, BeenThere, Jobheron.
- Backup name: **Heronry**.

Still to do before public release:

- search the Chrome Web Store directly;
- reserve the GitHub organization or repo name `stillhunt`;
- check `stillhunt.app` / `stillhunt.dev`;
- run a quick trademark search (USPTO, EUIPO) in software classes 9 and 42.

## 2. Positioning

**One line:** Stillhunt organises your job search in a spreadsheet you own, an Excel file or a Google Sheet, and shows it on the job sites you browse. LinkedIn is the first supported site.

The store short description is 132 characters at most.

**Taglines** (pick one for the README and store banner):

1. *Hunt quietly. Keep the record.*
2. *Your job search in a sheet you own, at a glance on the job sites you browse.*
3. *See what's new. Remember what's done.*

Recommended: **1** for the brand, **2** for the store listing, where clarity matters more than character.

### What makes it different

Existing tools fall into three groups. Stillhunt combines the useful part of each and leaves out what users dislike:

| Group | Examples | What they do | What we do differently |
|---|---|---|---|
| **LinkedIn filters** | [Hide Applied Jobs LinkedIn](https://chromewebstore.google.com/detail/hide-applied-jobs-linkedi/jkoegkdeggghnoenfgjoklfkmihkighf), [LinkedIn Job Filter](https://chromewebstore.google.com/detail/linkedin-job-filter/djmcjhmjaacdnocbiobohbebillhcnil), [Job Sniper](https://chromewebstore.google.com/detail/job-sniper-linkedin-job-f/nkecjijhphhgkoihgcggfghcgigbigea), [JobZap](https://www.jobzap.app/), [Job Search Filter](https://chromewebstore.google.com/detail/job-search-filter-%E2%80%94-hide/lbpfijpapbbpdmniijjbbhgaagoiihkg), [LinkedIn Job Sorter](https://github.com/riya0920/linkedin-job-sorter-extension) | Hide jobs by LinkedIn's own labels (Applied, Viewed, Promoted) or keywords. Some sort newest first. | We **dim, never hide**, and the reason comes from **your own record**, not just LinkedIn's labels. That includes **company-level** awareness ("you're already talking to this company about another role") and the current status on the card. |
| **Tracker services** | [Huntr](https://huntr.co), [Teal](https://www.tealhq.com/tool/job-search-chrome-extension), [Simplify](https://simplify.jobs), [Applylane](https://chromewebstore.google.com/detail/applylane-job-application/pcmgmogfgofkgppmdlpnejailchcmjao) | Save jobs to the vendor's own board, often with an account, paid tiers, AI and autofill. | **No account, no server, no AI, free for noncommercial use, source available.** The data lives in a spreadsheet the user already knows how to use. |
| **Sheet loggers** | [Job Application Tracker Google Sheets](https://chromewebstore.google.com/detail/job-application-tracker-g/inmcebaafkagackllfcnfmegdjpjgloj), [Job Tracker: Save to Google Sheets](https://chromewebstore.google.com/detail/job-tracker-save-job-appl/odfdbeeekmaojfpnnmfhllablhgnlccl), [linkedin-job-tracker](https://github.com/saloni137/linkedin-job-tracker), [Job Application Logger](https://jobs-logger.com/), [piyushd12/job-application-tracker](https://github.com/piyushd12/job-application-tracker) | Append applications to a Google Sheet, sometimes automatically. A few show a badge on postings already applied to. | The sheet **drives the LinkedIn view** (dim, sort, freshness, status colors), not just stores rows. Labels with categories and row colors make it a usable tracker. Private by design (`drive.file` scope), where some competitors require a sheet shared publicly with edit rights. |

**Closest competitor:** [Job Application Tracker Google Sheets](https://chromewebstore.google.com/detail/job-application-tracker-g/inmcebaafkagackllfcnfmegdjpjgloj). It auto-logs to your sheet, shows a color-coded status badge on postings, and reads Gmail to update statuses. It's closed source, adds autofill, and is badge-oriented rather than reshaping the results list. Stillhunt's edge: source available, no Gmail access, dimming and sorting the whole list, and company-level matching.

**Don't compete on:** autofill, AI resume matching, auto-apply, or job discovery. These are crowded, and they conflict with the "quiet" brand.

## 3. Voice

Calm, plain and precise, like a good colleague keeping notes for you.

| Do | Don't |
|---|---|
| "Added to your tracker · Undo" | "🎉 Awesome! Job saved!" |
| "Couldn't reach your sheet. Using the copy from 14:02." | "Oops! Something went wrong 😢" |
| "Applied 30 Oct · Tech interview" | "You're crushing it! 3 interviews this week!" |
| "Stillhunt never hides jobs." | "Supercharge your job hunt 10x with AI" |

- Short sentences, no exclamation marks, no emoji in the UI.
- Name things the way the sheet does: *label*, *status*, *tracker*, *row*.
- Job searching is stressful. The product never celebrates volume or comments on rejections. A closed row is grey, not red (see PRD §5).
- Hunting language belongs to the brand (name, tagline, icon), **not** to the UI copy. Buttons say "Add to tracker", not "Bag this job".

## 4. Visual identity

### Principles

1. **Native first.** Inside LinkedIn, Stillhunt uses LinkedIn's fonts, spacing and neutral colors. The brand appears only in the widget, options page, dashboard and store assets.
2. **Color means status.** On LinkedIn and in the sheet, color is reserved for status categories and freshness, never decoration.
3. **Don't look like LinkedIn.** No LinkedIn blue as the brand color and no LinkedIn logo or "in" mark anywhere, to avoid implied affiliation.

### Brand colors

| Token | Hex | Use |
|---|---|---|
| `brand-ink` | `#1F3A34` | Primary: icon, headings, primary buttons in extension pages. Deep pine, calm and distinct from LinkedIn blue. |
| `brand-moss` | `#5E7D6E` | Borders, chips and icons on brand surfaces. Too light for small text on fog (4.0:1): secondary text uses the shade in the table below. |
| `brand-dawn` | `#E8B04B` | Accent for new posts, notices and the dot in the icon. Never text on light grounds and never a focus ring. |
| `brand-paper` | `#F6F4EF` | Text on pine: the brand bar, primary buttons and the icon ripples. |
| `brand-fog` | `#EEF2EF` | Background of extension pages (light theme). |
| `brand-night` | `#111B19` | Background of extension pages (dark theme). |

### Extension page colors

Roles used by the options page, onboarding and the Picker page. Every text color passes WCAG AA (4.5:1) on its background. The pages follow the OS setting until the user picks light or dark with the popup's toggle, and the choice is remembered.

| Role | Light | Dark |
|---|---|---|
| Background | `#EEF2EF` (`brand-fog`) | `#111B19` (`brand-night`) |
| Body text | `#18211F` | `#E4ECE8` |
| Headings, primary buttons | `#1F3A34` (`brand-ink`) | `#B9D3C6` |
| Secondary text | `#4A6358` | `#9DB5A9` |
| Field labels | `#3F5A4E` | `#A9C0B4` |
| Error messages | `#8A5A12` | `#E5A853` |

- Fields and footer bars sit on the white surface (`--sh-surface`), and sections are never boxed. Secondary text is for captions and hints such as examples. Values and choices the user reads or edits use body text.
- Errors use the in-progress amber, darkened for contrast, never red: the brand doesn't alarm.
- Keyboard focus: text fields show focus by their border turning pine (`--sh-focus`) with a soft halo (`--sh-focus-halo`); buttons, links, radios and checkboxes get a 2px pine outline 2px outside, and inside the pine brand bar the outline is paper-coloured (`--sh-bar-text`). Dawn is never used for focus. Dark theme uses pale pine.

### Layout and components

- The brand bar is a pine band at the top of the popup, settings and set-up pages, holding the mark, the page title (the page's h1) and the actions. The mark's ripples continue faintly across the band, the only ornament.
- The page column is 960px, centred, on the fog background.
- Settings sections are two columns: title and one-line description left (260px), controls right. They are separated by a hairline and space, never boxed in cards, and carry no shadows.
- Controls are 40px tall with 8px corners; in the popup every boxed field and button is 44px, except the 32px buttons of the My details band, and the job's Company, Title and Link are lines in the brand band, not boxes; option rows and notices have 10px corners; status pills are fully round.
- The popup's add form is a job card: the headline sits right under the header inside the pine brand band as three full-width lines, each with a thin bottom rule — Company (22px bold, `--sh-text-headline`, with a "Required" caption on the right), Title and Link (a link icon, URL cut with an ellipsis) — their labels visually hidden, placeholders "Company" and "Job title, as the posting names it", and a focused line shows a 2px rule. Below the band: Status and Salary in one row (Status wider), then "Add a note", then the footer with Clear and Add to tracker; on a job page only the Link is filled, the cursor starts in Company, and Add to tracker stays faded until there is a company. Status is one field painted in the chosen status's tone (ground, ink and a ring), a native select styled with Chrome's customizable select (`appearance: base-select`); the open list groups statuses under their sheet category names, shows each status's dot, marks the chosen one with a check, opens above or below the field on whichever side has more room, and scrolls when long, and the settings page's Default status uses the same grouped list without the tint.
- The popup ends with the My details band, in the same pine as the header, so the two frame the form. Its heading row holds "My details" (13px semibold) and an underlined Edit in `--sh-bar-muted`; below it, one button per filled detail with its name and a 14px copy icon, 32px tall, wrapping with 8px gaps, on the header controls' faint tint with a `--sh-bar-line` border. Copied, a button is solid paper with pine text and a check; failed, it keeps its colours with a paper border. Its size never changes, and the words in the heading row tell the outcome. The band shows up to three rows of buttons, then scrolls inside itself.
- Spacing follows a 4px grid: 4, 8, 12, 16, 24, 32, 48.
- Buttons: one filled primary per view, secondary outlined on white, quiet text-only, destructive brick outline only for sign-out. A disabled button keeps its own shape and colours and fades to 45% (`--sh-disabled-opacity`), so it reads as "not now", not as another control. A footer bar (popup) holds two mirrored buttons, the secondary on the left and the primary on the right, with the same height (44px), type size and side padding.
- Status pills show a category's dot and a tinted ground (colours derived from the category's colour in the sheet, see Status colors), with the label as the main signal.
- Notices are amber boxes (`--sh-notice-*`) for things worth a look; problems get the same shape, never red.

### Motion

Still by default. The only animation is the ripple on the Picker page while it waits; it stops once the page has an answer, and never plays when the OS asks for reduced motion. Hover and press feedback stay under 150 ms.

### Status colors

Shared by sheet rows, LinkedIn cards and the dashboard (PRD §5, §9). The hex values are starting points. Final values must pass WCAG AA contrast for text in light and dark themes, and stay distinguishable for color-blind users. The label text is always the primary signal.

| Category | Row tint (sheet) | Chip / accent (UI) |
|---|---|---|
| Saved, Applied | none | On LinkedIn cards, LinkedIn's own neutral link color, so it blends in (PRD §9). `brand-moss` elsewhere. |
| In progress | `#FFF1D6` | `#B7791F` |
| Offer | `#E3F4E8` | `#2F855A` |
| Closed | `#EEEEEE` | `#718096` |
| Fresh posting | none | `#2F855A` text and border |

In the extension UI the colour of a status comes only from the sheet: the colour of the label's category on the Categories tab. `src/tracker/tone.ts` turns that colour into a pill ground, an ink and a dot for each theme, nudged until the ink reads at AA (4.5:1) and the dot at 2.5:1 on the ground. The popup and settings show it as a dot (status select, category heading) or a pill (status lists). A label whose category has no colour, no category, or no entry in the sheet shows the neutral pill (`--sh-tone-quiet-*`). No colour is chosen by category name.

**LinkedIn badges.** The badge on a LinkedIn job card is one rounded chip in two parts. The left part is a dot and the status in semibold on the category's tinted ground; the right part is plain text for the details. A same-company badge shows a hollow ring and an outline instead of a filled ground. Everything the extension adds stays inside this one chip. The chip is always one slim line: when the text does not fit the card, the end of the right part (or of the status, for a quiet chip) fades out at the edge and hovering the chip shows the full text. The tint is the same tone as the popup and settings use; a label without a colour uses a neutral grey-green. A badge for LinkedIn's own marks only (Viewed, Saved, Reposted) is quiet: regular-weight muted text in a thin grey outline, with no fill and no dot, so the tracked jobs are the only filled chips in the list.

### Icon

Concept: **a still pond seen from above**, drawn as a rounded square in `brand-ink` with two thin `brand-paper` concentric ripples, slightly off-center, and a `brand-dawn` dot where the ripple starts. The dot reads as "something new just appeared", and the ripples as calm attention.

- One mark everywhere: the extension icon, the heading of extension pages and the Picker page use the same pine drawing, in both themes. On dark backgrounds (the dark theme) the tile's edge fades into the background; the ripples and dot still carry the shape.
- Sources: `brand/icon.svg` and `brand/icon-16.svg`.
- It must read in the toolbar, light or dark, so the toolbar version (`brand/icon-16.svg`, rendered at 16 and 32 px) drops the outer ripple, centres one full-strength ripple and edges the tile with a 1 px `brand-moss` rim: the pine tile alone is as dark as Chrome's dark toolbar (1.1:1), the rim 2.4:1. The 48 and 128 px icons keep the full drawing.
- The 128 px icon is 96 px of artwork centred on a transparent square, per Chrome's store guideline.
- No crosshair, binoculars or animals. Crosshairs are already used by other job trackers, and weapons don't fit the calm brand.
- Done: 16, 32, 48, 128 px (extension). Still needed: 440×280 (store small tile), 1400×560 (store marquee), and a social preview image for GitHub (1280×640).

### Type

- Extension pages use Atkinson Hyperlegible Next, bundled with the extension (400, 600 and 700; latin and latin-ext subsets, which cover the European languages written in Latin script), so nothing is downloaded at run time. It is chosen for legibility: distinct letterforms keep small text readable. The system UI font stack is the fallback.
- Sizes: 28 px page heading, 18 px section title and company, 15 px body and fields, 14 px buttons and descriptions, 13 px labels and captions. Line height 1.5, 1.2 for headings.
- The website's hero heading grows with the window from 40 px (`--sh-text-display`) to 64 px. The hero is centred on large ripples drawn from the mark, spreading from the store button, which carries the dawn dot.
- The website and the Picker page use the same tokens and the same bundled font as the extension pages: their stylesheets import `src/ui/styles/tokens.css` and `fonts.css`. A page with no script follows the OS colour scheme.
- The wordmark "Stillhunt" is set in the same family at bold weight.

## 5. Usage rules

- Always say "for LinkedIn", never "LinkedIn's" or "by LinkedIn".
- The README footer and store listing include: *"Stillhunt is not affiliated with, endorsed by, or sponsored by LinkedIn Corporation. LinkedIn is a trademark of LinkedIn Corporation."*
- Screenshots of LinkedIn in store assets and the README use a demo profile and blur other people's names and photos.
- Code identifiers move from `ljf` to `sh`: CSS classes `sh-…`, storage keys `sh:…`, and the global namespace `Stillhunt`. This happens as part of M0 in the PRD.
- Design values live in `src/ui/styles/tokens.css`; components use token roles only (enforced by `test/guards/style-guard.test.ts`).
