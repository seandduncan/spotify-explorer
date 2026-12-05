# Decision log

Calls made while building the explorer without stopping to ask. Each one can be changed; the file and line to touch is named where it helps.

## Privacy (fixed rules, not open for change)
- Your export is read and processed only in your browser. The page cannot make network requests (CSP `connect-src 'none'`), there is no server code, and no listening data is ever committed to this repo. Tests use a synthetic export from `tools/make_fixture.mjs`.
- **Saving in the browser is off by default.** A "Remember it on this device" box on the welcome screen (and a link in the footer later) stores the parsed data in IndexedDB on that device only. "Remove it from this browser" asks twice, then deletes it. Without the box ticked, closing the tab forgets everything.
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
