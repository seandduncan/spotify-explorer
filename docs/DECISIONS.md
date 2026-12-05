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
- Exact duplicate rows (same end time, track and length) are dropped. Your export had about 1,100.
- Music is shown by default. Podcasts and audiobooks are separate toggles, because a single audiobook can outweigh months of music.
- **Skipped** counts a stream if Spotify marked it skipped *or* it ended with Next. Counting only Next gave 9% on your data; Spotify's own flag gives a fuller picture.
- **Discoveries** leave out the first 30 days of the export (everything looks new at the start), and streams of 0 ms don't count as hearing an artist.
- Songs are keyed by name + artist, so the same song on a single and an album counts once.

## Time zone
- You picked America/New_York. The site now defaults to **the browser's own time zone** (which is New York for you at home), falling back to New York if the browser doesn't report one. Anyone else who uses the site gets their own zone. You can change it in the header; it is remembered.

## Layout and interaction
- Filters live in the URL, so Back undoes a filter and a link reopens the same view. The URL carries a short id of the export, so a link made from one export never applies name filters to another.
- On phones, the treemap is replaced by its table, the calendar runs top to bottom, and nothing in the header sticks when the screen is short (landscape).
- A tap on the hero chart only reads the value. Dragging zooms in. Filtering by hour is a mouse click on the hour label, H on the keyboard, or the week chart.
- Every chart has a "Show as a table" view whose rows can be clicked to filter.

## Left for later
- Charts below the fold are still drawn on every filter change. A full redraw takes about 200–280 ms on a laptop with your data; drawing off-screen charts only when they scroll into view would help on older phones.
- Clicking the same item on and off many times adds a history entry each time.
