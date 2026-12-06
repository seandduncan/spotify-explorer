# Redesign plan: pages per entity, explorer layout

Why: the single long page works, but moving between time periods and zeroing in on an artist, album or year is clunky. Every
click filters the whole page and the context of "what am I looking at" gets lost. This plan restructures the site around
dedicated pages, following the principles of Datadog's DRUIDS design system (not its look).

## What we take from DRUIDS

| DRUIDS principle | What it means here |
| --- | --- |
| Clarity; guide the user | One page answers one question. The page title says what the page is; the scope bar says what is filtered. |
| Deliver the goods | Numbers are visible without hovering: tables with in-cell bars and values, big-number tiles, direct labels. Hover adds detail, never the only route. |
| Users want density | Tables, not cards. 13px body in tables, 32px rows, tabular figures, right-aligned numbers with aligned units. |
| Visual regularity | 8px spacing scale (4, 8, 16, 24, 32, 48). Equal-width columns. Few borders, one radius per size class. |
| Respond to action; generous affordances | Whole rows are clickable. Strong hover and selected states. Quiet states: row actions appear on hover/focus. |
| Support keyboarding | ↑/↓ moves through table rows; Enter opens the side panel; with the panel open ↑/↓ steps to the next row and the panel follows; Esc closes; `/` focuses search. |
| Speed; two loading states | All work is local. Placeholders are sized to the real content so nothing jumps. |
| Plain language, sentence case, verbs on buttons | "Filter by this artist", "Open artist page", "Clear filters". |
| Avoid dead ends (EmptyState) | An empty result names the filters that caused it and offers to remove each one. |
| Functional color ("sunny day") | Color carries meaning only: the sequential ramp for amount, fixed categorical colors for artists that follow the artist (not its rank), status-free. |

Components we model (behaviour, not visuals): Header (sticky, gains a shadow on scroll), time range picker, Facet list
(checkbox list with counts; each facet ignores its own selection and respects the others), Table (toolbar with count,
search and sort; in-cell bars), SidePanel (from the right, non-modal on wide screens, full screen on phones), StackedPanels
(drill from artist to album to song inside the panel, with Back), EntityPill (active filters), PercentBar, Query value
tiles, Timeseries, Heatmap, Top list, Change (year over year).

## The export's fixed schema is the information architecture

Every Spotify Extended Streaming History export has the same fields, so the site can be built around them:

- Entities: artist → album → track (song = title + artist); podcast show → episode; audiobook → chapter.
- Time: `ts` (UTC end of play) → local day, week, month, year, weekday, hour.
- Amount: `ms_played` → time, and plays (≥ threshold).
- Context: platform, device (from platform string), country, shuffle, skipped, reason_start, reason_end, offline, incognito.

So the pages are fixed:

| Page | Route | Answers |
| --- | --- | --- |
| Overview | `#/` | How much, when, and who, at a glance. Each panel links to its page. |
| Artists | `#/artists` | Who did I listen to? Table of every artist. |
| Albums | `#/albums` | Which records? |
| Songs | `#/songs` | Which tracks? |
| Years | `#/years` | How did each year (and month) go, and what changed? |
| Habits | `#/habits` | When and how do I listen: week heatmap, hour, platform, device, country, shuffle, how plays started and ended, breakdown pivot. |
| Wrapped | `#/wrapped` | Wrapped against my history (unchanged logic). |
| Plays | `#/plays` | The raw log, newest first. |
| Artist / album / song / year detail | `#/artist/123`, `#/album/45`, `#/song/678`, `#/year/2021` | Everything about one thing, under the current time range and filters. |

The same detail view renders in two sizes: inside the side panel (compact) and as a full page (wide). Opening a row puts
`sel=` in the URL so a panel is linkable and Back closes it.

## Layout

```
┌──────────┬───────────────────────────────────────────────────────────────┐
│ Brand    │ Page title                 [Time range ▾] [Time | Plays] [⚙]  │  sticky header
│          │ Scope: [Music ×] [Artist: X ×] … Clear filters                  │  entity pills
│ Overview ├──────────────┬────────────────────────────────────────────────┤
│ Artists  │ Facets       │ Timeline (bars over the range, drag to zoom)   │
│ Albums   │ Type   ☑ ☐ ☐ │ ┌──────────────────────────────────────────┐   │
│ Songs    │ Year   ☐ …   │ │ 1,234 artists   [Find in table]  Sort ▾  │   │  table toolbar
│ Years    │ Platform …   │ │ #  Name ▇▇▇▇▇▇▇▇ 312 h  4,120  21%  ▁▃▅▂ │   │  rows with in-cell bars
│ Habits   │ Shuffle …    │ │ …                                         │   │
│ Wrapped  │ Ended …      │ └──────────────────────────────────────────┘   │
│ Plays    │              │                                   ┌─────────── side panel (from right)
│          │              │                                   │ Artist name   ↑ ↓ ×
│ Import   │              │                                   │ [Filter by] [Open page]
│ Settings │              │                                   │ tiles · timeline · albums · songs
└──────────┴──────────────┴───────────────────────────────────┴───────────
```

- Left nav: 200px, collapses to a top tab strip under 900px (scrolls horizontally, current page marked).
- Facets: 232px column on explorer pages; under 1100px they move behind a "Filters" button that opens a panel.
- Side panel: 480px (wide) from the right, over the content with a shadow; the table behind stays usable. Under 700px it is
  full screen with a Back button.
- Content max width 1440px, left aligned.

## State and URL

- Global scope: time range, content types, and entity/context filters (existing `S.f`). Persists across pages.
- Page state: route, sort, table search, selected row (`sel`), panel stack.
- URL: `#/<page>[/<id>]?from=&to=&k=&artist=&…&sort=&sel=&d=` — the old `#from=…` format still opens Overview.
- Navigating pages pushes history; filter changes push; panel row stepping replaces.

## Charts per page (dataviz skill: form follows the job)

- Overview: query-value tiles (time, plays, artists, songs, skip rate, longest streak); the day×hour spectrogram (the
  signature chart, kept); top 5 artists/albums/songs as top lists with in-cell bars and "View all"; taste-over-time stacked
  area (top 8); discoveries per month.
- Explorer pages: timeline bar chart of listening over the range (drag to zoom, click a bar to zoom); table.
- Years: one row per year: time, plays, artists, new artists, top artist, change vs previous year (diverging bar, gray
  midpoint); year × month heatmap; calendar for a picked year.
- Detail: tiles; timeline; for an artist: albums and songs tables; week heatmap; first and last played; share of total.
- Habits: week heatmap; hour-of-day bars; context top lists with PercentBars; pivot.

## Kept as is

Privacy model (local only, CSP connect-src 'none', opt-in IndexedDB), ingest worker, data model, metric and threshold
rules, time zone handling, Wrapped logic, table views for every chart, dark and light themes, the test suite (extended).

## Changes after design review (two reviewers: product design against DRUIDS, and data visualization)

Adopted:
- Moving between periods is the main complaint, so the time range gets stepping: a readable label with ‹ › buttons and
  `[` `]` keys that step by the current range's length (year to year, month to month). Year is time, not a facet.
- On a detail page the entity is the page, not a removable filter: breadcrumb "Artists / Name". Changing pages keeps the
  time range and filters and resets sort, table search and the open panel. No separate year page: a year row opens a
  panel, and "Show this year" sets the range.
- ↑/↓ always steps the rows of the table underneath; the panel stack resets. Esc backs out one layer at a time.
  Shift+Enter (or the expand button) opens the full page.
- The panel pushes the table at 1440px and wider and overlays below that.
- Quiet states dim row actions; they never hide them (touch has no hover).
- Facets: Type, Platform, Device, Country, How it started, How it ended, Skipped, Shuffle, Weekday, Hour. Clicking a value
  selects only it; Include and Exclude on hover and focus. Counts follow Time/Plays. Five values, then "Show more".
- Tables: name column flexes, numeric columns are fixed; one unit per column picked from its largest value; 32px rows;
  sentence-case headers; rank only when sorted by the metric; 100 rows then "Show 100 more"; CSV download made in the
  browser (a local file, nothing sent).
- One artist color map per dataset (top 8 artists of all time) shared everywhere; everyone else is gray. Charts about one
  entity use the series color.
- Change uses a neutral diverging pair (blue up, red down, gray zero line) plus signed text; partial first and last years
  are compared per active day and marked "partial".
- Timeline: days up to 60 days, weeks up to 18 months, months beyond; drag to select a range sets the global range (Back
  undoes it); click a bar to zoom to it. Gray totals with the hovered or selected row's part drawn in the series color.
- Overview keeps the generated headline sentence instead of a row of big-number tiles, then the spectrogram, then top
  lists that link to their pages, and taste over time. The treemap is cut (tables and panels replace it); discoveries move
  to Years.
- Years: per-year table with time, change, plays, artists, new-artist share, top-10 share, hours per active day, top
  artist; year × month heatmap; calendar; top-10 artists by year as a table; discoveries.
- Detail: numbers (time, plays, share, rank, first and last played, skip rate, finished rate), timeline, rank by year,
  how plays started, child tables (albums and songs, or tracks), and weekday and hour bars.
- Skip definition stays the app's own (skipped flag or ended by "next"); finished = ended as "played to the end".
- Dark-mode ramp low end lifted so a little listening never looks like none.
- Sentence case without articles on buttons ("Filter by artist", "Open artist page"). This is a deliberate deviation from
  DRUIDS's title case, to match the rest of the copy.
- Text labels instead of icons in the nav and settings.

Left for later: sessions, cumulative listening curve, platform over time, per-song play-length histogram.
