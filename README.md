# Listening History Explorer

A private, in-browser explorer for your Spotify **Extended streaming history** export. Slice every play by artist, album, song, year, month, week, day of week, hour, platform, device, country, how plays started and ended, and shuffle, with stacking filters, a zoomable timeline, heatmaps, top lists, a pivot table and the raw play log.

**Your data never leaves your browser.** The site is plain static files. You pick `my_spotify_data.zip` (or the `Streaming_History_*.json` files inside it), a Web Worker unzips and parses it locally, and everything is computed in memory. Nothing is uploaded. Saving to this browser's IndexedDB is opt-in ("Remember it on this device"), and "Remove it from this browser" deletes it. A Content Security Policy (`connect-src 'none'`, in `web/index.html` and `web/_headers`) blocks the page from making any network request with your data.

**Never commit an export to this repo.** `.gitignore` blocks `*.zip`, `*.json` and `Spotify*/`.

## Get your data

Spotify → Account → Privacy settings → Download your data → **Extended streaming history**. It arrives by email as `my_spotify_data.zip`, usually within a few days.

## How it counts

- `ts` in the export is when a stream **ended**, in UTC. Start time = `ts` − `ms_played`, and its day, hour, weekday, week (Monday to Sunday), month and year are read in the time zone you pick (default America/New_York, with daylight saving).
- A **stream** is a row. Exact duplicate rows (same time, item and duration) count once. Rows that played for 0 ms (queued or loaded but never heard) are not streams: they add no time, play, skip, day, artist or song.
- **Time** sums every stream. **Plays** count streams of at least 30 s by default (changeable: any length, 1 min, 2 min).
- **Skipped** means the stream ended with the next button (`reason_end` `fwdbtn`). The export's own `skipped` field is not used: it only exists from 2022 on, so it would make skipping seem to start then.
- Each row is credited to the names it carries, even when one track id carries different album or artist names over the years (a deluxe re-release, a renamed artist).
- A "song" is title + artist (ignoring case), so the same song on an album and a compilation counts once. Albums are album + artist. Music videos in `Streaming_History_Video_*` count as music.
- Rankings break ties the same way everywhere: by the measure, then time, then first seen.
- Changes against an earlier period are per day, so periods of different lengths compare fairly; a previous period cut short by the start of your history is compared if it covers at least 30 days.
- A listening session is a run of streams, taken in the order they started, with no more than 30 minutes between one ending and the next starting.
- IP addresses in the export are never read.

### Checking the numbers

`npm test` runs the `math` suite, which recomputes every breakdown (artist, album, song, year, month, week, day, weekday, hour, unique counts, skips, sessions) from a synthetic export with an independent counter (`tools/vt/reference.mjs`) and checks the app agrees exactly, plus the formatters at their rounding edges. The `invariants` suite checks that every slice adds up to its total under random filters; `node tools/vt/run.mjs --suites invariants --export my_spotify_data.zip` runs it on your own export, locally. To check a real export on your own machine, `tools/verify/` has a separate pandas reference: unzip the export, run `ref.py` on it, `app_dump.mjs` on the zip, and `compare.py` on the two outputs. Nothing leaves your machine, and the outputs are git-ignored JSON.

## Run locally

```
cd web && python3 -m http.server 8788
```
then open http://localhost:8788.

## Deploy

Same setup as krisha-mapper: a Cloudflare Worker that serves `web/` as static assets (`wrangler.jsonc`, no build step, no server code). `npx wrangler deploy`, or connect this repo under Cloudflare → Workers & Pages so a push to `main` deploys.

## Code

| File | What it does |
|---|---|
| `web/js/zip.js` | Minimal zip reader (DecompressionStream, no dependencies) |
| `web/js/ingest-worker.js` | Parses the export into typed columns and dictionaries |
| `web/js/data.js` | Local-time fields, dimensions, filtering, aggregation |
| `web/js/charts.js` | SVG/HTML timeline, heatmap, bar lists, tooltip |
| `web/js/app.js` | Filters, URL state, rendering |
| `web/js/store.js` | Optional IndexedDB save |
