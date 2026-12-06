# Decision log

Calls made while building the explorer without stopping to ask. Each one can be changed; the file and line to touch is named where it helps.

## Privacy (fixed rules, not open for change)
- Your export is read and processed only in your browser. The page cannot make network requests (CSP `connect-src 'none'`), there is no server code, and no listening data is ever committed to this repo. Tests use a synthetic export from `tools/make_fixture.mjs`.
- **The export is kept in this browser by default** (changed December 2026 at the owner's request, so a refresh doesn't clear it). The "Keep it in this browser" box on the welcome screen is ticked; untick it to keep the data in the tab only. It's stored in IndexedDB on that device only and never uploaded. Settings has "Remove my listening history from this browser", which asks twice and then deletes it; the footer has the same link. If saving fails (storage full or blocked) the page says so and keeps working in the tab.
- The IP address field in the export is never read.
- The synthetic fixture uses made-up device names. Earlier commits used three generic, widely sold device model strings; they identify no one but were replaced to remove any doubt.

## Libraries and look
- **Apache ECharts 6** (Apache-2.0) for the area, bar, heatmap, calendar and treemap charts. It is vendored as one ES module, so there is no build step and nothing loads from a CDN. D3 and Observable Plot were the alternatives; ECharts gave tooltips, keyboard-friendly tables, a calendar and a treemap with far less code.
- The hero day-by-hour chart is hand-drawn on a canvas, because it has about 100,000 cells and redraws on every filter.
- Design direction "studio at night": dark theme first, a magma-like ramp (plum to gold) for amounts, Barlow and Barlow Semi Condensed (OFL, self-hosted), and the headline written as a sentence about your listening. Light mode has its own color steps rather than an inversion.

## Counting
- A stream's time is when it **started**: the export's `ts` is when it ended, so start = end − length played (rounded up to the whole second).
- A "play" is a stream of 30 seconds or more, which matches Spotify's own royalty rule. The header lets you change it (any length, 30 s, 1 min, 2 min).
- Exact duplicate rows (same end time, track and length) are dropped. Real exports often contain a few hundred to a thousand of them.
- Music is shown by default. Podcasts and audiobooks are separate toggles, because a single audiobook can outweigh months of music.
- **Skipped** counts a stream if Spotify marked it skipped *or* it ended with Next. Counting only Next misses most skips that Spotify itself records.
- **Discoveries** leave out the first 30 days of the export (everything looks new at the start), and streams of 0 ms don't count as hearing an artist.
- Songs are keyed by name + artist, so the same song on a single and an album counts once. Each song takes its artist name from its first stream; Spotify occasionally credits the same track differently, which shifts a handful of streams.
- "Biggest day" adds up every stream that day, so two devices playing at once can push a day past 24 hours. It is left as is because it is what Spotify recorded.
- On touch screens, the first tap on a chart reads the value and a second tap on the same mark filters. A mouse click filters at once. The top lists filter on the first tap, since their names and values are already visible.
- When only podcasts or only audiobooks are shown, the lists say shows and episodes (or books and chapters) and the albums list is hidden.

## Time zone
- The site defaults to **the browser's own time zone**, falling back to America/New_York if the browser doesn't report one. Each visitor gets their own zone. It can be changed in the header and is remembered.

## Layout and interaction
- Filters live in the URL, so Back undoes a filter and a link reopens the same view. The URL carries a short id of the export, so a link made from one export never applies name filters to another.
- On phones, the treemap is replaced by its table, the calendar runs top to bottom, and nothing in the header sticks when the screen is short (landscape).
- A tap on the hero chart only reads the value. Dragging zooms in. Filtering by hour is a mouse click on the hour label, H on the keyboard, or the week chart.
- Every chart has a "Show as a table" view whose rows can be clicked to filter.

## Left for later
- Charts below the fold are still drawn on every filter change. With a ten-year export a filter change settles in about 150–380 ms on a laptop; drawing off-screen charts only when they scroll into view would help on older phones.
- Clicking the same item on and off many times adds a history entry each time.

## Wrapped against your history
- Spotify's Web API can't return past Wrapped results (see the decision record linked from the project), so the listener brings the list: paste the songs of a "Your Top Songs YYYY" playlist (copied from the desktop app as track links, in playlist order), or type "Song - Artist" lines. Playlist order is Wrapped's ranking. At most 100 lines are read.
- The pasted list is matched by Spotify track id first, then by song name and artist, then by a song name that is unique in the export. Lines that match nothing are counted and shown in the table.
- Three rankings are compared: Wrapped as published; Wrapped's published rules applied to the export (January 1 to a cut-off that defaults to November 15 and can be changed, plays of 30 seconds or more, ranked by play count, private-session plays left out); and the whole calendar year by the page's current measure.
- The comparison ignores the page's filters, so it always covers the whole year of music.
- The pasted list is kept only in the open tab. It is not saved with "Remember", and nothing is sent anywhere.
- The Wrapped data file from Spotify's account download isn't read yet: its format isn't documented, and one year of top lists is already covered by pasting.

## Redesign: pages, panel and time (December 2026)
The full plan is in docs/REDESIGN.md. These are the judgment calls made while building and reviewing it (three review rounds, each covering design, interaction and accessibility, and code and data).
- **Pages instead of one long dashboard.** Overview, Artists, Albums, Songs, Years, Habits, Plays and Wrapped each have their own page and URL. Artists, albums and songs also get a full page each. The export's fixed structure drives this: every row has the same fields, so every page is built from the same parts (summary line, timeline, table, facets, panel).
- **DRUIDS principles over the overlay idea.** Following the owner's note, the layout follows DRUIDS (facets on the left, dense tables with in-cell bars, one unit per column, functional colour, a side panel for details) rather than stacking overlays.
- **The side panel** pushes the table aside at 1440px and wider, sits over it (below the header, so the time controls stay usable) from 900 to 1439px, and fills the screen on phones, where the page behind it is made unreachable. Opening it from a row is a history step, so Back closes it. ↑/↓ (keys or the panel's buttons) step through the list; stepping replaces the history entry instead of adding one per row.
- **In the panel, the lists you drill into come first** (an artist's albums and songs), with a one-line rank by year. The full page keeps the by-year chart.
- **Time stepping** (‹ › and [ ]) moves by the range's own length: a year, a run of months, or days. It skips periods with no plays under the current filters, so it never lands on an empty year. A period with nothing in it says so and offers the nearest periods that have listening, all time, and removing each filter.
- **Change columns compare per day**, with both periods cut to the dates your history covers, so a part-month or part-year compares fairly. There's no change column when the previous period starts before your history or has no plays. Years with fewer than 30 days of listening show "too little" instead of a huge multiplier.
- **The Years page always shows every year.** Other filters apply; a picked time range marks its year rather than hiding the rest.
- **Colour follows the entity, within what you are looking at** (revised after the owner's feedback that colour "needs some better implementation"). The eight colours go to the eight most-listened artists of the current time range and filters (music only, ranked by time whatever the Time/Plays switch says, so the switch never recolours). The eight most-listened artists of all time each own a home colour and always show in it when they are coloured; any other artist in the top eight keeps the colour it had last if that colour is free, else takes one picked from its id, else the first free one. So an artist keeps its colour while it stays in the top eight, the all-time favourites never change colour, and a year from long ago is no longer all grey. The cost: a colour can mean a different artist in a different period (only ever one artist at a time). Albums and songs take their artist's colour everywhere (table rows, panel lists, the year panel, Overview top lists); artists outside the eight get a grey swatch. Bars inside tables stay a neutral grey and orange stays the accent. Stacked bands are drawn in slot order, the palette's validated neighbour order, not in rank order.
- **Timeline scale: "Own" by default.** A highlighted (hovered or open) row is drawn on its own scale, filling the chart's height, because on ten years of data an album's part of the grey totals was an invisible sliver. "Share of all" puts it back over the grey totals. One unit and one axis either way; the top label says what the axis tops out at, and the key above the bars names the series and says "on its own scale". The setting is shared by every page and kept between visits; the panel and detail pages have the same switch.
- **Colour by (explorer timelines): None, Artist or Platform.** With no row highlighted, the bars can split into the scope's coloured artists plus a grey "Everyone else" band, or into platforms (the most-used seven take slots 1 to 7, as a separate legend; platform colours are not artist colours, and the key names every band). On its own scale the grey rest is left out so the coloured bands fill the height. Shared by the three explorer pages and kept between visits.
- **Group by artist** on Albums and Songs: rows gather under a heading row per artist (its colour, name, count and sums in the number columns), artists in order of their own total, the chosen sort kept inside each group. Ranks stay the overall ranks. It is page state in the URL (`group=artist`) and resets when you change page, like sort. ↑/↓ and the panel's arrows pass over the headings.
- **How your taste moved: "Each artist"** shows small multiples, one small timeline per top artist, all on one shared scale so their shapes compare honestly; each is named (a link to the artist) with its total. The stacked chart stays for "Amount" and "Share of listening".
- **Facets** count every value under all the other filters (not their own), so you can see what picking another value would give. Clicking a value keeps only it; + includes it as well; − excludes it. Groups with nothing in them are hidden.
- **Columns drop by priority** as the table narrows (by-year trend and last played first, then songs, skipped and first played, then share and change), so names keep about 220px.
- **The browser tab title never contains an artist, album or song name**, because browsers sync history titles to accounts.
- **CSV downloads** are made in the browser, start with a byte-order mark so spreadsheets read non-Latin names, export raw numbers (ratios, ISO dates, seconds), and prefix any cell that could run as a formula.
- **Left for later from the reviews:** collapsing the facets column while the panel is open on 1440–1679px screens; labelling the stacked "How your taste moved" bands directly instead of with a legend; a single-hue ramp for the heatmaps (the current ramp is the validated multi-step one); day ticks on month-long timelines; a month grid in the time popover; a history entry for the phone Filters sheet.

## Insights page and the December 2026 additions
- **A new Insights page**, built from DRUIDS patterns (Query Value tiles, Change graph and Top List, Timeseries with a monitor-style baseline, Histogram, Scatter). It follows the filters, time range and Time/Plays switch like every other page, and every chart has a table view.
- **Change pills are neutral.** More listening is neither good nor bad, so the pills (and every rising/falling bar in tables) are grey; the arrow, the side of the midline and the sign show direction. Blue and red belong to artists in the categorical palette, so they are not used for up and down.
- **Changes compare per day** against the period ‹ would step to. With all time picked the tiles show no change, and Biggest movers compares your last twelve months with the twelve before.
- **Biggest movers are ranked by how much listening was gained or lost** against the earlier period's pace, and that number is the column with the bar; the percentage is shown beside it.
- **Days that stood out:** "usual" is the average of the 28 days before (fewer at the very start of your history), and needs 14 days with listening in that window so days right after a gap aren't all flagged. A day must be at least an hour (or 20 plays) above usual. The list is ranked by how far above usual, which it shows.
- **A listening session** is a run of streams with gaps of 30 minutes or less. **On repeat** counts plays inside any seven days and needs at least five. The **depth and breadth** scatter covers your top 300 artists with ten minutes or more; the coloured artists keep their colours and everyone else is grey.
- **The time range stepper** uses drawn chevrons, centred text, and a disabled arrow that stays visible but dimmed.
- **Colouring by platform** hides the artist swatches in the table below, so a platform's colour is never read as an artist's.
- **Left for later:** clicking a band in the key to show that artist alone; per-group sums that follow the table's filter box; a history entry for the phone Filters sheet; telling other open tabs when the data is removed.
