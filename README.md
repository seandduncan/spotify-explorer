# Listening History Explorer

A private, in-browser explorer for your Spotify **Extended streaming history** export. Slice every play by artist, album, song, year, month, week, day of week, hour, platform, device, country, how plays started and ended, and shuffle, with stacking filters, a zoomable timeline, heatmaps, top lists, a pivot table and the raw play log.

**Your data never leaves your browser.** The site is plain static files. You pick `my_spotify_data.zip` (or the `Streaming_History_*.json` files inside it), a Web Worker unzips and parses it locally, and everything is computed in memory. Nothing is uploaded. Saving to this browser's IndexedDB is opt-in ("Remember it on this device"), and "Remove it from this browser" deletes it. A Content Security Policy (`connect-src 'none'`, in `web/index.html` and `web/_headers`) blocks the page from making any network request with your data.

**Never commit an export to this repo.** `.gitignore` blocks `*.zip`, `*.json` and `Spotify*/`.

## Get your data

Spotify → Account → Privacy settings → Download your data → **Extended streaming history**. It arrives by email as `my_spotify_data.zip`, usually within a few days.

## How it counts

- `ts` in the export is when a stream **ended**, in UTC. Start time = `ts` − `ms_played`, shown in the time zone you pick (default America/New_York, with daylight saving).
- **Time** sums every stream. **Plays** count streams of at least 30 s by default (changeable: any length, 1 min, 2 min).
- Exact duplicate rows (same time, track and duration) are dropped. Music videos in `Streaming_History_Video_*` count as music.
- A "song" is title + artist, so the same song on an album and a compilation counts once. Albums are album + artist.
- "Skipped" means the stream ended with the next button.
- IP addresses in the export are never read.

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
