// Loads an export into the real app (headless Chromium) and dumps the app's own numbers in the reference's shape.
// Runs entirely on this machine; the export never leaves it.
//   node tools/verify/app_dump.mjs <export.zip> <out.json> [tz] [thr_ms] [--chrome /path/to/chrome]
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');
const args = process.argv.slice(2), ci = args.indexOf('--chrome'), CHROME = ci >= 0 ? args.splice(ci, 2)[1] : process.env.CHROME;
const [ZIP, OUT, TZ = 'America/New_York', THR = '30000'] = args;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const f = join(WEB, p); if (!existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream' }); res.end(readFileSync(f)); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Los_Angeles' });
await ctx.addInitScript(([tz, thr]) => { localStorage.setItem('tz', tz); localStorage.setItem('thr', thr); }, [TZ, THR]);
const p = await ctx.newPage();
p.on('pageerror', e => console.error('pageerror', e.message));
await p.goto(`${BASE}/?test`);
await p.waitForSelector('#welcome:not(.hide)');
await p.setChecked('#remember', false).catch(() => {});
await p.setInputFiles('#file', ZIP);
await p.waitForFunction(() => window.__LHE?.S.idx && !window.__LHE.S.pending && document.querySelectorAll('#ov-artist tbody tr').length > 0, null, { timeout: 180000 });
const out = await p.evaluate(async () => {
  const L = window.__LHE, S = L.S, v = S.v, ds = S.ds, D = ds.dims, tc = ds.trackCols;
  const data = await import('/js/data.js');
  const iso = data.isoDay;
  // kind of an entity: from any track that maps to it
  const kindOf = { artist: new Int8Array(D.artists.length).fill(-1), album: new Int8Array(D.albums.length).fill(-1), song: new Int8Array(D.songs.length).fill(-1) };
  for (let t = 0; t < tc.kind.length; t++) { kindOf.artist[tc.artist[t]] = tc.kind[t]; kindOf.album[tc.album[t]] = tc.kind[t]; kindOf.song[tc.song[t]] = tc.kind[t]; }
  const names = {
    akey: (k) => `${kindOf.artist[k]}|${D.artists[k]}`,
    alkey: (k) => `${kindOf.album[k]}|${D.albums[k]}|${D.artists[tc.albumArtist[k]]}`,
    skey: (k) => `${kindOf.song[k]}|${D.songs[k].toLowerCase()}|${D.artists[tc.songArtist[k]].toLowerCase()}`,
  };
  const R = { rows: v.n, dupes: ds.dupes, skipped: ds.skippedRows };
  const scopes = [['music', new Set([0])], ['all', new Set([0, 1, 2])]];
  for (const [name, kinds] of scopes) {
    S.f = data.emptyFilters(); S.f.kinds = kinds;
    const idx = data.mask(v, S.f), thr = S.thr;
    const s = data.summary(v, idx, thr), o = { rows: s.rows, ms: s.ms, plays: s.plays, skips: s.skips, artists: s.artists, albums: s.albums, songs: s.songs, days: s.days, first: iso(s.first), last: iso(s.last) };
    const by = (col, size, nameOf) => {
      const g = data.groupBy(v, idx, col, size, thr), sk = new Float64Array(size), f = new Int32Array(size).fill(2147483647), l = new Int32Array(size).fill(-2147483647);
      for (let j = 0; j < idx.length; j++) { const i = idx[j], k = col[i]; sk[k] += v.skip[i]; if (v.day[i] < f[k]) f[k] = v.day[i]; if (v.day[i] > l[k]) l[k] = v.day[i]; }
      const r = {}; for (let k = 0; k < size; k++) if (g.any[k]) { const n = nameOf(k); const x = r[n] || (r[n] = { ms: 0, plays: 0, rows: 0, skips: 0, first: '9999', last: '0000', _n: 0 }); x.ms += g.ms[k]; x.plays += g.plays[k]; x.rows += g.any[k]; x.skips += sk[k]; x._n++; const fi = iso(f[k]), la = iso(l[k]); if (fi < x.first) x.first = fi; if (la > x.last) x.last = la; }
      return r;
    };
    const dm = v.dims;
    o.by_akey = by(dm.artist.col, dm.artist.size, names.akey);
    o.by_alkey = by(dm.album.col, dm.album.size, names.alkey);
    o.by_skey = by(dm.song.col, dm.song.size, names.skey);
    o.by_year = by(dm.year.col, dm.year.size, String);
    o.by_ym = by(dm.ym.col, dm.ym.size, (k) => `${v.y0 + Math.floor(k / 12)}-${String(k % 12 + 1).padStart(2, '0')}`);
    o.by_month = by(dm.month.col, 13, String);
    o.by_dow = by(dm.dow.col, 7, String);
    o.by_hour = by(dm.hour.col, 24, String);
    const dayCol = Int32Array.from(v.day, d => d - v.minDay);
    o.by_date = by(dayCol, v.maxDay - v.minDay + 1, (k) => iso(k + v.minDay));
    const wk = Int32Array.from(v.week, w => w - Math.floor((v.minDay - 4) / 7));
    o.by_monday = by(wk, Math.floor((v.maxDay - 4) / 7) - Math.floor((v.minDay - 4) / 7) + 1, (k) => iso((k + Math.floor((v.minDay - 4) / 7)) * 7 + 4));
    o.by_conn_country = by(dm.country.col, dm.country.size, (k) => D.countries[k]);
    o.by_reason_start = by(dm.rstart.col, dm.rstart.size, (k) => D.reasons[k]);
    o.by_reason_end = by(dm.rend.col, dm.rend.size, (k) => D.reasons[k]);
    o.by_shuffle = by(dm.shuffle.col, 2, (k) => (k ? 'True' : 'False'));
    o.by_skip = by(dm.skipped.col, 2, String);
    const dh = {}; for (let j = 0; j < idx.length; j++) { const i = idx[j], k = `${v.dow[i]}|${v.hour[i]}`; const x = dh[k] || (dh[k] = { ms: 0, plays: 0 }); x.ms += v.ms[i]; if (v.ms[i] >= thr) x.plays++; }
    o.dowhour = dh;
    R[name] = o;
  }
  // insights on music, all time
  S.f = data.emptyFilters(); const idx = data.mask(v, S.f); S.idx = idx;
  const { _insights: m } = await import('/js/insights.js');
  const ss = m.sessionsOf(v, idx, S.thr); const lens = []; let pl = 0; for (let s = 0; s < ss.n; s++) { lens.push((ss.en[s] - ss.st[s]) * 1000); pl += ss.pl[s]; } lens.sort((a, b) => a - b);
  R.sessions = { n: ss.n, longest_ms: lens[lens.length - 1], median_ms: lens[Math.floor((lens.length - 1) / 2)], plays: pl };
  const st = m.streakOf(v, idx, v.minDay, v.maxDay); R.streak = st.len; R.active_days = st.active;
  const rep = m.repeatsOf(v, idx, S.thr); R.repeat = { n: rep.length, top: rep.slice(0, 20).map(r => [names.skey(r.k), r.best, r.tot]) };
  const sp = m.topSpikes(m.spikesOf(v, idx, 'ms', S.thr), v.minDay, v.maxDay, 'ms', 10); R.spikes = sp.map(x => [iso(x.d), x.excess]);
  const W = await import('/js/wrapped.js'); R.wrapped = {};
  for (let y = v.y0; y <= v.y1; y++) { const r = W.rankings(v, y, data.daysFrom(y, 11, 15), S.thr, 'plays'); R.wrapped[y] = r.wOrder.slice(0, 100).map(s => [names.skey(s), r.wPl[s]]); }
  return R;
});
writeFileSync(OUT, JSON.stringify(out));
console.log('rows', out.rows, 'dupes', out.dupes, 'music hours', out.music.ms / 3.6e6);
await browser.close(); server.close();
