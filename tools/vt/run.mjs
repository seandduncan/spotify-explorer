// Test suite for the explorer, modelled on krisha-mapper's tools/vt: it drives the real page in headless Chromium,
// offline, through real input, and prints one line per check plus a totals line. Exit 0 means nothing failed.
// It only ever uses the synthetic export from tools/make_fixture.mjs. Never point it at real listening data in CI.
//
//   node tools/vt/run.mjs [--suites errors,data,flows,layout,a11y,perf,colour,query] [--chrome /path/to/chrome]
//
// Results: out/vt/summary.json, contact sheet out/vt/index.html, screenshots out/vt/shots/.
import http from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import * as REF from './reference.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WEB = join(ROOT, 'web'), OUT = join(ROOT, 'out', 'vt'), SHOTS = join(OUT, 'shots');
mkdirSync(SHOTS, { recursive: true });
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const SUITES = opt('--suites', 'errors,data,math,invariants,flows,layout,a11y,perf,colour,query').split(',');
const CHROME = opt('--chrome', process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync));

// ---------- fixtures ----------
const FIX = join(OUT, 'fixture.zip'), BIG = join(OUT, 'big.zip');
if (!existsSync(FIX)) execFileSync('node', [join(ROOT, 'tools/make_fixture.mjs'), FIX], { stdio: 'inherit' });
if (SUITES.includes('perf') && !existsSync(BIG)) execFileSync('node', [join(ROOT, 'tools/make_fixture.mjs'), BIG, '--rows', '240000'], { stdio: 'inherit' });

// ---------- static server with the same headers as Cloudflare (web/_headers) ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const headers = {};
for (const line of readFileSync(join(WEB, '_headers'), 'utf8').split('\n')) { const m = /^\s+([\w-]+):\s*(.+)$/.exec(line); if (m) headers[m[1]] = m[2]; }
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = join(WEB, p);
  if (!f.startsWith(WEB) || !existsSync(f) || statSync(f).isDirectory() || p.includes('_headers')) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream', ...headers });
  res.end(readFileSync(f));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// ---------- results ----------
const checks = [];
const t0 = Date.now();
function check(id, ok, message = '', extra = {}) {
  const status = ok === true ? 'pass' : ok === 'warn' ? 'warn' : ok === 'skip' ? 'skip' : 'fail';
  checks.push({ id, status, message, ...extra });
  console.log(`${status.padEnd(4)}  ${id}${message ? '  ' + message : ''}`);
}

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
async function page({ w = 1440, h = 900, theme = 'dark', touch = false, storage = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, hasTouch: touch, isMobile: touch && w < 800, timezoneId: 'America/Los_Angeles' });
  // Block everything off the app's own origin (and count it).
  const outside = [];
  await ctx.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(BASE) || u.startsWith('data:') || u.startsWith('blob:')) route.continue(); else { outside.push(u); route.abort(); } });
  if (storage) await ctx.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, storage);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  p.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  p.outside = outside; p.errors = errors; p.ctx = ctx;
  return p;
}
async function load(p, file = FIX, remember = false) {
  await p.goto(`${BASE}/?test`);
  await p.waitForSelector('#welcome:not(.hide)', { timeout: 15000 });
  if (remember !== null) await p.setChecked('#remember', !!remember);
  await p.setInputFiles('#file', file);
  await p.waitForFunction(() => window.__LHE?.S.idx && !window.__LHE.S.pending && document.querySelectorAll('#ov-artist tbody tr').length > 0, null, { timeout: 120000 });
}
// Rendering is scheduled (rAF + timeout), so wait until the app says it is done rather than for a fixed time.
const settle = async (p) => { await p.waitForTimeout(40); await p.waitForFunction(() => !window.__LHE || !window.__LHE.S.pending, null, { timeout: 20000 }); };

// ---------- suite: errors ----------
async function errorsSuite() {
  const p = await page();
  await load(p);
  const go = (pg) => p.evaluate((pg) => window.__LHE.go(pg), pg);
  const steps = [
    ['overview-taste-share', () => p.click('#tasteMode button[data-v=share]')],
    ['spectro-drag', async () => { const b = await p.locator('#spectrogram canvas').boundingBox(); await p.mouse.move(b.x + b.width * 0.3, b.y + 50); await p.mouse.down(); await p.mouse.move(b.x + b.width * 0.6, b.y + 60, { steps: 5 }); await p.mouse.up(); }],
    ['spectro-hover', async () => { const b = await p.locator('#spectrogram canvas').boundingBox(); for (let x = 0.05; x < 1; x += 0.15) await p.mouse.move(b.x + b.width * x, b.y + 80); }],
    ['time-all', () => p.evaluate(() => window.__LHE.setRange(null, null))],
    ['taste-hover', async () => { await p.locator('#taste').scrollIntoViewIfNeeded(); const b = await p.locator('#taste').boundingBox(); for (let x = 0.1; x < 1; x += 0.2) await p.mouse.move(b.x + b.width * x, b.y + b.height * 0.6); }],
    ['artists-page', () => go('artists')],
    ['open-row', () => p.click('#etable tbody tr:nth-child(2) .gopen')],
    ['step-down', () => p.keyboard.press('ArrowDown')],
    ['panel-drill', () => p.click('#pBody tbody tr:first-child .gopen')],
    ['panel-escape', async () => { await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); }],
    ['sort-column', () => p.click('#etable th button[data-fk="t-artist:sort:plays"]')],
    ['table-filter', async () => { await p.fill('#etable .gfilter', 'a'); await p.waitForTimeout(300); }],
    ['metric-plays', () => p.click('#metric button[data-v=plays]')],
    ['facet-pick', () => p.click('#facetList .facet:nth-of-type(2) .fpick')],
    ['facet-exclude', async () => { const li = p.locator('#facetList .facet:nth-of-type(2) .fv').nth(1); await li.hover(); await li.locator('.fact').last().click(); }],
    ['timeline-drag', async () => { const b = await p.locator('#etl .tl-wrap').boundingBox(); await p.mouse.move(b.x + b.width * 0.2, b.y + 50); await p.mouse.down(); await p.mouse.move(b.x + b.width * 0.7, b.y + 50, { steps: 5 }); await p.mouse.up(); }],
    ['timeline-click', async () => { const b = await p.locator('#etl .tl-wrap').boundingBox(); await p.mouse.click(b.x + b.width * 0.5, b.y + 80); }],
    ['time-step', async () => { await p.click('#tprev').catch(() => {}); await p.keyboard.press(']'); }],
    ['time-popover-year', async () => { await p.click('#trange'); await p.click('#tpop .tyears button:nth-child(2)'); }],
    ['clear', async () => { if (await p.isVisible('#chips .link')) await p.click('#chips .link'); await p.evaluate(() => window.__LHE.setRange(null, null)); }],
    ['albums-page', () => go('albums')],
    ['songs-page', () => go('songs')],
    ['years-page', () => go('years')],
    ['year-row', () => p.click('#ytable tbody tr:first-child .gopen')],
    ['calendar-year', async () => { await p.keyboard.press('Escape'); const o = await p.$$eval('#calYear option', os => os.map(x => x.value)); await p.selectOption('#calYear', o[o.length - 1]); }],
    ['habits-page', () => go('habits')],
    ['week-click', async () => { const b = await p.locator('#week').boundingBox(); await p.mouse.click(b.x + b.width * 0.6, b.y + b.height * 0.5); }],
    ['pivot', async () => { await p.selectOption('#prow', 'hour'); await p.selectOption('#pcol', 'platform'); await p.check('#pshare'); }],
    ['insights-page', async () => { await p.click('#chips .link').catch(() => {}); await go('insights'); }],
    ['insights-movers-by', () => p.click('#inMovBy button[data-v=song]')],
    ['insights-mover-row', () => p.click('#inUp tbody tr:first-child .gopen')],
    ['insights-spike-chart', async () => { await p.keyboard.press('Escape'); const b = await p.locator('#inSpikes').boundingBox(); await p.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5); }],
    ['insights-plays-mode', async () => { await p.click('#metric button[data-v=plays]'); await settle(p); await p.click('#metric button[data-v=ms]'); }],
    ['insights-range', () => p.evaluate(() => window.__LHE.setRange(window.__LHE.days(2024, 1, 1), window.__LHE.days(2024, 12, 31)))],
    ['insights-tables', () => p.evaluate(() => { for (const s of document.querySelectorAll('details.tbl summary')) if (s.offsetParent) s.click(); })],
    ['insights-empty', async () => { await p.evaluate(() => window.__LHE.setRange(window.__LHE.days(2022, 6, 1), window.__LHE.days(2022, 6, 30))); await settle(p); await p.evaluate(() => window.__LHE.setRange(null, null)); }],
    ['plays-page', async () => { await p.click('#chips .link').catch(() => {}); await go('plays'); }],
    ['plays-sort', () => p.click('#ptable th button[data-fk="t-plays:sort:played"]')],
    ['plays-more', () => p.click('#ptable .gmore button')],
    ['detail-page', () => p.evaluate(() => window.__LHE.go('artist', 0))],
    ['tables', async () => { for (const pg of ['overview', 'years', 'habits', 'insights']) { await go(pg); await settle(p); await p.evaluate(() => { for (const s of document.querySelectorAll('details.tbl summary')) if (s.offsetParent) s.click(); }); } }],
    ['theme', async () => { await p.click('#settingsBtn'); await p.click('#themeSeg button[data-v=light]'); }],
    ['tz', async () => { if (!(await p.isVisible('#settings'))) await p.click('#settingsBtn'); await p.selectOption('#tz', 'Asia/Tokyo'); await p.keyboard.press('Escape'); }],
    ['kinds', async () => { await go('artists'); await settle(p); await p.evaluate(() => { window.__LHE.S.f.kinds = new Set([0, 1, 2]); window.__LHE.schedule(); }); }],
    ['wrapped-page', () => go('wrapped')],
    ['resize', async () => { await go('artists'); await settle(p); await p.setViewportSize({ width: 800, height: 900 }); await p.waitForTimeout(400); await p.setViewportSize({ width: 1440, height: 900 }); }],
  ];
  for (const [name, fn] of steps) {
    const before = p.errors.length;
    try { await fn(); await settle(p); check(`errors.step.${name}`, p.errors.length === before, p.errors.slice(before).join(' | ')); }
    catch (e) { check(`errors.step.${name}`, false, e.message.split('\n')[0]); }
  }
  check('errors.no-outside-requests', p.outside.length === 0, p.outside.slice(0, 3).join(', '));
  check('errors.no-script-injection', !(await p.evaluate(() => window.__xss)), 'names with HTML must render as text');
  const injected = await p.evaluate(() => document.querySelectorAll('#app img, #app script, #app iframe, #app svg image, .tip img, .tip script').length);
  check('errors.no-injected-elements', injected === 0, `${injected} injected elements`);
  check('errors.csp-meta', await p.evaluate(() => /connect-src 'none'/.test(document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || '')));
  await p.ctx.close();

  // damaged settings
  const d = await page({ storage: { theme: 'neon', thr: 'abc', tz: 'Mars/Olympus', metric: '{' } });
  await load(d);
  // a bad saved zone falls back to the browser's own zone
  check('errors.damaged-settings', d.errors.length === 0 && (await d.$eval('#tz', s => s.value)) === 'America/Los_Angeles', d.errors.join(' | ') || await d.$eval('#tz', s => s.value));
  await d.ctx.close();

  // bad files: each must end in a plain message, on the welcome screen, with no page error
  const bad = {
    'Streaming_History_Audio_bad.json': '{"not json',
    'Streaming_History_Audio_obj.json': '{"a":1}',
    'Streaming_History_Audio_empty.json': '[]',
    'Streaming_History_Audio_null.json': '[null, 1, "x", {"ts": 5}]',
    'notazip.zip': 'hello',
  };
  for (const [name, body] of Object.entries(bad)) {
    const f = join(OUT, 'bad', name); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, body);
    const b = await page();
    await b.goto(`${BASE}/?test`); await b.waitForSelector('#welcome:not(.hide)');
    await b.setInputFiles('#file', f);
    await b.waitForFunction(() => { const t = document.getElementById('progress').textContent; return t.length > 10 && !/…|\.\.\.|%/.test(t); }, null, { timeout: 10000 }).catch(() => {});
    const msg = (await b.textContent('#progress')).trim();
    check(`errors.bad-file.${name}`, b.errors.length === 0 && msg.length > 10 && !/undefined|TypeError|position \d/.test(msg) && !(await b.isVisible('#app')), msg);
    await b.ctx.close();
  }
}

// Storage blocked (a privacy setting): the app still starts and imports.
async function storageBlocked() {
  const p = await page();
  await p.ctx.addInitScript(() => { const deny = () => { throw new DOMException('denied', 'SecurityError'); }; Object.defineProperty(window, 'localStorage', { get: deny }); Object.defineProperty(window, 'sessionStorage', { get: deny }); });
  await load(p);
  check('errors.storage-blocked', (await p.$$('#ov-artist tbody tr')).length > 0 && !p.errors.some(e => e.includes('pageerror')), p.errors.join(' | ').slice(0, 200));
  await p.ctx.close();
}

// Narrow and mid widths: controls stay reachable with the panel or sheets open.
async function reachSuite() {
  const p = await page({ w: 1200, h: 800 });
  await load(p);
  await p.evaluate(() => window.__LHE.go('artists')); await settle(p);
  await p.evaluate(() => window.__LHE.setRange(window.__LHE.days(2024, 1, 1), window.__LHE.days(2024, 12, 31))); await settle(p);
  await p.click('#etable tbody tr:nth-child(1) .g1'); await settle(p);
  const hit = await p.evaluate(() => { const r = document.getElementById('tprev').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button')?.id; });
  check('reach.time-step-beside-panel', hit === 'tprev', String(hit));
  await p.keyboard.press('ArrowDown'); await settle(p);
  const t1 = await p.textContent('#pTitle');
  check('reach.arrows-step-overlay-panel', t1 !== (await p.textContent('#etable tbody tr:nth-child(1) .g1')), t1);
  await p.click('#pClose'); await settle(p);
  // the skip link focuses the page and keeps the route
  const h = await p.evaluate(() => location.hash);
  await p.focus('.skip'); await p.keyboard.press('Enter'); await settle(p);
  check('reach.skip-link-keeps-route', (await p.evaluate(() => location.hash)) === h && (await p.evaluate(() => document.activeElement.id)) === 'main', await p.evaluate(() => location.hash));
  await p.ctx.close();
  const q = await page({ w: 390, h: 844, touch: true });
  await load(q);
  await q.click('#trange'); await q.waitForTimeout(100);
  const box = await q.evaluate(() => { const r = document.getElementById('tpop').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; });
  check('reach.time-popover-on-screen', box[0] >= 0 && box[1] <= 390, box.join(','));
  await q.keyboard.press('Escape');
  await q.click('#filtersBtn'); await q.waitForTimeout(100);
  const sc = await q.evaluate(() => { const f = document.getElementById('facets'); f.scrollTop = 99999; return [f.scrollTop, f.scrollHeight, f.clientHeight]; });
  check('reach.filters-sheet-scrolls', sc[1] <= sc[2] || sc[0] > 0, sc.join(','));
  await q.ctx.close();
}

// ---------- suite: data (app engine vs an independent count in Node) ----------
function reference(rowsFile, tz = 'America/New_York', thr = 30000, keep = null) {
  const { audio, video } = JSON.parse(readFileSync(rowsFile, 'utf8'));
  const seen = new Set(), rows = [];
  for (const r of [...audio, ...video]) {
    if (!r || !r.master_metadata_track_name) continue;
    const k = `${r.ts}|${r.spotify_track_uri}|${r.ms_played}`; if (seen.has(k)) continue; seen.add(k); if (r.ms_played > 0) rows.push(r);
  }
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', weekday: 'short', hour: 'numeric' });
  const DOWS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  let ms = 0, plays = 0; const years = {}, dh = new Array(168).fill(0), art = new Map();
  const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  for (const r of rows) {
    if (keep && !keep(r, dayOf.format(new Date(Date.parse(r.ts) - Math.ceil(r.ms_played / 1000) * 1000)))) continue;
    ms += r.ms_played; if (r.ms_played >= thr) plays++;
    const start = Date.parse(r.ts) - Math.ceil(r.ms_played / 1000) * 1000;
    const p = Object.fromEntries(f.formatToParts(new Date(start)).map(x => [x.type, x.value]));
    years[p.year] = (years[p.year] || 0) + r.ms_played;
    if (r.ms_played >= thr) dh[DOWS.indexOf(p.weekday) * 24 + (+p.hour % 24)]++;
    art.set(r.master_metadata_album_artist_name, (art.get(r.master_metadata_album_artist_name) || 0) + r.ms_played);
  }
  return { rows: rows.length, ms, plays, years, dh, top: [...art].sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0]), artists: art.size };
}
// Independent counts for the Insights page: gap-based sessions, longest daily streak, the most plays of one song in
// any seven days, and the day furthest above its four-week usual. Music only, all time.
function insightsReference(rowsFile, tz = 'America/New_York', thr = 30000) {
  const { audio, video } = JSON.parse(readFileSync(rowsFile, 'utf8'));
  const seen = new Set(), rows = [];
  for (const r of [...audio, ...video]) {
    if (!r || !r.master_metadata_track_name) continue;
    const k = `${r.ts}|${r.spotify_track_uri}|${r.ms_played}`; if (seen.has(k)) continue; seen.add(k); if (r.ms_played > 0) rows.push(r);
  }
  const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const dnum = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
  const ev = rows.map(r => { const end = Date.parse(r.ts) / 1000, start = end - Math.ceil(r.ms_played / 1000); return { r, end, start, day: dnum(dayOf.format(new Date(start * 1000))) }; }).sort((a, b) => a.start - b.start || a.end - b.end);
  // sessions, in the order streams started
  let n = 0, lastEnd = -Infinity, sStart = 0, sEnd = 0, longest = 0;
  for (const e of ev) {
    if (!e.r.ms_played) continue;
    if (e.start - lastEnd > 1800) { if (n) longest = Math.max(longest, sEnd - sStart); n++; sStart = e.start; sEnd = e.end; }
    else sEnd = Math.max(sEnd, e.end);
    lastEnd = Math.max(lastEnd, e.end);
  }
  if (n) longest = Math.max(longest, sEnd - sStart);
  // streak
  const days = [...new Set(ev.map(e => e.day))].sort((a, b) => a - b);
  let streak = 0, run = 0; for (let i = 0; i < days.length; i++) { run = i && days[i] === days[i - 1] + 1 ? run + 1 : 1; streak = Math.max(streak, run); }
  // on repeat
  const per = new Map();
  for (const e of ev) { if (e.r.ms_played < thr) continue; const k = `${e.r.master_metadata_track_name.toLowerCase()}|${e.r.master_metadata_album_artist_name.toLowerCase()}`; if (!per.has(k)) per.set(k, []); per.get(k).push(e.day); }
  let best = 0, bestSongs = 0;
  for (const ds of per.values()) { ds.sort((a, b) => a - b); let l = 0, b = 0; for (let r = 0; r < ds.length; r++) { while (ds[r] - ds[l] >= 7) l++; b = Math.max(b, r - l + 1); } if (b >= 5) bestSongs++; best = Math.max(best, b); }
  // spikes (time): trailing 28-day average as usual, at least 14 days with listening in that window
  const d0 = days[0], L = days[days.length - 1] - d0 + 1, val = new Array(L).fill(0);
  for (const e of ev) val[e.day - d0] += e.r.ms_played;
  let top = null;
  for (let d = 0; d < L; d++) {
    const win = val.slice(Math.max(0, d - 28), d); if (win.filter(x => x > 0).length < 14) continue;
    const u = win.reduce((a, b) => a + b, 0) / win.length, ex = val[d] - u;
    if (ex >= 3.6e6 && (!top || ex > top.ex)) top = { d: d + d0, ex };
  }
  return { sessions: n, longest, streak, activeDays: days.length, best, bestSongs, spikeDay: top && new Date(top.d * 864e5).toISOString().slice(0, 10) };
}
async function dataSuite() {
  const p = await page({ storage: { tz: 'America/New_York' } });
  await load(p);
  const app = await p.evaluate(() => window.__LHE.stats());
  const ref = reference(FIX.replace(/\.zip$/, '.rows.json'));
  check('data.streams', app.rows === ref.rows, `app ${app.rows}, reference ${ref.rows}`);
  check('data.time', app.ms === ref.ms, `app ${app.ms}, reference ${ref.ms}`);
  check('data.plays-30s', app.plays === ref.plays, `app ${app.plays}, reference ${ref.plays}`);
  check('data.artists', app.artists === ref.artists, `app ${app.artists}, reference ${ref.artists}`);
  check('data.years', JSON.stringify(app.years) === JSON.stringify(ref.years), JSON.stringify({ app: app.years, ref: ref.years }).slice(0, 200));
  const dhDiff = app.dh.reduce((n, x, i) => n + (x !== ref.dh[i] ? 1 : 0), 0);
  check('data.weekday-hour', dhDiff === 0, `${dhDiff} of 168 cells differ`);
  check('data.top-artists', JSON.stringify(app.top) === JSON.stringify(ref.top), `app ${app.top.join(' / ')}`);
  const head = await p.textContent('#headline');
  check('data.headline', head.includes(`${Math.round(ref.ms / 3.6e6).toLocaleString('en-US')} hours of music`), head);
  // UTC changes the hour/day split but not the totals
  await p.evaluate(() => { const t = document.getElementById('tz'); t.value = 'UTC'; t.dispatchEvent(new Event('change')); }); await p.waitForTimeout(400); await settle(p);
  const utc = await p.evaluate(() => window.__LHE.stats());
  const refU = reference(FIX.replace(/\.zip$/, '.rows.json'), 'UTC');
  check('data.utc-weekday-hour', utc.dh.every((x, i) => x === refU.dh[i]) && utc.ms === ref.ms, '');
  // Plays mode, an artist filter and a date range that spans both DST changes in New York
  await p.evaluate(() => { const t = document.getElementById('tz'); t.value = 'America/New_York'; t.dispatchEvent(new Event('change')); }); await p.waitForTimeout(400); await settle(p);
  await p.click('#metric button[data-v=plays]'); await settle(p);
  const who = ref.top[1];
  await p.evaluate((who) => { const d = window.__LHE.S.v.dims.artist; for (let k = 0; k < d.size; k++) if (d.name(k) === who) { window.__LHE.toggle('artist', k); break; } }, who); await settle(p);
  await p.evaluate(() => { location.hash = location.hash + (location.hash.includes('?') ? '&' : '?') + 'from=2021-03-01&to=2021-11-30'; }); await settle(p);
  const fApp = await p.evaluate(() => window.__LHE.stats());
  const fRef = reference(FIX.replace(/\.zip$/, '.rows.json'), 'America/New_York', 30000, (r, day) => r.master_metadata_album_artist_name === who && day >= '2021-03-01' && day <= '2021-11-30');
  check('data.filtered-plays-dst', fRef.ms > 0 && fApp.ms === fRef.ms && fApp.plays === fRef.plays && fApp.dh.every((x, i) => x === fRef.dh[i]), `app ${fApp.ms} ms / ${fApp.plays} plays, reference ${fRef.ms} ms / ${fRef.plays} plays`);
  // The Years table adds up to the whole history
  await p.evaluate(() => { location.hash = ''; }); await settle(p);
  await p.evaluate(() => window.__LHE.go('years')); await settle(p);
  const ysum = await p.evaluate(() => [...document.querySelectorAll('#ytable tbody tr')].length);
  check('data.years-rows', ysum === Object.keys(ref.years).length, `${ysum} rows, ${Object.keys(ref.years).length} years`);
  // Insights: sessions, streak, on repeat and the biggest spike, against the independent count
  await p.evaluate(() => { location.hash = ''; }); await settle(p);
  await p.click('#metric button[data-v=ms]'); await settle(p);
  await p.evaluate(() => window.__LHE.go('insights')); await settle(p);
  const ir = insightsReference(FIX.replace(/\.zip$/, '.rows.json'));
  const ia = await p.evaluate(async () => {
    const { _insights: m } = await import('/js/insights.js'); const S = window.__LHE.S, v = S.v;
    const ss = m.sessionsOf(v, S.idx, S.thr); let longest = 0; for (let s = 0; s < ss.n; s++) longest = Math.max(longest, ss.en[s] - ss.st[s]);
    const st = m.streakOf(v, S.idx, v.minDay, v.maxDay), rep = m.repeatsOf(v, S.idx, S.thr);
    const sp = m.topSpikes(m.spikesOf(v, S.idx, 'ms', S.thr), v.minDay, v.maxDay, 'ms', 1)[0];
    const iso = (d) => new Date(d * 864e5).toISOString().slice(0, 10);
    return { sessions: ss.n, longest, streak: st.len, activeDays: st.active, best: rep[0]?.best || 0, bestSongs: rep.length, spikeDay: sp ? iso(sp.d) : null,
      tile: document.querySelector('#inTiles [data-id="sessions"] .qv-v')?.textContent, firstSpikeRow: document.querySelector('#inSpikeList tbody tr .g1')?.textContent };
  });
  check('data.insights-sessions', ia.sessions === ir.sessions && ia.longest === ir.longest && ia.tile === ir.sessions.toLocaleString('en-US'), `app ${ia.sessions} (tile ${ia.tile}), longest ${ia.longest}s; reference ${ir.sessions}, ${ir.longest}s`);
  check('data.insights-streak', ia.streak === ir.streak && ia.activeDays === ir.activeDays, `app ${ia.streak} days / ${ia.activeDays} active; reference ${ir.streak} / ${ir.activeDays}`);
  check('data.insights-repeat', ia.best === ir.best && ia.bestSongs === ir.bestSongs, `app ${ia.best} in 7 days, ${ia.bestSongs} songs; reference ${ir.best}, ${ir.bestSongs}`);
  check('data.insights-spike', ia.spikeDay === ir.spikeDay && !!ir.spikeDay, `app ${ia.spikeDay} (${ia.firstSpikeRow}); reference ${ir.spikeDay}`);
  await p.ctx.close();
}


// ---------- suite: math (every breakdown against tools/vt/reference.mjs, the formatters at their edges) ----------
// The app's own numbers for the current scope, keyed the way the reference keys them.
async function appBreakdowns(p, kinds) {
  return p.evaluate(async (kinds) => {
    const L = window.__LHE, S = L.S, v = S.v, D = S.ds.dims, tc = S.ds.trackCols, data = await import('/js/data.js'), iso = data.isoDay;
    const kc = { artist: new Int8Array(D.artists.length), album: new Int8Array(D.albums.length), song: new Int8Array(D.songs.length) };
    for (let t = 0; t < tc.kind.length; t++) { kc.artist[tc.artist[t]] = tc.kind[t]; kc.album[tc.album[t]] = tc.kind[t]; kc.song[tc.song[t]] = tc.kind[t]; }
    const f = data.emptyFilters(); f.kinds = new Set(kinds);
    const idx = data.mask(v, f), thr = S.thr, s = data.summary(v, idx, thr), dm = v.dims;
    const out = { rows: s.rows, ms: s.ms, plays: s.plays, skips: s.skips, artists: s.artists, albums: s.albums, songs: s.songs, days: s.days };
    const by = (col, size, name) => {
      const g = data.groupBy(v, idx, col, size, thr), sk = new Float64Array(size), lo = new Int32Array(size).fill(2147483647), hi = new Int32Array(size).fill(-2147483647), o = {};
      for (let j = 0; j < idx.length; j++) { const i = idx[j], k = col[i]; sk[k] += v.skip[i]; if (v.day[i] < lo[k]) lo[k] = v.day[i]; if (v.day[i] > hi[k]) hi[k] = v.day[i]; }
      for (let k = 0; k < size; k++) if (g.any[k]) { const n = name(k), e = o[n] || (o[n] = { ms: 0, plays: 0, rows: 0, skips: 0, first: '9999', last: '0000' }); e.ms += g.ms[k]; e.plays += g.plays[k]; e.rows += g.any[k]; e.skips += sk[k]; if (iso(lo[k]) < e.first) e.first = iso(lo[k]); if (iso(hi[k]) > e.last) e.last = iso(hi[k]); }
      return o;
    };
    out.by_akey = by(dm.artist.col, dm.artist.size, (k) => `${kc.artist[k]}|${D.artists[k]}`);
    out.by_alkey = by(dm.album.col, dm.album.size, (k) => `${kc.album[k]}|${D.albums[k]}|${D.artists[tc.albumArtist[k]]}`);
    out.by_skey = by(dm.song.col, dm.song.size, (k) => `${kc.song[k]}|${D.songs[k].toLowerCase()}|${D.artists[tc.songArtist[k]].toLowerCase()}`);
    out.by_year = by(dm.year.col, dm.year.size, String);
    out.by_ym = by(dm.ym.col, dm.ym.size, (k) => `${v.y0 + Math.floor(k / 12)}-${String(k % 12 + 1).padStart(2, '0')}`);
    out.by_month = by(dm.month.col, 13, String);
    out.by_dow = by(dm.dow.col, 7, String);
    out.by_hour = by(dm.hour.col, 24, String);
    out.by_date = by(Int32Array.from(v.day, d => d - v.minDay), v.maxDay - v.minDay + 1, (k) => iso(k + v.minDay));
    const w0 = Math.floor((v.minDay - 4) / 7);
    out.by_monday = by(Int32Array.from(v.week, w => w - w0), Math.floor((v.maxDay - 4) / 7) - w0 + 1, (k) => iso((k + w0) * 7 + 4));
    const { _insights: m } = await import('/js/insights.js');
    const ss = m.sessionsOf(v, idx, thr); let longest = 0, rows = 0, outside = 0, msSum = 0;
    for (let x = 0; x < ss.n; x++) {
      longest = Math.max(longest, ss.en[x] - ss.st[x]); rows += ss.rows[x]; msSum += ss.ms[x];
      // every stream of a session lies inside it, and the session's day is its first stream's day
      for (let o = ss.j0[x]; o <= ss.j1[x]; o++) { const i = idx[ss.ord[o]], st = v.end[i] - Math.ceil(v.ms[i] / 1000); if (st < ss.st[x] || v.end[i] > ss.en[x]) outside++; }
      if (v.day[idx[ss.ord[ss.j0[x]]]] !== ss.day[x]) outside++;
    }
    out.sessions = { n: ss.n, longest, whole: rows === idx.length && msSum === s.ms && outside === 0 };
    // the Edge Case Band's time per local day
    out.edgeDays = {}; for (let j = 0; j < idx.length; j++) { const i = idx[j]; if (D.artists[dm.artist.col[i]] === 'Edge Case Band') out.edgeDays[iso(v.day[i])] = (out.edgeDays[iso(v.day[i])] || 0) + v.ms[i]; }
    return out;
  }, kinds);
}
function compareBreakdowns(T, ref, app) {
  for (const k of ['rows', 'ms', 'plays', 'skips', 'artists', 'albums', 'songs', 'days']) check(`${T}.${k}`, ref[k] === app[k], `app ${app[k]}, reference ${ref[k]}`);
  for (const k of Object.keys(ref).filter(x => x.startsWith('by_'))) {
    const R = ref[k], A = app[k], bad = [];
    for (const n of new Set([...Object.keys(R), ...Object.keys(A)])) if (JSON.stringify(R[n]) !== JSON.stringify(A[n])) bad.push(`${n}: app ${JSON.stringify(A[n])}, reference ${JSON.stringify(R[n])}`);
    check(`${T}.${k.slice(3)}`, bad.length === 0, `${Object.keys(R).length} values${bad.length ? `, ${bad.length} differ; ${bad[0]}` : ''}`);
  }
}
// Hours as the tables print them when the column's largest value is 10 h or more.
const hoursText = (ms) => (Math.round(ms / 3.6e5) >= 1000 ? Math.round(ms / 3.6e6).toLocaleString('en-US') : (Math.round(ms / 3.6e5) / 10).toFixed(1));
async function mathSuite() {
  const rowsJson = JSON.parse(readFileSync(FIX.replace(/\.zip$/, '.rows.json'), 'utf8'));
  for (const [tz, thr] of [['America/New_York', 30000], ['Asia/Kolkata', 0]]) {
    const p = await page({ storage: { tz, thr: String(thr) } });
    await load(p);
    const { rows, dupes, zero } = REF.readRows(rowsJson);
    REF.localise(rows, tz);
    const T = `math.${tz.split('/')[1].toLowerCase()}-${thr / 1000}s`;
    const ds = await p.evaluate(() => ({ dupes: window.__LHE.S.ds.dupes, zero: window.__LHE.S.ds.zeroRows }));
    check(`${T}.dupes-and-zero`, ds.dupes === dupes && ds.zero === zero, `app ${JSON.stringify(ds)}, reference ${dupes} duplicates, ${zero} of 0 ms`);
    for (const [scope, kinds] of [['music', [0]], ['all', [0, 1, 2]]]) {
      const sub = rows.filter(x => kinds.includes(x.kind));
      const app = await appBreakdowns(p, kinds), ref = REF.breakdowns(sub, thr);
      compareBreakdowns(`${T}.${scope}`, ref, app);
      if (scope === 'music') {
        const rs = REF.sessions(sub), longest = Math.max(...rs.map(x => x.en - x.st));
        check(`${T}.sessions`, app.sessions.n === rs.length && app.sessions.longest === longest && app.sessions.whole, `app ${JSON.stringify(app.sessions)}, reference ${rs.length} / ${longest}s`);
      }
    }
    if (tz === 'America/New_York') {
      // the fixture's edge cases, named so a failure says which rule broke
      const app = await appBreakdowns(p, [0]);
      check('math.edge.zero-ms-artist-left-out', !app.by_akey['0|Never Heard Band'], 'an artist known only from 0 ms rows');
      check('math.edge.row-keeps-its-album', app.by_alkey['0|First Pressing|Edge Case Band']?.rows === 6 && app.by_alkey['0|First Pressing (Deluxe)|Edge Case Band']?.rows === 2, JSON.stringify([app.by_alkey['0|First Pressing|Edge Case Band'], app.by_alkey['0|First Pressing (Deluxe)|Edge Case Band']]));
      check('math.edge.skip-is-next-button', app.by_skey['0|edge song|edge case band']?.skips === 0, 'stop with skipped=true, and a 0 ms next press, are not skips');
      const nye = app.edgeDays?.['2024-12-31'], ny = app.edgeDays?.['2025-01-01'];
      const refNye = REF.breakdowns(rows.filter(x => x.kind === 0 && x.artist === 'Edge Case Band'), thr).by_date;
      check('math.edge.new-year-in-new-york', refNye['2024-12-31']?.ms === 100000 && refNye['2025-01-01']?.ms === 100000 && nye === 100000 && ny === 100000, JSON.stringify({ app: [nye, ny], reference: [refNye['2024-12-31'], refNye['2025-01-01']] }));
      // a page that is not the engine: the Artists table's top row shows the reference's numbers
      await p.evaluate(() => window.__LHE.go('artists')); await settle(p);
      const top = await p.evaluate(() => { const tr = document.querySelector('#etable tbody tr[data-k]'); return { name: tr.querySelector('.gname, td:nth-child(2)')?.textContent, cells: [...tr.querySelectorAll('td')].map(td => td.textContent.trim()) }; });
      const refTop = Object.entries(REF.breakdowns(rows.filter(x => x.kind === 0), thr).by_akey).sort((a, b) => b[1].ms - a[1].ms)[0];
      check('math.page.artists-top-row', top.cells.some(c => c.includes(refTop[0].slice(2))) && top.cells.includes(refTop[1].plays.toLocaleString('en-US')) && top.cells.includes(hoursText(refTop[1].ms)), `${JSON.stringify(top.cells)} vs ${refTop[0]} ${hoursText(refTop[1].ms)} h, ${refTop[1].plays} plays`);
      await formatterChecks(p);
      await wrappedChecks(p);
      await comparisonChecks(p);
    }
    check(`${T}.no-errors`, p.errors.length === 0, p.errors.slice(0, 2).join(' | '));
    await p.ctx.close();
  }
}
// Rounding at the edges of every unit: a value never shows as the top of one unit when it is the start of the next.
async function formatterChecks(p) {
  const r = await p.evaluate(async () => {
    const c = await import('/js/charts.js'), k = await import('/js/core.js'), S = window.__LHE.S, m0 = S.metric; S.metric = 'ms';
    const nb = (s) => s.replace(/ /g, ' ');
    const out = {
      dur: [500, 59400, 59600, 3569000, 3571000, 3.5978e8, 3.5998e8].map(x => nb(c.fmtDuration(x))),
      compact: [999.4, 999.6, 9940, 9999.6, 999400, 999600, 9.94e6, 9.96e6].map(c.compact),
      pct: [0, 0.0004, 0.0994, 0.0996, 0.5, 0.994, 0.996, 1, 1.5].map(k.pct),
      change: [-0.996, -0.5, 0.0004, 0.996, 9].map(k.fmtChange),
      amount: [20000, 40000, 3.57e6, 3.59e6, 3.597e7, 3.6e8].map(k.fmtAmount),
      short: [40000, 3.59e6, 3.597e7].map(k.shortVal),
      durH: [1.7e5, 3.598e8, 3.6e8].map(k.durUnit(4e8).fmt),
      durH2: [1.7e4, 3.58e6, 3.599e6].map(k.durUnit(5e6).fmt),
      durM: [20000, 40000, 3.5e6].map(k.durUnit(3.5e6).fmt),
    };
    S.metric = m0; return out;
  });
  const want = {
    dur: ['1 s', '59 s', '1 min', '59 min', '1.0 h', '99.9 h', '100 h'],
    compact: ['999', '1K', '9.9K', '10K', '999K', '1M', '9.9M', '10M'],
    pct: ['0%', '<0.1%', '9.9%', '10%', '50%', '99%', '>99%', '100%', '150%'],
    change: ['−>99%', '−50%', '±0%', '+100%', '×10'],
    amount: ['<1 min', '1 min', '1.0 h', '1.0 h', '10 h', '100 h'],
    short: ['1m', '1.0h', '10h'],
    durH: ['<0.1', '99.9', '100'],
    durH2: ['<0.01', '0.99', '1.0'],
    durM: ['<1', '1', '58'],
  };
  for (const k of Object.keys(want)) check(`math.format.${k}`, JSON.stringify(r[k]) === JSON.stringify(want[k]), `got ${JSON.stringify(r[k])}, want ${JSON.stringify(want[k])}`);
}
// The Wrapped comparison's statistics on hand-made rankings.
async function wrappedChecks(p) {
  const r = await p.evaluate(async () => {
    const W = await import('/js/wrapped.js');
    const R = (pl) => { const wOrder = Object.keys(pl).map(Number).sort((a, b) => pl[b] - pl[a] || a - b); return { wPl: pl, wRank: new Map(wOrder.map((s, i) => [s, i + 1])), yRank: new Map(wOrder.map((s, i) => [s, i + 1])), wOrder }; };
    const list = (songs) => songs.map((s, i) => ({ song: s, rank: i + 1 }));
    // A twice in the list: counted once; your top 4 are exactly the 4 listed songs
    const dup = W.compare(list([1, 2, 1, 3, 4]), R({ 1: 50, 2: 40, 3: 30, 4: 20, 5: 10 }));
    // the listed order reversed against your plays: rho -1; no plays at all: no rho
    const rev = W.compare(list([1, 2, 3, 4, 5]), R({ 1: 10, 2: 20, 3: 30, 4: 40, 5: 50 }));
    const none = W.compare(list([1, 2, 3, 4, 5, 6]), R({ 9: 5 }));
    // ties in your plays are averaged: songs 2 and 3 tie
    const tie = W.compare(list([1, 2, 3, 4, 5]), R({ 1: 50, 2: 30, 3: 30, 4: 20, 5: 10 }));
    // the median of an even count of gaps (0, 0, 1, 3) is the mean of the middle two, 0.5
    const gap = W.compare(list([1, 2, 3, 4]), R({ 1: 50, 2: 40, 4: 30, 3: 20, 6: 25, 7: 24 }));
    // a link whose id was streamed under two titles means the one it was streamed as most
    const ds = window.__LHE.S.ds, link = W.matchList(ds, W.parseList('https://open.spotify.com/track/fxedge1'))[0];
    const linked = link.song >= 0 ? ds.dims.songs[link.song] : null;
    return { linked, dup: [dup.found, dup.dupes, dup.inTop], rev: rev.rho, none: none.rho, tie: +tie.rho.toFixed(4), gap: gap.medianGap };
  });
  check('math.wrapped.duplicates-count-once', JSON.stringify(r.dup) === '[4,1,4]', JSON.stringify(r.dup));
  check('math.wrapped.spearman', Math.abs(r.rev + 1) < 1e-9 && r.none === null && r.tie === 0.9747, JSON.stringify(r));
  check('math.wrapped.median-gap', r.gap === 0.5, JSON.stringify(r.gap));
  check('math.wrapped.link-means-main-title', r.linked === 'Edge Song', JSON.stringify(r.linked));
}
// Period comparisons: the second year of a history compares with the part of the first that it covers.
async function comparisonChecks(p) {
  const r = await p.evaluate(async () => {
    const L = window.__LHE, v = L.S.v, core = await import('/js/core.js'), data = await import('/js/data.js');
    const y = data.civil(v.minDay).y + 1;
    L.setRange(data.daysFrom(y, 1, 1), data.daysFrom(y, 12, 31)); L.render();
    const pr = core.prevRange();
    return { y, pr: pr && [data.isoDay(pr[0]), data.isoDay(pr[1])], min: data.isoDay(v.minDay) };
  });
  check('math.compare.prev-period-clipped', !!r.pr && r.pr[0] === r.min && r.pr[1] === `${r.y - 1}-12-31`, JSON.stringify(r));
  await p.evaluate(() => window.__LHE.setRange(null, null)); await settle(p);
}


// ---------- suite: invariants (any export: slices add up to totals, under many random filter combinations) ----------
// node tools/vt/run.mjs --suites invariants [--export my_spotify_data.zip] runs these on a real export on your own
// machine (nothing leaves it; only pass/fail lines and counts are printed).
async function invariantsSuite() {
  const file = opt('--export', FIX), p = await page({ storage: { tz: 'America/New_York', thr: '30000' } });
  await load(p, file);
  const N = +opt('--states', 40);
  const res = await p.evaluate(async (N) => {
    const L = window.__LHE, S = L.S, v = S.v, data = await import('/js/data.js'), core = await import('/js/core.js'), det = await import('/js/detail.js');
    let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    const DIMS = ['artist', 'album', 'song', 'year', 'month', 'dow', 'hour', 'ym', 'platform', 'device', 'country', 'rstart', 'rend', 'shuffle', 'skipped'];
    const fails = {}; const fail = (k, msg) => { (fails[k] ||= []).push(msg); };
    let checks = 0;
    const someKey = (d) => { const col = v.dims[d].col; return col[Math.floor(rnd() * v.n)]; }; // weighted by streams, so filters keep rows
    for (let t = 0; t < N; t++) {
      const f = data.emptyFilters();
      f.kinds = new Set(rnd() < 0.7 ? [0] : rnd() < 0.5 ? [0, 1, 2] : [1]);
      if (rnd() < 0.6) { const a = v.minDay + Math.floor(rnd() * (v.maxDay - v.minDay)), b = Math.min(v.maxDay, a + Math.floor(rnd() * 800)); f.from = a; f.to = b; }
      for (let c = Math.floor(rnd() * 3); c > 0; c--) {
        const d = DIMS[Math.floor(rnd() * DIMS.length)], keys = new Set(); for (let m = 1 + Math.floor(rnd() * 3); m > 0; m--) keys.add(someKey(d));
        if (rnd() < 0.7) f.sets[d] = keys; else f.not[d] = keys;
      }
      const idx = data.mask(v, f), thr = S.thr, s = data.summary(v, idx, thr);
      // 1. mask keeps exactly the rows that pass every rule, checked row by row
      let brute = 0;
      for (let i = 0; i < v.n; i++) {
        if (!f.kinds.has(v.dims.kind.col[i])) continue;
        if (f.from != null && v.day[i] < f.from) continue; if (f.to != null && v.day[i] > f.to) continue;
        let ok = true; for (const [d, set] of Object.entries(f.sets)) if (set.size && !set.has(v.dims[d].col[i])) ok = false;
        for (const [d, set] of Object.entries(f.not)) if (set.size && set.has(v.dims[d].col[i])) ok = false;
        if (ok) brute++;
      }
      checks++; if (brute !== idx.length) fail('mask', `state ${t}: mask ${idx.length}, row by row ${brute}`);
      // 2. every dimension's slices add up to the totals
      for (const d of [...DIMS, 'kind']) {
        const g = data.groupBy(v, idx, v.dims[d].col, v.dims[d].size, thr); let ms = 0, pl = 0, n = 0;
        for (let k = 0; k < g.ms.length; k++) { ms += g.ms[k]; pl += g.plays[k]; n += g.any[k]; }
        checks++; if (ms !== s.ms || pl !== s.plays || n !== s.rows) fail('slices-sum', `state ${t} ${d}: ${ms}/${pl}/${n} vs ${s.ms}/${s.plays}/${s.rows}`);
      }
      // 3. time buckets (day, week, month, year) over the range add up to the totals
      S.f = f; S.idx = idx; S.span = core.span();
      for (const gname of ['day', 'week', 'month', 'year']) {
        if (gname === 'day' && S.span[1] - S.span[0] > 4000) continue;
        const bk = core.buckets(S.span[0], S.span[1], gname), sr = core.series(idx, bk); let ms = 0, pl = 0;
        for (let k = 0; k < sr.ms.length; k++) { ms += sr.ms[k]; pl += sr.pl[k]; }
        checks++; if (ms !== s.ms || pl !== s.plays) fail('buckets-sum', `state ${t} ${gname}: ${ms}/${pl} vs ${s.ms}/${s.plays}`);
        // buckets tile the range: each starts the day after the last ends
        for (let k = 1; k < bk.list.length; k++) if (bk.list[k].a !== bk.list[k - 1].b + 1) { fail('buckets-tile', `state ${t} ${gname} bucket ${k}`); break; }
      }
      // 4. an entity's own rows (what its panel and page show) equal its row in the table
      if (idx.length) for (const d of ['artist', 'album', 'song']) {
        const g = data.groupBy(v, idx, v.dims[d].col, v.dims[d].size, thr), k = v.dims[d].col[idx[Math.floor(rnd() * idx.length)]];
        const own = data.summary(v, det.rowsOf(d, k, idx), thr);
        checks++; if (own.ms !== g.ms[k] || own.plays !== g.plays[k] || own.rows !== g.any[k]) fail('panel-equals-row', `state ${t} ${d} ${k}`);
      }
      // 5. unique counts: artists/albums/songs equal the number of non-empty slices
      for (const [d, key] of [['artist', 'artists'], ['album', 'albums'], ['song', 'songs']]) {
        const g = data.groupBy(v, idx, v.dims[d].col, v.dims[d].size, thr); let n = 0; for (const x of g.any) if (x) n++;
        checks++; if (n !== s[key]) fail('unique-counts', `state ${t} ${d}: ${n} vs ${s[key]}`);
      }
      // 6. days with listening equals the days with any stream; plays days are a subset
      { const days = new Set(), pd = new Set(); for (const i of idx) { days.add(v.day[i]); if (v.ms[i] >= thr) pd.add(v.day[i]); } checks++; if (days.size !== s.days || pd.size !== s.playDays || s.playDays > s.days) fail('days', `state ${t}`); }
    }
    return { checks, fails };
  }, N);
  check('invariants.checked', res.checks > N * 20, `${res.checks} checks over ${N} random filter states`);
  for (const k of ['mask', 'slices-sum', 'buckets-sum', 'buckets-tile', 'panel-equals-row', 'unique-counts', 'days']) check(`invariants.${k}`, !res.fails[k], (res.fails[k] || []).slice(0, 2).join('; '));
  // Query page: series plus Everything else add up to the whole selection, for every additive measure and grouping
  const q = await p.evaluate(async () => {
    const L = window.__LHE, S = L.S, data = await import('/js/data.js'), qm = await import('/js/query.js'), out = [];
    S.f = data.emptyFilters(); L.setRange(null, null); L.go('query');
    for (const m of ['ms', 'plays', 'skips']) for (const g of ['artist', 'album', 'song', 'platform', 'hour', 'year', 'rend']) for (const t of ['month', 'year']) {
      S.q = { m, g, n: 5, k: null, o: 'show', t, v: 'bars' }; L.render();
      const last = qm.queryPage.last, idx = S.idx; let want = 0;
      for (const i of idx) want += m === 'ms' ? S.v.ms[i] : m === 'plays' ? (S.v.ms[i] >= S.thr ? 1 : 0) : S.v.skip[i];
      const got = last.series.reduce((a, x) => a + x.total, 0);
      if (Math.abs(got - want) > 1e-6 * Math.max(1, want)) out.push(`${m} by ${g} per ${t}: series add to ${got}, selection ${want}`);
    }
    // distinct measures: a value's distinct count in a bucket never exceeds the bucket's whole distinct count
    S.q = { m: 'artists', g: 'artist', n: 5, k: null, o: false, t: 'year', v: 'bars' }; L.render();
    for (const x of qm.queryPage.last.series) if (x.total > (S.v.y1 - S.v.y0 + 1)) out.push(`one artist counted ${x.total} times over the years`);
    return out;
  });
  check('invariants.query-adds-up', q.length === 0, q.slice(0, 2).join('; '));
  // URL round trip: a filtered state written to the link and read back gives the same selection and numbers
  const u = await p.evaluate(async () => {
    const L = window.__LHE, S = L.S, data = await import('/js/data.js');
    L.go('artists'); const v = S.v, a = v.dims.artist.col[Math.floor(v.n / 3)];
    S.f = data.emptyFilters(); S.f.sets.artist = new Set([a]); S.f.not.hour = new Set([3]); S.f.kinds = new Set([0, 1]);
    L.setRange(L.days(2024, 2, 1), L.days(2024, 11, 30)); L.render();
    const before = { h: location.hash, s: data.summary(v, S.idx, S.thr) };
    return before;
  });
  await p.evaluate(() => { const L = window.__LHE; L.S.f = { from: null, to: null, kinds: new Set([0]), sets: {}, not: {} }; L.setRange(null, null); L.render(); });
  await settle(p);
  await p.evaluate((h) => { location.hash = h; }, u.h); await settle(p); await p.waitForTimeout(200); await settle(p);
  const after = await p.evaluate(async () => { const data = await import('/js/data.js'), S = window.__LHE.S; return { h: location.hash, s: data.summary(S.v, S.idx, S.thr) }; });
  check('invariants.url-round-trip', JSON.stringify(after.s) === JSON.stringify(u.s) && u.s.rows >= 0, `${u.h} -> ${after.h}; rows ${u.s.rows} vs ${after.s.rows}`);
  check('invariants.no-errors', p.errors.length === 0, p.errors.slice(0, 2).join(' | '));
  await p.ctx.close();
}

// ---------- suite: flows ----------
async function flowsSuite() {
  const p = await page();
  await load(p, FIX, true);
  const go = async (pg, id) => { await p.evaluate(([pg, id]) => window.__LHE.go(pg, id), [pg, id]); await settle(p); };
  const hash = () => p.evaluate(() => location.hash);
  const fk = () => p.evaluate(() => document.activeElement?.dataset?.fk || document.activeElement?.id || document.activeElement?.tagName);
  // nav: pages are real links that keep the filters
  await p.click('#nav a[data-page=artists]'); await settle(p);
  check('flows.nav-to-page', (await hash()).startsWith('#/artists') && (await p.textContent('#ptitle')) === 'Artists' && await p.evaluate(() => document.activeElement?.id === 'ptitle'), await hash());
  // F on a row filters by it
  const name = await p.textContent('#etable tbody tr:first-child .g1');
  await p.focus('#etable tbody tr:first-child .gopen'); await p.keyboard.press('f'); await settle(p);
  check('flows.filter-chip', (await p.textContent('#chips')).includes(name), name);
  check('flows.focus-kept', (await fk()).startsWith('t-artist:row:'), await fk());
  // the filter follows to another page
  await p.click('#nav a[data-page=overview]'); await settle(p);
  check('flows.filter-kept-across-pages', (await p.textContent('#headline')).includes(name) && (await hash()).includes('artist='), await hash());
  const h = await hash();
  await p.reload(); await p.waitForFunction(() => window.__LHE?.S.idx && !window.__LHE.S.pending, null, { timeout: 30000 }); await settle(p);
  check('flows.saved-and-restored', (await hash()) === h && (await p.textContent('#chips')).includes(name), await hash());
  await p.click('#chips .link'); await settle(p);
  // keyboard on the hero: Tab to it, move, Enter zooms
  await p.focus('#spectrogram canvas'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('Enter'); await settle(p);
  check('flows.keyboard-zoom', (await hash()).includes('from='), await hash());
  check('flows.keyboard-announce', (await p.textContent('#announce')).length > 5);
  // time range: pick a year, then step with the keyboard
  await p.click('#trange'); await p.click('#tpop .tyears button:text-is("2024")'); await settle(p);
  check('flows.time-pick-year', (await p.textContent('#tlabel')) === '2024', await p.textContent('#tlabel'));
  await p.keyboard.press(']'); await settle(p);
  check('flows.time-step-next', (await p.textContent('#tlabel')) === '2025', await p.textContent('#tlabel'));
  await p.click('#tprev'); await p.click('#tprev'); await settle(p);
  check('flows.time-step-prev-button', (await p.textContent('#tlabel')) === '2023', await p.textContent('#tlabel'));
  await p.goBack(); await settle(p);
  check('flows.back-restores', (await p.textContent('#tlabel')) === '2024', await p.textContent('#tlabel'));
  // typed dates in the time popover
  await p.click('#trange'); await p.fill('#tpop input[type=date] >> nth=0', '2023-03-15'); await p.fill('#tpop input[type=date] >> nth=1', '2023-06-30'); await p.click('#tpop button[type=submit]'); await settle(p);
  check('flows.type-dates', (await hash()).includes('from=2023-03-15') && (await hash()).includes('to=2023-06-30'), await hash());
  await p.evaluate(() => window.__LHE.setRange(null, null)); await settle(p);
  // side panel: a row opens it, focus stays on the row, ↓ steps, Esc closes and returns focus
  await go('artists');
  const first = await p.textContent('#etable tbody tr:nth-child(1) .g1'), second = await p.textContent('#etable tbody tr:nth-child(2) .g1');
  await p.focus('#etable tbody tr:nth-child(1) .gopen'); await p.keyboard.press('Enter'); await settle(p);
  check('flows.panel-opens', (await p.isVisible('#panel')) && (await p.textContent('#pTitle')) === first && (await fk()).startsWith('t-artist:row:'), `${await p.textContent('#pTitle')} / ${await fk()}`);
  await p.keyboard.press('ArrowDown'); await settle(p);
  check('flows.panel-steps-with-rows', (await p.textContent('#pTitle')) === second && decodeURIComponent(await hash()).includes('sel=artist.'), await p.textContent('#pTitle'));
  // drill into an album inside the panel, then back out one level at a time
  await p.click('#pBody tbody tr:first-child .gopen'); await settle(p);
  const crumbs = await p.textContent('#pCrumbs');
  check('flows.panel-drill', crumbs.includes(second) && decodeURIComponent(await hash()).includes(',album.'), crumbs);
  await p.keyboard.press('Escape'); await settle(p);
  check('flows.panel-escape-back', (await p.textContent('#pTitle')) === second, await p.textContent('#pTitle'));
  await p.keyboard.press('Escape'); await settle(p);
  check('flows.panel-escape-close', !(await p.isVisible('#panel')) && (await fk()).startsWith('t-artist:row:'), await fk());
  // Shift+Enter opens the page
  await p.focus('#etable tbody tr:nth-child(1) .gopen'); await p.keyboard.press('Shift+Enter'); await settle(p);
  check('flows.open-page', (await hash()).startsWith('#/artist/') && (await p.textContent('#ptitle')) === first, await hash());
  await p.goBack(); await settle(p);
  check('flows.back-to-list', (await hash()).startsWith('#/artists'), await hash());
  // Back closes a panel opened from a row (it was its own history entry), and stays on the page
  await p.click('#etable tbody tr:nth-child(2) .g1'); await settle(p);
  await p.goBack(); await settle(p);
  check('flows.back-closes-panel', !(await p.isVisible('#panel')) && (await hash()).startsWith('#/artists') && (await fk()) !== 'BODY', `${await hash()} / ${await fk()}`);
  // charts follow their space: the timeline is redrawn at the host's width when the panel opens
  await p.click('#etable tbody tr:nth-child(1) .g1'); await settle(p); await p.waitForTimeout(250);
  const tlw = await p.evaluate(() => { const h = document.getElementById('etl'), s = h.querySelector('svg'); return [Math.round(h.clientWidth), Math.round(s?.getBoundingClientRect().width || 0)]; });
  check('flows.timeline-fits-panel', Math.abs(tlw[0] - tlw[1]) <= 2, tlw.join(' vs '));
  // the panel's down button steps like the key, and leaks no charts while stepping
  const c0 = await p.evaluate(() => window.__LHE.charts());
  for (let i = 0; i < 6; i++) { await p.click('#pNext'); await settle(p); }
  const c1 = await p.evaluate(() => window.__LHE.charts());
  check('flows.panel-next-button', (await p.textContent('#pTitle')) !== first, await p.textContent('#pTitle'));
  check('flows.no-chart-leak', c1 <= c0 + 1, `${c0} -> ${c1}`);
  for (let i = 0; i < 6; i++) { await p.click('#metric button[data-v=plays]'); await settle(p); await p.click('#metric button[data-v=ms]'); await settle(p); }
  const c2 = await p.evaluate(() => window.__LHE.charts());
  check('flows.no-chart-leak-rerender', c2 <= c0 + 1, `${c0} -> ${c2}`);
  await p.click('#pClose'); await settle(p);
  // stepping skips a period with no listening, and an empty period names the gap with ways out
  const gap = await p.evaluate(() => {
    const L = window.__LHE, v = L.S.v, mo = (y, m) => [L.days(y, m, 1), L.days(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1];
    for (let y = v.y0; y <= v.y1; y++) for (let m = 1; m <= 12; m++) {
      const r = mo(y, m); if (r[0] <= v.minDay || r[1] >= v.maxDay || L.hasPlays(...r)) continue;
      let a = [y, m]; do { a = a[1] === 1 ? [a[0] - 1, 12] : [a[0], a[1] - 1]; } while (!L.hasPlays(...mo(...a)));
      let b = [y, m]; do { b = b[1] === 12 ? [b[0] + 1, 1] : [b[0], b[1] + 1]; } while (!L.hasPlays(...mo(...b)));
      return { empty: mo(y, m), before: mo(...a), after: mo(...b) };
    }
    return null;
  });
  if (!gap) check('flows.step-skips-empty', 'skip', 'the fixture has no empty month');
  else {
    await p.evaluate((r) => window.__LHE.setRange(r[0], r[1]), gap.after); await settle(p);
    const want = await p.evaluate((r) => { const L = window.__LHE; L.setRange(r[0], r[1]); return null; }, gap.before).then(() => settle(p)).then(() => p.textContent('#tlabel'));
    await p.evaluate((r) => window.__LHE.setRange(r[0], r[1]), gap.after); await settle(p);
    await p.click('#tprev'); await settle(p);
    check('flows.step-skips-empty', (await p.textContent('#tlabel')) === want, `${await p.textContent('#tlabel')} (want ${want})`);
    await p.evaluate((r) => window.__LHE.setRange(r[0], r[1]), gap.empty); await settle(p);
    const es = await p.evaluate(() => [...document.querySelectorAll('#etable .empty-state button')].map(b => b.textContent));
    const h2 = (await p.textContent('#etable .empty-state h2').catch(() => '')) || '';
    check('flows.empty-period-state', h2.startsWith('No listening in') && es.filter(t => t.startsWith('Go to')).length === 2 && es.includes('Show all time') && !(await p.$('#etl svg')), `${h2} | ${es.join(' | ')}`);
  }
  if (gap) { await p.click('#etable .empty-state button:text-is("Show all time")').catch(() => {}); await settle(p); check('flows.empty-period-way-out', (await p.textContent('#tlabel')) === 'All time'); }
  await p.evaluate(() => window.__LHE.setRange(null, null)); await settle(p);
  // generic tab title on entity pages: names never go into browser history
  await go('artist', 0);
  check('flows.title-has-no-name', !(await p.title()).includes(await p.textContent('#ptitle')), await p.title());
  await go('artists');
  // facets: counts ignore their own selection; picking keeps focus
  const before = await p.$$eval('#facetList .facet:nth-of-type(2) .fcount', xs => xs.map(x => x.textContent).join());
  await p.focus('#facetList .facet:nth-of-type(2) .fpick'); await p.keyboard.press('Enter'); await settle(p);
  const after = await p.$$eval('#facetList .facet:nth-of-type(2) .fcount', xs => xs.map(x => x.textContent).join());
  check('flows.facet-counts-ignore-own', before === after && (await p.$$('#chips .chip')).length === 1, `${before} / ${after}`);
  check('flows.facet-focus-kept', (await fk()).startsWith('facet:'), await fk());
  await p.click('#chips .link'); await settle(p);
  // table filter and / shortcut
  await p.focus('#etable tbody tr:first-child .gopen'); await p.keyboard.press('/');
  check('flows.slash-focuses-filter', await p.evaluate(() => document.activeElement?.classList.contains('gfilter')));
  await p.keyboard.type('sigur'); await p.waitForTimeout(400); await settle(p);
  check('flows.table-filter', (await p.$$('#etable tbody tr')).length >= 1 && (await p.textContent('#etable .gcount')).includes('match'), await p.textContent('#etable .gcount'));
  // search by keyboard finds a CJK name and opens it
  await p.keyboard.press('Control+k'); await p.keyboard.type('坂本'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await settle(p);
  check('flows.search-keyboard', (await p.textContent('#pTitle')) === '坂本龍一', await p.textContent('#pTitle'));
  await p.keyboard.press('Escape'); await settle(p);
  // podcasts found by search switch their type on
  await p.fill('#q', 'night radio'); await p.keyboard.press('Enter'); await settle(p);
  check('flows.search-podcast', (await p.evaluate(() => window.__LHE.S.f.kinds.has(1))), await p.textContent('#chips'));
  await p.keyboard.press('Escape'); await p.click('#chips .link').catch(() => {}); await settle(p);
  await p.fill('#q', 'the'); await p.keyboard.press('ArrowDown');
  const combo = await p.evaluate(() => ({ exp: document.getElementById('q').getAttribute('aria-expanded'), ad: document.getElementById('q').getAttribute('aria-activedescendant'), focus: document.activeElement.id }));
  check('flows.search-combobox', combo.exp === 'true' && !!combo.ad && combo.focus === 'q', JSON.stringify(combo));
  await p.keyboard.press('Escape');
  check('flows.search-escape-closes', await p.evaluate(() => document.getElementById('q').getAttribute('aria-expanded') === 'false' && document.getElementById('q').value === 'the'));
  await p.fill('#q', '');
  // heat table keyboard: one tab stop
  await go('years');
  const stops = await p.$$eval('#yearmonth td[tabindex="0"]', x => x.length);
  check('flows.heat-one-tab-stop', stops === 1, `${stops}`);
  // every table view has rows
  const emptyViews = [];
  for (const pg of ['overview', 'years', 'habits', 'insights']) {
    await go(pg);
    for (const d of await p.$$('details.tbl')) await d.$eval('summary', s => s.click());
    await settle(p);
    emptyViews.push(...await p.$$eval('details.tbl', ds => ds.filter(d => !d.closest('.hide') && !d.querySelector('tbody tr')).map(d => d.dataset.for)));
  }
  check('flows.table-views', emptyViews.length === 0, emptyViews.join(', '));
  // Insights: rows act like the rest of the app (open the panel, step with arrows, set the time range)
  {
    await go('insights'); await settle(p);
    const day = await p.textContent('#inSpikeList tbody tr:first-child .g1');
    await p.click('#inSpikeList tbody tr:first-child .gopen'); await settle(p);
    check('flows.insights-spike-day', (await p.textContent('#tlabel')) === day, `${await p.textContent('#tlabel')} (want ${day})`);
    await p.evaluate(() => window.__LHE.setRange(null, null)); await settle(p);
    await p.click('#inRepeat tbody tr:first-child [data-fk^="in-repeat:week:"]'); await settle(p);
    const [fa, fb] = await p.evaluate(() => [window.__LHE.S.f.from, window.__LHE.S.f.to]);
    check('flows.insights-repeat-week', fb - fa === 6, `${fa} to ${fb}`);
    await p.evaluate(() => window.__LHE.setRange(window.__LHE.days(2024, 1, 1), window.__LHE.days(2024, 12, 31))); await settle(p);
    const t1 = await p.textContent('#inUp tbody tr:nth-child(1) .g1'), t2 = await p.textContent('#inUp tbody tr:nth-child(2) .g1');
    await p.focus('#inUp tbody tr:first-child .gopen'); await p.keyboard.press('Enter'); await settle(p);
    const o1 = await p.textContent('#pTitle');
    await p.focus('#inUp tbody tr:first-child .gopen').catch(() => {}); await p.keyboard.press('ArrowDown'); await settle(p);
    check('flows.insights-mover-panel', o1 === t1 && (await p.textContent('#pTitle')) === t2, `${o1} then ${await p.textContent('#pTitle')} (want ${t1}, ${t2})`);
    await p.keyboard.press('Escape'); await settle(p);
    const hint = await p.textContent('#inTilesHint');
    check('flows.insights-compare', /^2024 against 2023/.test(hint) && (await p.$$('#inTiles .pill')).length >= 6, hint.slice(0, 80));
    await p.evaluate(() => window.__LHE.setRange(null, null)); await settle(p);
  }
  // a link from another export does not apply its name filters
  await p.evaluate(() => { location.hash = '#/?artist=1&d=zzzzz'; }); await settle(p);
  check('flows.other-export-link-ignored', !(await p.evaluate(() => window.__LHE.S.f.sets.artist?.size)), await hash());
  // old single-page links still open Overview
  await p.evaluate(() => { location.hash = '#from=2023-01-01&to=2023-12-31'; }); await settle(p);
  check('flows.old-link', (await p.textContent('#tlabel')) === '2023' && (await p.textContent('#ptitle')) === 'Overview', await p.textContent('#tlabel'));
  await p.evaluate(() => { location.hash = ''; }); await settle(p);
  // chart hosts have short accessible names
  const long = await p.$$eval('[role=img][aria-label]', es => es.filter(e => e.getAttribute('aria-label').length >= 300).map(e => e.id));
  check('flows.chart-labels-short', long.length === 0, long.join(', '));
  // ECharts tooltips use the page's tooltip classes
  { await p.locator('#taste').scrollIntoViewIfNeeded(); const b = await p.locator('#taste').boundingBox(); let found = false;
    for (let x = 0.2; x < 0.95 && !found; x += 0.15) { await p.mouse.move(b.x + b.width * x, b.y + b.height * 0.7); await p.waitForTimeout(120); found = await p.evaluate(() => !!document.querySelector('.tt-h')); }
    check('flows.tooltip-classes', found); }
  // Wrapped comparison: paste the true top 20 (by Wrapped's rules, worked out here) as links, plus one line that matches nothing
  {
    const { audio } = JSON.parse(readFileSync(FIX.replace(/\.zip$/, '.rows.json'), 'utf8'));
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
    const seen = new Set(), pl = new Map(), uri = new Map();
    for (const r of audio) {
      if (!r?.master_metadata_track_name) continue;
      const k0 = `${r.ts}|${r.spotify_track_uri}|${r.ms_played}`; if (seen.has(k0)) continue; seen.add(k0);
      const d = day.format(new Date(Date.parse(r.ts) - Math.ceil(r.ms_played / 1000) * 1000));
      if (d < '2024-01-01' || d > '2024-11-15' || r.ms_played < 30000 || r.incognito_mode) continue;
      const k = `${r.master_metadata_track_name.toLowerCase()}|${r.master_metadata_album_artist_name.toLowerCase()}`;
      pl.set(k, (pl.get(k) || 0) + 1); if (!uri.has(k)) uri.set(k, r.spotify_track_uri.slice(14));
    }
    const top = [...pl].sort((x, y) => y[1] - x[1]).slice(0, 20).map(([k]) => uri.get(k));
    await p.evaluate(() => window.__LHE.go('wrapped')); await settle(p);
    await p.selectOption('#wYear', '2024');
    await p.fill('#wPaste', [...top.map(id => `https://open.spotify.com/track/${id}?si=abc`), 'A song that is not there - Nobody'].join('\n'));
    await p.click('#wGo'); await settle(p);
    const sum = await p.textContent('#wSummary');
    check('flows.wrapped-compare', /listed 21 songs; 20 are in your export/.test(sum) && /(19|20) of them make your own top 20/.test(sum) && /1 line was not found/.test(sum), sum);
    check('flows.wrapped-local-only', p.outside.length === 0);
  }
  // forget clears storage and returns to the welcome screen
  await p.click('#forget'); await p.click('#forget'); await p.waitForSelector('#welcome:not(.hide)', { timeout: 15000 });
  await p.reload(); await p.waitForTimeout(800);
  check('flows.forget', await p.isVisible('#welcome'));
  // without Remember nothing is kept
  const q = await page(); await load(q, FIX, false);
  const stored = await q.evaluate(() => new Promise((res) => { const r = indexedDB.open('spotify-explorer'); r.onsuccess = () => { const db = r.result; const names = [...db.objectStoreNames]; if (!names.length) { db.close(); res(0); return; } const t = db.transaction(names, 'readonly'); let n = 0, left = names.length; for (const nm of names) { const c = t.objectStore(nm).count(); c.onsuccess = () => { n += c.result; if (!--left) { db.close(); res(n); } }; } }; r.onerror = () => res(-1); }));
  await q.reload(); await q.waitForTimeout(800);
  check('flows.not-saved-when-unticked', await q.isVisible('#welcome') && stored === 0, `${stored} records in IndexedDB`);
  // by default the export is kept, so a refresh doesn't clear it
  const k = await page(); await load(k, FIX, null);
  await k.reload(); await k.waitForFunction(() => window.__LHE?.S.idx && !window.__LHE.S.pending, null, { timeout: 30000 }).catch(() => {});
  check('flows.refresh-keeps-data', !(await k.isVisible('#welcome')) && (await k.$$('#ov-artist tbody tr')).length > 0 && (await k.textContent('#setSaved')).startsWith('Kept'));
  await k.ctx.close();
  // a tap on the hero reads a value and does not change the filters; a tap on the week reads, a second filters
  const t = await page({ w: 390, h: 844, touch: true }); await load(t);
  const h0 = await t.evaluate(() => location.hash);
  { const b = await t.locator('#spectrogram canvas').boundingBox(); await t.touchscreen.tap(b.x + b.width * 0.5, b.y + 60); await settle(t); }
  const heroHash = await t.evaluate(() => location.hash);
  check('flows.tap-hero-no-filter', heroHash === h0, heroHash);
  await t.evaluate(() => window.__LHE.go('habits')); await settle(t);
  const h1 = await t.evaluate(() => location.hash);
  { await t.locator('#week').scrollIntoViewIfNeeded(); const b = await t.locator('#week').boundingBox(); await t.touchscreen.tap(b.x + b.width * 0.6, b.y + b.height * 0.5); await settle(t);
    const once = await t.evaluate(() => location.hash); await t.touchscreen.tap(b.x + b.width * 0.6, b.y + b.height * 0.5); await settle(t);
    check('flows.tap-reads-then-filters', once === h1 && (await t.evaluate(() => location.hash)).includes('hour='), `${once} then ${await t.evaluate(() => location.hash)}`); }
  await t.ctx.close();
  await q.ctx.close();
  await p.ctx.close();
}

// ---------- suite: layout (every viewport, both themes) ----------
const MEASURE = ({ touch, w }) => {
      const out = { overflow: document.scrollingElement.scrollWidth - (w || innerWidth), small: [], tiny: [], outside: [], overlap: [] };
      const vis = (e) => { const s = getComputedStyle(e); const b = e.getBoundingClientRect(); return s.visibility !== 'hidden' && s.display !== 'none' && b.width > 0 && b.height > 0 && !e.closest('.hide,details:not([open]) .tbl-body,.qres'); };
      const name = (e) => (e.id ? '#' + e.id : e.tagName.toLowerCase()) + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '') + ' "' + (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 24) + '"';
      const min = touch ? 44 : 24;
      for (const e of document.querySelectorAll('button, select, input:not([type=file]), summary, a[href]')) {
        if (!vis(e) || e.closest('.heat')) continue;
        const b = e.getBoundingClientRect();
        if (b.height < min - 0.5 && !(e.type === 'checkbox')) out.small.push(`${name(e)} ${Math.round(b.width)}x${Math.round(b.height)}`);
        if (b.right > innerWidth + 1 && !e.closest('.scrollx,.seg.scroll')) out.outside.push(name(e));
      }
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n; (n = walker.nextNode());) {
        if (!n.textContent.trim()) continue; const e = n.parentElement; if (!e || !vis(e) || e.closest('.sr,.skip,option')) continue;
        const fs = parseFloat(getComputedStyle(e).fontSize); if (fs < 12) out.tiny.push(`${name(e)} ${fs}px`);
      }
      const hdr = [...document.querySelectorAll('.top .titles, .top .tools > *')].filter(vis).map(e => [e, e.getBoundingClientRect()]);
      for (let i = 0; i < hdr.length; i++) for (let j = i + 1; j < hdr.length; j++) { const a = hdr[i][1], b = hdr[j][1]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.overlap.push(`${name(hdr[i][0])} / ${name(hdr[j][0])}`); }
      return out;
    };
const VIEWPORTS = { phone: [390, 844, true], small: [320, 640, true], tablet: [768, 1024, true], laptop: [1280, 800, false], desktop: [1440, 900, false], wide: [1920, 1080, false] };
async function layoutSuite() {
  { // phone in landscape: sticky bars must leave most of the screen for content
    const p = await page({ w: 844, h: 390, touch: true }); await load(p);
    await p.evaluate(() => scrollTo(0, 1200)); await p.waitForTimeout(100);
    const cover = await p.evaluate(() => [...document.querySelectorAll('.top,.side')].filter(e => getComputedStyle(e).position === 'sticky').reduce((t, e) => t + e.getBoundingClientRect().height, 0) / innerHeight);
    check('layout.landscape-sticky', cover <= 0.35, `${Math.round(cover * 100)}% of the height`);
    await p.ctx.close();
  }
  { // a very long name in a filter chip still fits a 320px screen
    const p = await page({ w: 320, h: 640, touch: true }); await load(p);
    await p.evaluate(() => { const d = window.__LHE.S.v.dims.song; let best = 0, k = 0; for (let i = 0; i < d.size; i++) { const n = d.name(i).length; if (n > best) { best = n; k = i; } } window.__LHE.toggle('song', k); }); await settle(p);
    const over = await p.evaluate(() => Math.max(...[...document.querySelectorAll('#chips .chip')].map(c => c.getBoundingClientRect().right)) - innerWidth);
    check('layout.long-chip-320', over <= 0 && (await p.evaluate(() => document.scrollingElement.scrollWidth - innerWidth)) <= 0, `${Math.round(over)}px over`);
    await p.ctx.close();
  }
  for (const theme of ['dark', 'light']) for (const [vp, [w, h, touch]] of Object.entries(VIEWPORTS)) {
    const p = await page({ w, h, theme, touch });
    await p.goto(`${BASE}/?test`); await p.waitForSelector('#welcome:not(.hide)');
    if (theme === 'dark') await p.screenshot({ path: join(SHOTS, `welcome-${vp}-${theme}.png`), fullPage: true });
    await load(p);
    await p.screenshot({ path: join(SHOTS, `dash-${vp}-${theme}.png`), fullPage: true });
    for (const pg of ['overview', 'artists', 'years', 'habits', 'insights']) {
      if (pg !== 'overview') { await p.evaluate((pg) => window.__LHE.go(pg), pg); await settle(p); }
      if (pg === 'artists') { await p.evaluate(() => window.__LHE.open('artist', 0)); await settle(p); }
      if (pg !== 'overview') await p.screenshot({ path: join(SHOTS, `${pg}-${vp}-${theme}.png`), fullPage: false });
      const r = await p.evaluate(MEASURE, { touch, w });
      const id = `${pg}.${vp}.${theme}`;
      check(`layout.no-sideways-scroll.${id}`, r.overflow <= 0, `${r.overflow}px too wide`);
      check(`layout.targets.${id}`, r.small.length === 0 ? true : r.small.every(s => /x(4[0-3])$/.test(s)) ? 'warn' : false, r.small.slice(0, 4).join('; ') + (r.small.length > 4 ? ` (+${r.small.length - 4})` : ''));
      check(`layout.text-12px.${id}`, r.tiny.length === 0, r.tiny.slice(0, 3).join('; '));
      check(`layout.inside.${id}`, r.outside.length === 0, r.outside.slice(0, 3).join('; '));
      check(`layout.header-overlap.${id}`, r.overlap.length === 0, r.overlap.slice(0, 2).join('; '));
      check(`layout.errors.${id}`, p.errors.length === 0, p.errors.slice(0, 2).join(' | '));
    }
    await p.ctx.close();
  }
}

// ---------- suite: a11y (axe-core) ----------
async function a11ySuite() {
  const axe = readFileSync(join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
  for (const theme of ['dark', 'light']) for (const vp of ['phone', 'desktop']) {
    const [w, h, touch] = VIEWPORTS[vp];
    const p = await page({ w, h, theme, touch });
    await load(p);
    for (const d of await p.$$('details.tbl')) await d.$eval('summary', s => s.click());
    await p.evaluate(() => window.__LHE.open('artist', 0)); await settle(p);
    await p.addScriptTag({ content: axe }).catch(async () => { await p.evaluate(axe); });
    const res = await p.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] })).violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes.slice(0, 2).map(x => x.target.join(' ')) })));
    const serious = res.filter(v => v.impact === 'serious' || v.impact === 'critical');
    check(`a11y.axe.${vp}.${theme}`, serious.length === 0 ? (res.length ? 'warn' : true) : false, res.map(v => `${v.id}(${v.impact},${v.n}) ${v.sample.join(', ')}`).join('; ').slice(0, 500));
    // the Insights page, with its tables open and a panel from the movers
    await p.evaluate(() => window.__LHE.go('insights')); await settle(p);
    for (const d of await p.$$('details.tbl')) await d.$eval('summary', s => s.click());
    await p.click('#inUp tbody tr:first-child .gopen'); await settle(p);
    const ri = await p.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] })).violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes.slice(0, 2).map(x => x.target.join(' ')) })));
    const si = ri.filter(v => v.impact === 'serious' || v.impact === 'critical');
    check(`a11y.axe-insights.${vp}.${theme}`, si.length === 0 ? (ri.length ? 'warn' : true) : false, ri.map(v => `${v.id}(${v.impact},${v.n}) ${v.sample.join(', ')}`).join('; ').slice(0, 500));
    await p.ctx.close();
  }
}

// ---------- suite: colour (colour follows the artist; timeline scale and splits; grouping; small multiples) ----------
async function colourSuite() {
  for (const theme of ['dark', 'light']) {
    const p = await page({ theme });
    await load(p);
    const T = `colour.${theme}`;
    const go = async (pg) => { await p.evaluate((pg) => window.__LHE.go(pg), pg); await settle(p); };
    if (theme === 'dark') {
      // all time: the eight most-listened artists, one slot each
      const home = await p.evaluate(() => [...window.__LHE.S.colorOf]);
      check('colour.home-eight', home.length === 8 && new Set(home.map(x => x[1])).size === 8 && home.every(x => x[1] >= 1 && x[1] <= 8), JSON.stringify(home));
      // a scope without the top three: the other five keep their colours, three newcomers take the free slots
      const scoped = await p.evaluate(async (home) => {
        const L = window.__LHE, top3 = home.filter(x => x[1] <= 3).map(x => x[0]);
        L.S.f.not.artist = new Set(top3); L.render();
        const a = [...L.S.colorOf];
        L.S.f.not.artist = new Set(); L.render();
        const back = [...L.S.colorOf];
        L.S.f.not.artist = new Set(top3); L.render();
        const again = [...L.S.colorOf];
        L.S.f.not.artist = new Set(); L.render();
        return { a, back, again, top3 };
      }, home);
      const hm = new Map(home), am = new Map(scoped.a);
      const kept = [...hm].filter(([k]) => !scoped.top3.includes(k)).every(([k, s]) => am.get(k) === s);
      const fresh = scoped.a.filter(([k]) => !hm.has(k));
      check('colour.scope-keeps-colours', kept && scoped.a.length === 8 && new Set(scoped.a.map(x => x[1])).size === 8, JSON.stringify(scoped.a));
      check('colour.scope-newcomers-take-free-slots', fresh.length === 3 && fresh.every(([, s]) => s <= 3), JSON.stringify(fresh));
      check('colour.scope-back-to-all-time', JSON.stringify(scoped.back.sort()) === JSON.stringify([...home].sort()));
      check('colour.scope-sticky', JSON.stringify(scoped.again.sort()) === JSON.stringify([...scoped.a].sort()));
    }
    // albums and songs carry their artist's colour (grey outside the eight), in tables, panel lists and Overview
    const rowsOk = (sel, dk) => p.evaluate(([sel, dk]) => {
      const L = window.__LHE, tc = L.S.ds.trackCols, rows = [...document.querySelectorAll(`${sel} tbody tr[data-k]`)];
      const bad = rows.filter(tr => { const k = +tr.dataset.k, a = dk === 'artist' ? k : dk === 'album' ? tc.albumArtist[k] : tc.songArtist[k], s = L.S.colorOf.get(a) || 0, sw = tr.querySelector('.sw'); return !sw || (s ? !sw.classList.contains(`c${s}`) : /\bc\d\b/.test(sw.className)); });
      const grey = rows.find(tr => !/\bc\d\b/.test(tr.querySelector('.sw')?.className || 'c1'));
      const bg = grey ? getComputedStyle(grey.querySelector('.sw')).backgroundColor : null;
      return { n: rows.length, bad: bad.length, greyVisible: bg == null || (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') };
    }, [sel, dk]);
    for (const dk of ['album', 'song']) { const r = await rowsOk(`#ov-${dk}`, dk); check(`${T}.overview-${dk}-swatches`, r.n > 0 && !r.bad, JSON.stringify(r)); }
    await go('albums');
    let r = await rowsOk('#etable', 'album');
    check(`${T}.albums-swatches`, r.n > 0 && !r.bad && r.greyVisible, JSON.stringify(r));
    // open a row: on its own scale by default, the part fills the height and the grey totals are left out
    await p.evaluate(() => window.__LHE.S.tlScale = 'own');
    await p.click('#etable tbody tr:nth-child(6) .gopen'); await settle(p);
    const own = await p.evaluate(() => { const h = document.getElementById('etl'); const ph = [...h.querySelectorAll('.tl-part path')].map(x => x.getBBox().height); return { tot: h.querySelectorAll('.tl-tot path').length, parts: ph.length, tallest: Math.max(0, ...ph), key: h.querySelector('.tl-key')?.textContent || '' }; });
    check(`${T}.own-scale-fills`, own.tot === 0 && own.parts > 0 && own.tallest >= 70 && /own scale/.test(own.key), JSON.stringify(own));
    r = await rowsOk('#panel', 'song');
    check(`${T}.panel-list-swatches`, r.n > 0 && !r.bad, JSON.stringify(r));
    await p.click('#etlhead button[data-v=share]'); await settle(p);
    const sh = await p.evaluate(() => { const h = document.getElementById('etl'); return { tot: h.querySelectorAll('.tl-tot path').length, parts: h.querySelectorAll('.tl-part path').length, key: h.querySelector('.tl-key')?.textContent || '', stored: localStorage.getItem('tlScale'), pressed: document.querySelector('#etlhead button[data-v=share]')?.getAttribute('aria-pressed') }; });
    check(`${T}.share-of-all`, sh.tot > 0 && sh.parts > 0 && /All listening/.test(sh.key) && sh.stored === 'share' && sh.pressed === 'true', JSON.stringify(sh));
    const fk = await p.evaluate(() => document.activeElement?.dataset?.fk || '');
    check(`${T}.scale-keeps-focus`, fk.endsWith(':scale:share'), fk);
    await p.evaluate(() => { window.__LHE.S.route.sel = []; window.__LHE.schedule({ quiet: true }); }); await settle(p);
    // colour by artist: one band per coloured artist plus everyone else, named in the key
    await p.selectOption('#etlhead select.tl-by', 'artist'); await settle(p);
    const ba = await p.evaluate(() => { const h = document.getElementById('etl'), L = window.__LHE; return { bands: [...h.querySelectorAll('.tl-band')].map(g => g.getAttribute('class')), key: h.querySelector('.tl-key')?.textContent || '', top: L.S.v.dims.artist.name([...L.S.colorOf].sort((a, b) => a[1] - b[1])[0][0]), stored: localStorage.getItem('tlBy') }; });
    // (round 3) on Share of all, the grey "Everyone else" is left out when the coloured eight are under a quarter of
    // listening, as they are in the fixture; the key still names it and says why
    check(`${T}.colour-by-artist`, ba.bands.length === 8 && !ba.bands.some(b => b.includes('c9')) && ba.key.includes(ba.top.slice(0, 10)) && ba.key.includes('Everyone else') && /Coloured artists are [\d.]+% of listening, so Everyone else is hidden\./.test(ba.key) && ba.stored === 'artist', JSON.stringify(ba));
    await p.click('#etlhead button[data-v=own]'); await settle(p);
    const bo = await p.evaluate(() => document.querySelectorAll('#etl .tl-band').length);
    check(`${T}.colour-by-artist-own-scale`, bo === 8, String(bo));
    await p.selectOption('#etlhead select.tl-by', 'platform'); await settle(p);
    const bp = await p.evaluate(() => ({ n: document.querySelectorAll('#etl .tl-band').length, key: document.querySelector('#etl .tl-key')?.textContent || '' }));
    check(`${T}.colour-by-platform`, bp.n >= 2 && bp.n <= 8 && /iOS|Android/.test(bp.key), JSON.stringify(bp));
    // the setting follows to the other explorer pages
    await go('songs');
    check(`${T}.colour-by-shared`, await p.evaluate(() => document.querySelector('#etlhead select.tl-by')?.value === 'platform' && document.querySelectorAll('#etl .tl-band').length > 1));
    await p.selectOption('#etlhead select.tl-by', 'none'); await settle(p);
    if (theme === 'dark') {
      // group by artist: heading rows, every row under its own artist, artists by their total, keys skip headings
      await go('albums');
      await p.click('[data-fk="t-album:group"]'); await settle(p);
      const gr = await p.evaluate(() => {
        const L = window.__LHE, tc = L.S.ds.trackCols, g = L.S.v.dims.artist;
        let cur = null, bad = 0, heads = 0; const order = [];
        for (const tr of document.querySelectorAll('#etable tbody tr')) {
          if (tr.classList.contains('ghead')) { heads++; cur = tr.querySelector('.gh1').textContent; order.push(cur); continue; }
          if (g.name(tc.albumArtist[+tr.dataset.k]) !== cur) bad++;
        }
        return { heads, bad, hash: location.hash, pressed: document.querySelector('[data-fk="t-album:group"]').getAttribute('aria-pressed'), first: order[0], top: g.name(L.S.v.dims.artist.size && [...L.S.colorOf].sort((a, b) => a[1] - b[1])[0][0]) };
      });
      check('colour.group-by-artist', gr.heads > 3 && !gr.bad && gr.hash.includes('group=artist') && gr.pressed === 'true' && gr.first === gr.top, JSON.stringify(gr));
      // ↓ from the last row of a group lands on the first row of the next
      const kb = await p.evaluate(() => { const h = [...document.querySelectorAll('#etable tbody tr.ghead')][1]; const prev = h.previousElementSibling, next = h.nextElementSibling; prev.querySelector('.gopen').focus(); return { from: prev.dataset.k, want: next.dataset.k }; });
      await p.keyboard.press('ArrowDown');
      const got = await p.evaluate(() => document.activeElement?.closest('tr')?.dataset.k);
      check('colour.group-keys-skip-headings', got === kb.want, JSON.stringify({ ...kb, got }));
      await p.reload(); await p.waitForFunction(() => window.__LHE?.S.idx && !window.__LHE.S.pending, null, { timeout: 30000 }).catch(() => {});
    }
    await p.ctx.close();
  }
  // small multiples on Overview: one small timeline per coloured artist, on one shared scale, names open the artist
  const p = await page({ w: 1280 });
  await load(p);
  await p.click('#tasteMode button[data-v=multi]'); await settle(p);
  const m = await p.evaluate(() => { const cells = [...document.querySelectorAll('#tasteMulti .mcell')]; return { n: cells.length, svgs: document.querySelectorAll('#tasteMulti svg.tl').length, maxes: new Set(cells.map(c => c.querySelector('.tl-max')?.textContent)).size, chartHidden: document.getElementById('taste').classList.contains('hide'), sw: cells.every((c, i) => c.querySelector('.sw')?.classList.contains(`c${[...window.__LHE.S.colorOf].find(x => window.__LHE.S.v.dims.artist.name(x[0]) === c.querySelector('.link').textContent)?.[1]}`)) }; });
  check('colour.small-multiples', m.n === 8 && m.svgs === 8 && m.maxes === 1 && m.chartHidden && m.sw, JSON.stringify(m));
  await p.click('#tasteMulti .mcell:nth-child(2) .link'); await settle(p);
  check('colour.small-multiples-open', await p.evaluate(() => window.__LHE.S.route.sel?.[0]?.dk === 'artist'));
  await p.screenshot({ path: join(SHOTS, 'colour-multiples.png') });
  check('colour.no-errors', !p.errors.length, p.errors.slice(0, 3).join(' | '));
  await p.ctx.close();
}

// ---------- suite: colour picking (round 3) ----------
// Colour by any of several fields, choose which values get the colours, hide "Everyone else" or a value from the key.
async function colourPickSuite() {
  const p = await page({ w: 1440 });
  await load(p, FIX, true);
  const go = async (pg) => { await p.evaluate((pg) => window.__LHE.go(pg), pg); await settle(p); };
  const by = async (f) => { await p.selectOption('#etlhead select.tl-by', f); await settle(p); };
  const tl = () => p.evaluate(() => { const h = document.getElementById('etl'); return { bands: [...h.querySelectorAll('.tl-band')].map(g => g.getAttribute('class').replace('tl-band ', '')), key: [...h.querySelectorAll('.tl-key .tl-ki')].map(x => [x.textContent, x.getAttribute('aria-pressed')]) }; });
  await go('songs');
  await p.evaluate(() => { window.__LHE.S.tlScale = 'share'; localStorage.setItem('tlScale', 'share'); });
  // every field in the Colour by menu splits the bars, and each band is named in the key
  const fields = await p.$$eval('#etlhead select.tl-by option', os => os.map(o => o.value));
  check('colourpick.fields', fields.length >= 8 && fields[0] === 'none' && ['artist', 'album', 'platform', 'country', 'shuffle', 'skipped'].every(f => fields.includes(f)), fields.join(','));
  const bad = [];
  for (const f of fields.slice(1)) {
    await by(f);
    const t = await tl();
    const named = t.key.filter(x => x[1] != null).length;
    if (!t.bands.length || named < t.bands.length) bad.push(`${f}:${t.bands.length}/${named}`);
  }
  check('colourpick.every-field-splits', !bad.length, bad.join(' '));
  // automatic shuffle colours come from the stable rule, the same as colorSlot() gives the Query page
  await by('shuffle');
  const cs = await p.evaluate(async () => { const c = await import('/js/core.js'); return { slots: [0, 1].map(k => c.colorSlot('shuffle', k)), hour: c.colorSlot('hour', 0) >= 0, art: [...window.__LHE.S.colorOf].every(([k, s]) => c.colorSlot('artist', k) === s) }; });
  check('colourpick.colorslot-contract', cs.slots.every(s => s >= 1 && s <= 8) && cs.slots[0] !== cs.slots[1] && cs.hour && cs.art, JSON.stringify(cs));

  // pick specific artists on the Songs page: three from outside the automatic eight
  await by('artist');
  const auto = await p.evaluate(() => [...window.__LHE.S.colorOf]);
  await p.click('#etlhead .tl-pick'); await p.waitForSelector('#cpop:not(.hide)');
  const op = await p.evaluate(() => ({ focus: document.activeElement?.classList.contains('cp-find'), exp: document.querySelector('#etlhead .tl-pick').getAttribute('aria-expanded'), rows: document.querySelectorAll('#cpop .cp-row').length, ticked: document.querySelectorAll('#cpop .cp-row input:checked').length, reset: document.querySelector('#cpop .cp-reset').disabled }));
  check('colourpick.picker-opens', op.focus && op.exp === 'true' && op.rows > 8 && op.ticked === auto.length && op.reset, JSON.stringify(op));
  // (fix 2) it opens under the timeline, not over it: the bars stay in view
  const plc = () => p.evaluate(() => { const t = document.getElementById('etl').getBoundingClientRect(), c = document.getElementById('cpop').getBoundingClientRect(); return { tlTop: Math.round(t.top), tlBottom: Math.round(t.bottom), popTop: Math.round(c.top), popBottom: Math.round(c.bottom), ih: innerHeight }; });
  const pl1 = await plc();
  check('colourpick.picker-below-timeline', pl1.popTop >= pl1.tlBottom && pl1.tlTop >= 0 && pl1.tlBottom <= pl1.ih, JSON.stringify(pl1));
  await p.screenshot({ path: join(SHOTS, 'cp-picker-1440.png') });
  await p.screenshot({ path: join(SHOTS, 'cf-picker-1440.png') });
  // (fix 1) Tab at the edges: Shift+Tab from the search box closes it and goes back to the button; Tab from Done
  // closes it and goes on to the next control (Open in Query)
  await p.keyboard.press('Shift+Tab');
  const st = await p.evaluate(() => ({ hidden: document.getElementById('cpop').classList.contains('hide'), fk: document.activeElement?.dataset?.fk, exp: document.querySelector('#etlhead .tl-pick').getAttribute('aria-expanded') }));
  await p.keyboard.press('Enter'); await p.waitForSelector('#cpop:not(.hide)');
  await p.focus('#cpop .cp-done'); await p.keyboard.press('Tab');
  const tb = await p.evaluate(() => ({ hidden: document.getElementById('cpop').classList.contains('hide'), fk: document.activeElement?.dataset?.fk, tag: document.activeElement?.tagName }));
  check('colourpick.tab-edges', st.hidden && st.fk === 'esong:pick' && st.exp === 'false' && tb.hidden && tb.fk === 'esong:query', JSON.stringify({ st, tb }));
  await p.click('#etlhead .tl-pick'); await p.waitForSelector('#cpop:not(.hide)');
  // keyboard: search for the 12th artist, arrow into the list, Space ticks it
  const smallest = await p.evaluate(async () => (await import('/js/core.js')).colouredKeys('artist').at(-1));
  const want = await p.evaluate(() => [...document.querySelectorAll('#cpop .cp-row')].slice(10, 13).map(r => ({ k: +r.querySelector('input').dataset.k, name: r.querySelector('.cp-n1').textContent })));
  await p.keyboard.type(want[1].name.slice(0, 12)); await p.waitForTimeout(250);
  await p.keyboard.press('ArrowDown');
  const onRow = await p.evaluate(() => +document.activeElement?.dataset?.k);
  await p.keyboard.press('Space'); await settle(p);
  const k1 = await p.evaluate((k) => ({ picked: window.__LHE.S.colorOf.get(k), c: [...window.__LHE.S.colorOf], live: document.getElementById('announce').textContent, focus: +document.activeElement?.dataset?.k }), want[1].k);
  // (fix 5, changed from round 3, where a ninth tick left just that one) the automatic eight stay; the smallest of
  // them (the 8th by time) gives up its colour to the new one, and the announcement names it
  const lost = auto.filter(([a]) => !k1.c.some(x => x[0] === a));
  const lostName = lost.length === 1 ? await p.evaluate((k) => window.__LHE.S.v.dims.artist.name(k), lost[0][0]) : '';
  check('colourpick.keyboard-tick', onRow === want[1].k && k1.picked && k1.focus === want[1].k && /coloured/.test(k1.live), JSON.stringify({ onRow, ...k1 }));
  check('colourpick.ninth-swaps-smallest', k1.c.length === 8 && lost.length === 1 && lost[0][0] === smallest && k1.picked === lost[0][1] && k1.live.includes(`in place of ${lostName}`) && /8 of 8 picked/.test(k1.live), JSON.stringify({ lost, live: k1.live }));
  // "Untick all" starts from none, for picking just a few
  await p.click('#cpop .cp-none'); await settle(p);
  const un = await p.evaluate(() => ({ n: window.__LHE.S.colorOf.size, ticked: document.querySelectorAll('#cpop .cp-row input:checked').length }));
  check('colourpick.untick-all', un.n === 0 && un.ticked === 0, JSON.stringify(un));
  await p.fill('#cpop .cp-find', ''); await p.waitForTimeout(250);
  for (const x of [want[1], want[0], want[2]]) { await p.click(`#cpop .cp-row input[data-k="${x.k}"]`); await settle(p); }
  const picked = await p.evaluate(() => [...window.__LHE.S.colorOf]);
  check('colourpick.picked-three', picked.length === 3 && new Set(picked.map(x => x[1])).size === 3 && want.every(w => picked.some(x => x[0] === w.k)), JSON.stringify(picked));
  // Escape closes and puts focus back on the button
  await p.keyboard.press('Escape');
  const esc = await p.evaluate(() => ({ hidden: document.getElementById('cpop').classList.contains('hide'), fk: document.activeElement?.dataset?.fk, exp: document.querySelector('#etlhead .tl-pick').getAttribute('aria-expanded'), panel: (window.__LHE.S.route.sel || []).length, label: document.querySelector('#etlhead .tl-pick').textContent }));
  check('colourpick.escape-returns-focus', esc.hidden && esc.fk === 'esong:pick' && esc.exp === 'false' && /3 picked/.test(esc.label), JSON.stringify(esc));
  // the timeline: one band per picked artist in its colour, and the row swatches follow the picks
  const t1 = await tl();
  const sw = await p.evaluate((picked) => {
    const m = new Map(picked), tc = window.__LHE.S.ds.trackCols, rows = [...document.querySelectorAll('#etable tbody tr[data-k]')];
    let bad = 0, coloured = 0; for (const tr of rows) { const s = m.get(tc.songArtist[+tr.dataset.k]) || 0, c = tr.querySelector('.sw').className; if (s) coloured++; if (s ? !c.includes(`c${s}`) : /\bc\d\b/.test(c)) bad++; }
    return { n: rows.length, bad, coloured };
  }, picked);
  check('colourpick.timeline-bands', picked.every(([, s]) => t1.bands.includes(`c${s}`)) && t1.bands.filter(b => b !== 'c9').length === 3, JSON.stringify(t1));
  check('colourpick.row-swatches', sw.n > 0 && !sw.bad && sw.coloured > 0, JSON.stringify(sw));
  // the URL carries them
  const hash = await p.evaluate(() => location.hash);
  check('colourpick.url', /[?&]ck=artist\.\d+-\d/.test(hash) && /[?&]d=/.test(hash), hash);
  // (fix 6) hovering a row whose artist isn't coloured draws its part in the series orange, not a grey
  const unk = await p.evaluate((picked) => { const m = new Map(picked), tc = window.__LHE.S.ds.trackCols; return [...document.querySelectorAll('#etable tbody tr[data-k]')].findIndex(tr => !m.has(tc.songArtist[+tr.dataset.k])); }, picked);
  await p.locator('#etable tbody tr[data-k]').nth(unk).hover(); await p.waitForTimeout(200);
  const hv = await p.evaluate(() => {
    const h = document.getElementById('etl'), g = h.querySelector('.tl-part'), path = g?.querySelector('path'), cs = getComputedStyle(document.documentElement);
    const rgb = (v) => { const d = document.createElement('i'); d.style.color = v; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
    return { cls: g?.getAttribute('class'), fill: path ? getComputedStyle(path).fill : null, series: rgb(cs.getPropertyValue('--series')), tot: rgb(cs.getPropertyValue('--tl-total')), other: rgb(cs.getPropertyValue('--other')), sw: getComputedStyle(h.querySelector('.tl-key .sw')).backgroundColor };
  });
  check('colourpick.hover-uncoloured-distinct', hv.cls === 'tl-part' && hv.fill === hv.series && hv.fill !== hv.tot && hv.fill !== hv.other && hv.sw === hv.series, JSON.stringify(hv));
  await p.screenshot({ path: join(SHOTS, 'cf-hover-uncoloured-1440.png') });
  // "Everyone else" from the key: three small artists are far under a quarter, so it starts hidden
  const ot = t1.key.find(x => x[0] === 'Everyone else');
  await p.mouse.move(5, 5); await p.waitForTimeout(150);
  // (fix 4) the note says why and offers to show it; the Share button says the rest is hidden
  const nt = await p.evaluate(() => ({ note: document.querySelector('#etl .tl-ki.note')?.textContent || '', show: !!document.querySelector('#etl .tl-kshow'), share: document.querySelector('#etlhead button[data-v=share]')?.textContent || '' }));
  check('colourpick.auto-hidden-note', /^Coloured artists are [\d.]+% of listening, so Everyone else is hidden\.$/.test(nt.note) && nt.show && /Share of all\s+Everyone else hidden/.test(nt.share), JSON.stringify(nt));
  await p.screenshot({ path: join(SHOTS, 'cf-auto-hidden-1440.png') });
  await p.click('#etl .tl-kshow'); await settle(p);
  const sho = await p.evaluate(() => ({ c9: !!document.querySelector('#etl .tl-band.c9'), fk: document.activeElement?.dataset?.fk, pressed: document.querySelector('#etl [data-fk="etl:key:other"]')?.getAttribute('aria-pressed'), note: !!document.querySelector('#etl .tl-kshow'), share: document.querySelector('#etlhead button[data-v=share]')?.textContent }));
  check('colourpick.show-it', sho.c9 && sho.fk === 'etl:key:other' && sho.pressed === 'true' && !sho.note && sho.share === 'Share of all', JSON.stringify(sho));
  await p.click('#etl .tl-kb[data-fk="etl:key:other"]'); await settle(p);
  await p.click('#etl .tl-kb[data-fk="etl:key:other"]'); await settle(p);
  const t2 = await tl();
  const fo = await p.evaluate(() => document.activeElement?.dataset?.fk);
  check('colourpick.show-everyone-else', ot?.[1] === 'false' && t2.bands.includes('c9') && t2.bands.length === t1.bands.length + 1 && t2.key.find(x => x[0] === 'Everyone else')?.[1] === 'true' && fo === 'etl:key:other', JSON.stringify({ ot, t2: t2.bands, fo: fo ?? null, ae: await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 80)) }));
  await p.click('#etl .tl-kb[data-fk="etl:key:other"]'); await settle(p);
  await p.screenshot({ path: join(SHOTS, 'cp-songs-picked-1440.png') });
  // a value hidden from the key: its band goes, the others stay
  await p.click(`#etl .tl-kb[data-fk="etl:key:${picked[0][0]}"]`); await settle(p);
  const t3 = await tl();
  check('colourpick.key-hides-value', !t3.bands.includes(`c${picked[0][1]}`) && t3.bands.length === t1.bands.length - 1 && t3.key.filter(x => x[1] === 'false').length === 2, JSON.stringify(t3.bands));
  await p.screenshot({ path: join(SHOTS, 'cp-everyone-else-hidden-1440.png') });
  await p.click(`#etl .tl-kb[data-fk="etl:key:${picked[0][0]}"]`); await settle(p);
  // a filter change doesn't repaint the picked artists (exclude the biggest one of all time, change the range)
  await p.evaluate((a) => { const L = window.__LHE; L.S.f.not.artist = new Set([a]); L.setRange(L.days(2023, 1, 1), L.days(2023, 12, 31)); }, auto.find(x => x[1] === 1)[0]);
  await settle(p);
  const after = await p.evaluate(() => [...window.__LHE.S.colorOf]);
  check('colourpick.filter-keeps-picks', JSON.stringify(after) === JSON.stringify(picked), JSON.stringify(after));
  await p.evaluate(() => { const L = window.__LHE; L.S.f.not = {}; L.setRange(null, null); }); await settle(p);
  // the Insights scatter and Overview follow the picks
  await go('overview');
  const ov = await p.evaluate(() => document.getElementById('tasteHint').textContent);
  check('colourpick.overview-follows', /you picked/.test(ov), ov);
  await go('songs');
  // picks survive a reload (kept for this export)
  await p.reload(); await p.waitForFunction(() => window.__LHE?.S.idx && !window.__LHE.S.pending && document.querySelector('#etl'), null, { timeout: 30000 }); await settle(p);
  const re = await p.evaluate(() => [...window.__LHE.S.colorOf]);
  check('colourpick.survive-reload', JSON.stringify(re) === JSON.stringify(picked), JSON.stringify(re));
  // the link opens the same picks in another browser
  const link = await p.evaluate(() => location.hash);
  const q = await page({ w: 1440, storage: { tlBy: 'platform' } }); // (fix 7) local Colour by is another field
  await q.goto(`${BASE}/?test${link}`); await q.waitForSelector('#welcome:not(.hide)'); await q.setChecked('#remember', false); await q.setInputFiles('#file', FIX);
  await q.waitForFunction(() => window.__LHE?.S.idx && !window.__LHE.S.pending, null, { timeout: 60000 }); await settle(q);
  const qq = await q.evaluate(() => [...window.__LHE.S.colorOf]);
  check('colourpick.link-applies', JSON.stringify(qq) === JSON.stringify(picked), JSON.stringify(qq));
  const qb = await q.evaluate(() => ({ by: window.__LHE.S.tlBy, sel: document.querySelector('#etlhead select.tl-by')?.value, hash: location.hash }));
  check('colourpick.link-switches-colour-by', qb.by === 'artist' && qb.sel === 'artist' && /[?&]ck=artist\.\d+-\d/.test(qb.hash), JSON.stringify(qb));
  check('colourpick.no-errors-link', !q.errors.length, q.errors.slice(0, 3).join(' | '));
  await q.ctx.close();
  // Reset to automatic restores the automatic colours
  await p.click('#etlhead .tl-pick'); await p.waitForSelector('#cpop:not(.hide)');
  await p.click('#cpop .cp-reset'); await settle(p);
  const rs = await p.evaluate(() => ({ c: [...window.__LHE.S.colorOf], hash: location.hash, label: document.querySelector('#etlhead .tl-pick').textContent, stored: Object.keys(localStorage).filter(k => k.startsWith('ck:') && localStorage.getItem(k)).length }));
  check('colourpick.reset', JSON.stringify(rs.c.sort()) === JSON.stringify([...auto].sort()) && !rs.hash.includes('ck=') && !/picked/.test(rs.label) && rs.stored === 0, JSON.stringify(rs));
  // picking platforms: Colour by Platform, untick all, tick one: just that platform is coloured, the songs lose swatches
  await p.click('#cpop .cp-done');
  await by('platform');
  await p.click('#etlhead .tl-pick'); await p.waitForSelector('#cpop:not(.hide)');
  await p.click('#cpop .cp-none'); await settle(p);
  const pk = await p.evaluate(() => +document.querySelectorAll('#cpop .cp-row input')[2].dataset.k);
  await p.click(`#cpop .cp-row input[data-k="${pk}"]`); await settle(p);
  const pl = await p.evaluate(async (k) => { const c = await import('/js/core.js'); return { slot: c.colorSlot('platform', k), others: [0, 1, 2, 3, 4, 5].filter(x => x !== k).map(x => c.colorSlot('platform', x)), sw: document.querySelectorAll('#etable tbody tr .sw').length, bands: [...document.querySelectorAll('#etl .tl-band')].length }; }, pk);
  check('colourpick.platform-pick', pl.slot > 0 && pl.others.every(x => x === 0) && pl.sw === 0 && pl.bands >= 1, JSON.stringify(pl));
  await p.keyboard.press('Escape');
  // (fix 8) a time zone change works the colours out again and keeps the picks
  await p.evaluate((z) => { const t = document.getElementById('tz'); t.value = z; t.dispatchEvent(new Event('change')); }, 'Asia/Tokyo'); await p.waitForTimeout(150); await settle(p);
  const tz = await p.evaluate(async (k) => { const c = await import('/js/core.js'); return { slot: c.colorSlot('platform', k), picks: c.getPicks('platform'), art: window.__LHE.S.colorOf.size }; }, pk);
  check('colourpick.tz-keeps-picks', tz.slot === pl.slot && tz.picks?.length === 1 && tz.art === 8, JSON.stringify(tz));
  await p.evaluate((z) => { const t = document.getElementById('tz'); t.value = z; t.dispatchEvent(new Event('change')); }, 'America/Los_Angeles'); await p.waitForTimeout(150); await settle(p);
  // (fix 3) Open in Query: the colour-by field with its picked values, as stacked bars without Everything else
  await p.click('#etlhead .tl-query'); await settle(p);
  const oq = await p.evaluate(() => ({ page: window.__LHE.S.route.page, q: window.__LHE.S.q, hash: location.hash }));
  check('colourpick.open-in-query', oq.page === 'query' && oq.q.g === 'platform' && JSON.stringify(oq.q.k) === JSON.stringify([pk]) && oq.q.v === 'bars' && oq.q.o === false, JSON.stringify(oq));
  // with Colour by None on Albums: the page's own field, its coloured (automatic) albums
  await go('albums'); await by('none');
  await p.click('#etlhead .tl-query'); await settle(p);
  const oq2 = await p.evaluate(async () => { const c = await import('/js/core.js'); return { page: window.__LHE.S.route.page, q: window.__LHE.S.q, auto: c.colouredKeys('album') }; });
  check('colourpick.open-in-query-none', oq2.page === 'query' && oq2.q.g === 'album' && oq2.q.k?.length === 8 && JSON.stringify(oq2.q.k) === JSON.stringify(oq2.auto), JSON.stringify(oq2.q));
  const oq3 = await p.evaluate(() => document.querySelectorAll('.tl-query').length);
  await go('overview');
  const oq4 = await p.evaluate(() => document.querySelectorAll('.tl-query').length);
  check('colourpick.open-in-query-explorer-only', oq3 === 0 && oq4 === 0, JSON.stringify({ oq3, oq4 }));
  check('colourpick.no-errors', !p.errors.length, p.errors.slice(0, 3).join(' | '));
  await p.ctx.close();

  // 390 and 360 wide: the controls wrap, the picker fits, nothing scrolls sideways
  for (const w of [390, 360]) {
    const m = await page({ w, h: 800, touch: true });
    await load(m);
    await m.evaluate(() => { localStorage.setItem('tlScale', 'share'); window.__LHE.S.tlScale = 'share'; window.__LHE.go('songs'); }); await settle(m);
    await m.selectOption('#etlhead select.tl-by', 'artist'); await settle(m);
    await m.click('#etlhead .tl-pick'); await m.waitForSelector('#cpop:not(.hide)');
    const pl2 = await m.evaluate(() => { const t = document.getElementById('etl').getBoundingClientRect(), c = document.getElementById('cpop').getBoundingClientRect(), top = Math.max(...[...document.querySelectorAll('#side, #top')].map(x => { const r = x.getBoundingClientRect(); return /sticky|fixed/.test(getComputedStyle(x).position) && r.height < innerHeight / 2 && r.top <= 1 ? r.bottom : 0; })); return { tlTop: Math.round(t.top), tlBottom: Math.round(t.bottom), popTop: Math.round(c.top), popBottom: Math.round(c.bottom), bar: Math.round(top), ih: innerHeight }; });
    check(`colourpick.${w}-sheet-below-timeline`, pl2.popBottom >= pl2.ih - 1 && pl2.popTop >= pl2.tlBottom && pl2.tlTop >= pl2.bar - 1, JSON.stringify(pl2));
    if (w === 390) await m.screenshot({ path: join(SHOTS, 'cf-picker-390.png') });
    await m.click('#cpop .cp-none'); await settle(m);
    const want2 = await m.evaluate(() => [...document.querySelectorAll('#cpop .cp-row input')].slice(9, 12).map(x => x.dataset.k));
    for (const k of want2) { await m.click(`#cpop .cp-row input[data-k="${k}"]`); await settle(m); }
    const fit = await m.evaluate(() => { const r = document.getElementById('cpop').getBoundingClientRect(); return { sw: document.documentElement.scrollWidth, iw: innerWidth, l: Math.round(r.left), r: Math.round(r.right), n: window.__LHE.S.colorOf.size }; });
    check(`colourpick.${w}-picker-fits`, fit.sw <= fit.iw && fit.l >= 0 && fit.r <= fit.iw && fit.n === 3, JSON.stringify(fit));
    if (w === 390) await m.screenshot({ path: join(SHOTS, 'cp-picker-390.png') });
    await m.click('#cpop .cp-done'); await settle(m);
    await m.locator('#etl').scrollIntoViewIfNeeded();
    const fit2 = await m.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, head: Math.round(document.getElementById('etlhead').getBoundingClientRect().right) }));
    check(`colourpick.${w}-no-overflow`, fit2.sw <= fit2.iw && fit2.head <= fit2.iw, JSON.stringify(fit2));
    if (w === 390) {
      await m.screenshot({ path: join(SHOTS, 'cp-songs-picked-390.png') });
      await m.screenshot({ path: join(SHOTS, 'cf-auto-hidden-390.png') });
      // a row whose artist isn't coloured, highlighted: the series orange
      await m.evaluate(() => { const L = window.__LHE, tc = L.S.ds.trackCols, tr = [...document.querySelectorAll('#etable tbody tr[data-k]')].find(t => !L.S.colorOf.has(tc.songArtist[+t.dataset.k])); tr.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); });
      await m.waitForTimeout(200);
      const hv = await m.evaluate(() => document.querySelector('#etl .tl-part')?.getAttribute('class'));
      check('colourpick.390-hover-uncoloured', hv === 'tl-part', String(hv));
      await m.screenshot({ path: join(SHOTS, 'cf-hover-uncoloured-390.png') });
    }
    check(`colourpick.${w}-no-errors`, !m.errors.length, m.errors.slice(0, 3).join(' | '));
    await m.ctx.close();
  }
}

// ---------- suite: perf ----------
async function perfSuite() {
  const p = await page();
  const s = Date.now(); await load(p, BIG); const imp = Date.now() - s;
  const n = await p.evaluate(() => window.__LHE.S.v.n);
  check(`perf.import-${Math.round(n / 1000)}k`, imp < 20000, `${(imp / 1000).toFixed(1)} s for ${n.toLocaleString()} streams`);
  const times = await p.evaluate(() => { const t = []; for (let i = 0; i < 5; i++) { const a = performance.now(); window.__LHE.render(); t.push(performance.now() - a); } return t.sort((x, y) => x - y); });
  check('perf.render-median', times[2] < 700 ? true : times[2] < 1200 ? 'warn' : false, `${times[2].toFixed(0)} ms (all: ${times.map(x => x.toFixed(0)).join(', ')})`);
  await p.click('#metric button[data-v=plays]'); await settle(p);
  const tp = await p.evaluate(() => { const t = []; for (let i = 0; i < 3; i++) { const a = performance.now(); window.__LHE.render(); t.push(performance.now() - a); } return t.sort((x, y) => x - y); });
  check('perf.render-plays-mode', tp[1] < 700 ? true : tp[1] < 1200 ? 'warn' : false, `${tp[1].toFixed(0)} ms`);
  const f = await p.evaluate(() => { const a = performance.now(); window.__LHE.S.f.sets.artist = new Set([0]); window.__LHE.render(); return performance.now() - a; });
  check('perf.filter-click', f < 700 ? true : f < 1200 ? 'warn' : false, `${f.toFixed(0)} ms`);
  // colouring (round 3): splitting the Songs timeline by song or artist costs little on top of a plain render
  await p.evaluate(() => { window.__LHE.S.f.sets = {}; window.__LHE.go('songs'); }); await settle(p);
  const ct = await p.evaluate(async () => {
    const L = window.__LHE, c = await import('/js/core.js'), med = () => { const t = []; for (let i = 0; i < 3; i++) { const a = performance.now(); L.render(); t.push(performance.now() - a); } return t.sort((x, y) => x - y)[1]; };
    L.S.tlBy = 'none'; const plain = med();
    L.S.tlBy = 'song'; const song = med();
    L.S.tlBy = 'artist'; const artist = med();
    const a = performance.now(); for (let i = 0; i < 5; i++) { c.scopeColors(); c.colouredKeys('artist'); } const scope = (performance.now() - a) / 5;
    L.S.tlBy = 'none'; L.render();
    return { plain, song, artist, scope };
  });
  check('perf.colour-split', ct.song - ct.plain < 100 && ct.artist - ct.plain < 100 && ct.scope < 100 ? true : 'warn', JSON.stringify(Object.fromEntries(Object.entries(ct).map(([k, x]) => [k, Math.round(x)]))));
  const mem = await p.evaluate(() => performance.memory ? performance.memory.usedJSHeapSize / 1e6 : 0);
  check('perf.memory', mem < 600 ? true : 'warn', `${mem.toFixed(0)} MB heap`);
  await p.ctx.close();
}

// ---------- suite: query (the Query page: query row, visualizations, URL state, chosen values, data, layout, keys, perf) ----------
async function querySuite() {
  const QV = ['bars', 'lines', 'area', 'share', 'top', 'table', 'heat'];
  const qstate = (p) => p.evaluate(async () => { const m = await import('/js/query.js'); return { last: m.queryPage.last, hash: location.hash, q: window.__LHE.S.q }; });
  const p = await page();
  await load(p, FIX, true);
  await p.evaluate(() => window.__LHE.go('query')); await settle(p);
  check('query.loads', await p.evaluate(() => !!document.querySelector('#qRow #qM') && !!document.querySelector('#qChart canvas') && document.getElementById('ptitle').textContent === 'Query'), await p.evaluate(() => document.getElementById('ptitle').textContent));
  check('query.nav-link', await p.evaluate(() => document.querySelector('#nav a[data-page=query]')?.getAttribute('aria-current') === 'page'));
  // every visualization renders for a grouped query
  for (const v of QV) {
    await p.click(`#qViz button[data-v=${v}]`); await settle(p);
    const r = await p.evaluate((v) => ({ canvas: !!document.querySelector('#qChart:not(.hide) canvas'), rows: document.querySelectorAll('#qGrid:not(.hide) tbody tr[data-k]').length, pressed: document.querySelector(`#qViz button[data-v=${v}]`).getAttribute('aria-pressed'), series: window.__LHE.option('qChart')?.series?.length || 0, hash: location.hash }), v);
    const ok = r.pressed === 'true' && (v === 'table' ? r.rows > 0 : r.canvas && r.series > 0) && (v === 'bars' || r.hash.includes(`qv=${v}`));
    check(`query.viz.${v}`, ok, JSON.stringify(r));
    if (['bars', 'top', 'heat', 'table', 'share'].includes(v)) await p.screenshot({ path: join(SHOTS, `q-${v}-1440.png`), fullPage: true });
  }
  // stacked bars: a legend, ≤ 9 series (8 colours + Everything else in grey), colours from the palette, never a 9th hue
  await p.click('#qViz button[data-v=bars]'); await settle(p);
  // default: Top 8 (nothing "left out" said for the default), stacked bars
  const d0 = await p.evaluate(() => ({ n: document.getElementById('qN').value, hint: document.getElementById('qHint').textContent, series: window.__LHE.option('qChart').series.length }));
  check('query.default-top-8', d0.n === '8' && !/left out/.test(d0.hint) && d0.series === 8, JSON.stringify(d0));
  await p.screenshot({ path: join(SHOTS, 'qf-default-1440.png'), fullPage: true });
  // Everything else when the top eight are a small part of listening: left out, said so, one click shows it
  await p.check('#qO'); await settle(p);
  const sm = await p.evaluate(async () => { const m = await import('/js/query.js'), r = m._query.compute(); return { share: r.drawnShare, left: m.queryPage.last.otherLeftOut, n: m.queryPage.last.series.length, btn: !!document.querySelector('#qHint [data-fk=qOShow]'), hint: document.getElementById('qHint').textContent }; });
  check('query.other-small-left-out', sm.share < 0.25 ? sm.left && sm.n === 8 && sm.btn && /Everyone else is left out/.test(sm.hint) : 'skip', JSON.stringify(sm));
  await p.screenshot({ path: join(SHOTS, 'qf-other-ticked-1440.png'), fullPage: true });
  await p.click('#qHint [data-fk=qOShow]'); await settle(p);
  const leg = await p.evaluate(async () => { const o = window.__LHE.option('qChart'); const m = await import('/js/query.js'); const pal = Array.from({ length: 8 }, (_, i) => getComputedStyle(document.documentElement).getPropertyValue(`--cat-${i + 1}`).trim()); const cols = o.series.map(s => s.itemStyle.color); return { legend: o.legend?.[0]?.data?.length || 0, n: o.series.length, last: m.queryPage.last.series.at(-1)?.name, coloured: cols.filter(c => pal.includes(c)).length, distinct: new Set(cols).size, slots: m.queryPage.last.series.map(s => s.slot) }; });
  check('query.legend-and-colours', /qo=2/.test(await p.evaluate(() => location.hash)) && leg.legend === leg.n && leg.n === 9 && leg.last === 'Everyone else' && leg.coloured === 8 && leg.distinct === 9 && new Set(leg.slots.slice(0, 8)).size === 8, JSON.stringify(leg));
  // the legend wraps (plain, never a scroller) and the plot starts below it
  const lg = await p.evaluate(() => { const o = window.__LHE.option('qChart'); return { type: o.legend[0].type, top: o.grid[0].top }; });
  check('query.legend-wraps', lg.type === 'plain' && lg.top >= 30, JSON.stringify(lg));
  // an artist's colour in the query is its colour elsewhere in the app
  const same = await p.evaluate(async () => { const m = await import('/js/query.js'), S = window.__LHE.S; return m.queryPage.last.series.filter(s => S.colorOf.has(s.key)).every(s => S.colorOf.get(s.key) === s.slot); });
  check('query.colour-follows-artist', same);
  // data: time per artist against the independent count (music, all time)
  const ref = (() => {
    const { audio, video } = JSON.parse(readFileSync(FIX.replace(/\.zip$/, '.rows.json'), 'utf8')); const seen = new Set(), art = new Map(); let ms = 0;
    for (const r of [...audio, ...video]) { if (!r || !r.master_metadata_track_name) continue; const k = `${r.ts}|${r.spotify_track_uri}|${r.ms_played}`; if (seen.has(k)) continue; seen.add(k); ms += r.ms_played; art.set(r.master_metadata_album_artist_name, (art.get(r.master_metadata_album_artist_name) || 0) + r.ms_played); }
    return { ms, top: [...art].sort((a, b) => b[1] - a[1]).slice(0, 10) };
  })();
  const app = await p.evaluate(async () => { const m = await import('/js/query.js'), r = m._query.compute(), d = window.__LHE.S.v.dims.artist; let all = 0; for (const s of m.queryPage.last.series) all += s.total; return { top: r.ranked.slice(0, 10).map(k => [d.name(k), r.tot.ms[k]]), all }; });
  check('query.data-artist-totals', JSON.stringify(app.top) === JSON.stringify(ref.top), `app ${JSON.stringify(app.top.slice(0, 2))} ref ${JSON.stringify(ref.top.slice(0, 2))}`);
  check('query.data-series-add-up', app.all === ref.ms, `series sum ${app.all}, reference ${ref.ms}`);
  // the query row drives the URL; a reload with the same hash reproduces it
  await p.selectOption('#qM', 'plays'); await settle(p);
  await p.selectOption('#qG', 'platform'); await settle(p);
  await p.selectOption('#qN', '5'); await settle(p);
  await p.selectOption('#qT', 'year'); await settle(p);
  await p.click('#qViz button[data-v=lines]'); await settle(p);
  const before = await qstate(p);
  check('query.url-written', /qm=plays/.test(before.hash) && /qg=platform/.test(before.hash) && /qn=5/.test(before.hash) && /qt=year/.test(before.hash) && /qv=lines/.test(before.hash), before.hash);
  await p.reload(); await p.waitForFunction(() => window.__LHE?.S.idx && !window.__LHE.S.pending && document.querySelector('#qM'), null, { timeout: 30000 }); await settle(p);
  const after = await qstate(p);
  const sel = await p.evaluate(() => ['qM', 'qG', 'qN', 'qT'].map(id => document.getElementById(id)?.value).join(','));
  check('query.url-round-trip', after.hash === before.hash && JSON.stringify(after.q) === JSON.stringify(before.q) && sel === 'plays,platform,5,year' && JSON.stringify(after.last.series) === JSON.stringify(before.last.series), `${after.hash} ${sel}`);
  // Back undoes a query change
  await p.click('#qViz button[data-v=top]'); await settle(p);
  await p.goBack(); await settle(p);
  check('query.back-undoes', await p.evaluate(() => window.__LHE.S.q.v === 'lines' && document.querySelector('#qViz button[data-v=lines]').getAttribute('aria-pressed') === 'true'), await p.evaluate(() => location.hash));
  // chosen values: pick, drop one, hide Everything else
  await p.selectOption('#qG', 'artist'); await settle(p);
  await p.check('#qO'); await settle(p);
  await p.selectOption('#qN', 'pick'); await settle(p);
  const c1 = await qstate(p);
  const drop = c1.q.k[1];
  await p.click(`#qPanel input[data-fk="qk:${drop}"]`); await settle(p);
  const c2 = await qstate(p);
  check('query.chosen-values', c1.q.k.length === 5 && /qk=/.test(c2.hash) && c2.q.k.length === 4 && !c2.last.series.some(s => s.key === drop) && c2.last.series.length === 5 && c2.last.series.at(-1).name === 'Everyone else' && await p.evaluate(() => document.activeElement?.dataset?.fk?.startsWith('qk:')), JSON.stringify({ k: c2.q.k, n: c2.last.series.length }));
  await p.uncheck('#qO'); await settle(p);
  const c3 = await qstate(p);
  check('query.everything-else-off', c3.last.series.length === 4 && !c3.last.series.some(s => s.name === 'Everyone else') && !/qo=/.test(c3.hash), c3.hash);
  // add a filter from the query row: it is the app's filter (chips, facets and the token all agree), and can be removed
  await p.click('#qAdd'); await settle(p);
  await p.selectOption('#qFF', 'platform');
  const pk = await p.evaluate(() => document.querySelector('#qPanel [data-fk$=":not"]').dataset.fk.split(':')[2]);
  await p.click('#qPanel [data-fk$=":not"]'); await settle(p);
  const f1 = await p.evaluate(() => ({ not: [...(window.__LHE.S.f.not.platform || [])], chips: document.querySelectorAll('#chips .chip.neg').length, tok: document.querySelectorAll('#qRow .qtok.neg').length, open: !document.getElementById('qPanel').classList.contains('hide') }));
  check('query.add-filter-is-not', f1.not.includes(+pk) && f1.chips === 1 && f1.tok === 1 && f1.open, JSON.stringify(f1));
  await p.click('#qRow .qtok.neg'); await settle(p);
  check('query.remove-filter-token', await p.evaluate(() => !window.__LHE.S.f.not.platform?.size && !document.querySelector('#chips .chip.neg')));
  // keyboard: the panel opens from the keyboard, Escape closes it and returns focus
  if (await p.isVisible('#qPanel')) { await p.click('#qPanel [data-fk=qFDone]'); await settle(p); }
  await p.focus('#qAdd'); await p.keyboard.press('Enter'); await settle(p);
  const k1 = await p.evaluate(() => document.activeElement?.id);
  await p.keyboard.press('Escape'); await settle(p);
  const k2 = await p.evaluate(() => ({ id: document.activeElement?.id, hidden: document.getElementById('qPanel').classList.contains('hide') }));
  check('query.keyboard-panel', k1 === 'qFF' && k2.id === 'qAdd' && k2.hidden, JSON.stringify({ k1, k2 }));
  // every control in the row and the chart chooser is reachable with Tab
  await p.focus('#ptitle');
  const seen = new Set(); for (let i = 0; i < 80; i++) { await p.keyboard.press('Tab'); const fk = await p.evaluate(() => document.activeElement?.dataset?.fk || document.activeElement?.id || ''); seen.add(fk); if (fk === 'qv:heat') break; }
  const want = ['qM', 'qtok:time', 'qAdd', 'qG', 'qN', 'qPickBtn', 'qO', 'qv:bars', 'qv:table', 'qv:heat'];
  check('query.keyboard-reach', want.every(x => seen.has(x)), want.filter(x => !seen.has(x)).join(',') || 'all reached');
  const ring = await p.evaluate(() => { document.getElementById('qG').focus(); return getComputedStyle(document.activeElement).outlineStyle; });
  check('query.focus-visible', ring !== 'none', ring);
  // drill: a table row opens the artist in the side panel
  await p.click('#qViz button[data-v=table]'); await settle(p);
  await p.click('#qGrid tbody tr:first-child .gopen'); await settle(p);
  check('query.drill-opens-panel', await p.evaluate(() => window.__LHE.S.route.sel?.[0]?.dk === 'artist'));
  await p.keyboard.press('Escape'); await settle(p);
  // a measure that doesn't add up can't be stacked
  await p.selectOption('#qM', 'skiprate'); await settle(p);
  check('query.no-stacking-rates', await p.evaluate(() => document.querySelector('#qViz button[data-v=share]').disabled && document.querySelector('#qViz button[data-v=area]').disabled));
  // a preset sets the whole query in one click
  await p.click('#qPresets button[data-fk="qpre:1"]'); await settle(p);
  const pr = await qstate(p);
  check('query.preset', pr.q.g === 'platform' && pr.q.v === 'share' && pr.q.t === 'year' && pr.last.series.length >= 2, pr.hash);
  await p.screenshot({ path: join(SHOTS, 'q-preset-share-1440.png'), fullPage: true });
  await p.click('#qPresets button[data-fk="qpre:2"]'); await settle(p);
  await p.screenshot({ path: join(SHOTS, 'q-preset-heat-1440.png'), fullPage: true });
  // light theme
  await p.click('#settingsBtn'); await p.click('#themeSeg button[data-v=light]'); await p.keyboard.press('Escape'); await settle(p);
  await p.click('#qPresets button[data-fk="qpre:0"]'); await settle(p);
  await p.screenshot({ path: join(SHOTS, 'q-light-bars-1440.png'), fullPage: true });
  check('query.no-errors', p.errors.length === 0, p.errors.slice(0, 3).join(' | '));
  await p.ctx.close();
  // narrow screens: the row wraps, nothing scrolls sideways
  for (const [w, h] of [[360, 760], [390, 844]]) {
    const n = await page({ w, h, touch: true });
    await load(n);
    await n.evaluate(() => window.__LHE.go('query')); await settle(n);
    await n.evaluate(() => { const L = window.__LHE, d = L.S.v.dims.song; let best = 0, k = 0; for (let i = 0; i < d.size; i++) if (d.name(i).length > best) { best = d.name(i).length; k = i; } L.S.f.not.song = new Set([k]); L.schedule(); }); await settle(n);
    const res = {};
    for (const v of ['bars', 'top', 'table', 'heat']) {
      await n.click(`#qViz button[data-v=${v}]`); await settle(n);
      if (v === 'bars') { if (!(await n.isVisible('#qN'))) await n.click('#qEdit'); await n.selectOption('#qN', 'pick'); await settle(n); }
      res[v] = await n.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);
      if (w === 390) await n.screenshot({ path: join(SHOTS, `q-${v}-390.png`), fullPage: true });
    }
    if (!(await n.isVisible('#qAdd'))) await n.click('#qEdit');
    await n.click('#qAdd'); await settle(n);
    res.panel = await n.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);
    const r = await n.evaluate(MEASURE, { touch: true, w });
    check(`query.no-sideways-scroll.${w}`, Object.values(res).every(x => x <= 0) && r.overflow <= 0, JSON.stringify({ ...res, overflow: r.overflow }));
    check(`query.targets.${w}`, r.small.length === 0 ? true : r.small.every(s => /x(4[0-3])$/.test(s)) ? 'warn' : false, r.small.slice(0, 4).join('; '));
    check(`query.text-12px.${w}`, r.tiny.length === 0, r.tiny.slice(0, 3).join('; '));
    check(`query.layout-errors.${w}`, n.errors.length === 0, n.errors.slice(0, 2).join(' | '));
    await n.ctx.close();
  }
  // phones: the query folds into a sentence, the chart is on screen, the chart chooser is one sideways row
  {
    const n = await page({ w: 390, h: 844, touch: true });
    await load(n);
    await n.evaluate(() => window.__LHE.go('query')); await settle(n);
    const ph = await n.evaluate(() => { const vis = (e) => !!e && e.getClientRects().length > 0, bs = [...document.querySelectorAll('#qViz button')], v = document.getElementById('qViz');
      return { sum: vis(document.getElementById('qSum')), row: vis(document.getElementById('qRow')), chartTop: Math.round(document.getElementById('qChart').getBoundingClientRect().top + scrollY), tops: new Set(bs.map(b => b.offsetTop)).size, scrolls: v.scrollWidth > v.clientWidth, text: document.getElementById('qSumT').textContent }; });
    check('query.phone-collapsed', ph.sum && !ph.row && ph.chartTop < 600, JSON.stringify(ph));
    check('query.phone-chooser-one-row', ph.tops === 1 && ph.scrolls, JSON.stringify(ph));
    await n.screenshot({ path: join(SHOTS, 'qf-phone-390.png'), fullPage: true });
    await n.click('#qEdit'); await settle(n);
    const ph2 = await n.evaluate(() => ({ row: document.getElementById('qRow').getClientRects().length > 0, exp: document.getElementById('qEdit').getAttribute('aria-expanded'), focus: document.activeElement?.id }));
    check('query.phone-edit-opens', ph2.row && ph2.exp === 'true' && ph2.focus === 'qM', JSON.stringify(ph2));
    await n.screenshot({ path: join(SHOTS, 'qf-phone-edit-390.png'), fullPage: true });
    await n.click('#qEdit'); await settle(n);
    await n.evaluate(() => { window.__LHE.S.q = { ...window.__LHE.S.q, k: [] }; window.__LHE.schedule(); }); await settle(n);
    await n.screenshot({ path: join(SHOTS, 'qf-empty-390.png'), fullPage: true });
    await n.click('#qNone [data-fk=qNonePick]'); await settle(n);
    check('query.phone-choose-opens-row', await n.evaluate(() => document.getElementById('qRow').getClientRects().length > 0 && !document.getElementById('qPanel').classList.contains('hide')));
    await n.evaluate(() => { window.__LHE.S.q = { m: 'skiprate', g: 'hour', n: 50, k: null, o: false, t: 'year', v: 'heat' }; window.__LHE.schedule(); }); await settle(n);
    await n.screenshot({ path: join(SHOTS, 'qf-heat-390.png'), fullPage: true });
    check('query.phone-errors', n.errors.length === 0, n.errors.slice(0, 2).join(' | '));
    await n.ctx.close();
  }
  // regressions from the review
  {
    const f = await page();
    await load(f, BIG);
    await f.evaluate(() => window.__LHE.go('query')); await settle(f);
    const Lq = (fn, arg) => f.evaluate(fn, arg);
    const setQ = async (q) => { await Lq((q) => { window.__LHE.S.q = q; window.__LHE.schedule(); }, q); await settle(f); };
    const last = () => Lq(async () => (await import('/js/query.js')).queryPage.last);
    // 2: an ordered field draws its biggest eight values, in their own order
    await setQ({ m: 'ms', g: 'hour', n: 50, k: null, o: false, t: 'year', v: 'bars' });
    const o2 = await Lq(async () => { const m = await import('/js/query.js'), r = m._query.compute(); return { want: r.ranked.slice(0, 8).sort((a, b) => a - b), got: m.queryPage.last.series.map(s => s.key) }; });
    check('query.ordered-top-by-rank', JSON.stringify(o2.want) === JSON.stringify(o2.got), JSON.stringify(o2));
    // 5: colours follow the value: a series' colour is its own colour elsewhere, or one nobody in the field holds
    const inv = [];
    for (const g of ['artist', 'album', 'song', 'platform', 'hour', 'country']) {
      await setQ({ m: 'ms', g, n: 8, k: null, o: false, t: 'auto', v: 'bars' });
      inv.push(await Lq(async (g) => {
        const core = await import('/js/core.js'), m = await import('/js/query.js'), S = window.__LHE.S;
        const pf = (g === 'album' || g === 'song') && S.tlBy !== g ? 'artist' : g, held = new Set(core.fieldColors(pf).values());
        const bad = m.queryPage.last.series.filter(s => s.slot > 0 && core.colorSlot(g, s.key) !== s.slot && held.has(s.slot));
        const slots = m.queryPage.last.series.map(s => s.slot).filter(Boolean);
        return { g, bad: bad.length, dup: slots.length - new Set(slots).size };
      }, g));
    }
    check('query.colour-not-borrowed', inv.every(x => !x.bad && !x.dup), JSON.stringify(inv));
    // 3 + 5: picking colours redraws the query (memo follows the picks); with picks, unpicked values are uncoloured
    await setQ({ m: 'ms', g: 'platform', n: 8, k: null, o: false, t: 'auto', v: 'bars' });
    const pk = await Lq(async () => {
      const core = await import('/js/core.js'), m = await import('/js/query.js'), L = window.__LHE;
      const keys = m.queryPage.last.series.map(s => s.key), k = keys[1];
      core.setPicks('platform', [[k, 6]]); L.render();
      const a = m.queryPage.last.series.map(s => [s.key, s.slot]);
      core.setPicks('platform', null); L.render();
      const b = m.queryPage.last.series.map(s => [s.key, s.slot]);
      return { k, a, b, q: L.S.q.k };
    });
    check('query.picks-redraw', pk.a.find(x => x[0] === pk.k)?.[1] === 6 && pk.a.filter(x => x[0] !== pk.k).every(x => x[1] === 0) && pk.b.some(x => x[0] !== pk.k && x[1] > 0), JSON.stringify(pk));
    // 6: opening the query on a field with picks shows the picked values
    const pk6 = await Lq(async () => { const core = await import('/js/core.js'), L = window.__LHE, d = L.S.v.dims.platform; core.setPicks('platform', [[1, 3], [0, 5]]); L.S.tlBy = 'platform'; return d.size; });
    await f.evaluate(() => { location.hash = '#/query?qg=platform&qv=bars'; }); await settle(f);
    const s6 = await Lq(() => ({ k: window.__LHE.S.q.k, n: document.getElementById('qN').value, hash: location.hash }));
    check('query.opens-on-picks', JSON.stringify(s6.k) === '[1,0]' && s6.n === 'pick' && /qk=1\.0/.test(s6.hash), JSON.stringify({ ...s6, pk6 }));
    await Lq(async () => { const core = await import('/js/core.js'); core.setPicks('platform', null); window.__LHE.S.tlBy = 'none'; });
    // 4: a link asking for a stacked chart of a measure that doesn't add up gets lines
    await f.evaluate(() => { location.hash = '#/query?qm=skiprate&qv=area'; }); await settle(f);
    check('query.link-no-stacked-rate', await Lq(() => window.__LHE.S.q.v === 'lines' && document.querySelector('#qViz button[data-v=lines]').getAttribute('aria-pressed') === 'true'));
    // 7: heatmap: Everything else is its own grey row and doesn't set the colour scale; top list: a line of text
    await setQ({ m: 'ms', g: 'artist', n: 8, k: null, o: true, t: 'year', v: 'heat' });
    const h7 = await Lq(async () => { const o = window.__LHE.option('qChart'), m = await import('/js/query.js'), r = m._query.compute(); let mx = 0; for (const s of m.queryPage.last.series) if (s.key !== -1) for (let x = 0; x < r.bk.list.length; x++) mx = Math.max(mx, r.cells.ms[m.queryPage.last.series.indexOf(s) * r.bk.list.length + x]); return { vm: o.visualMap.length, series: o.series.length, max: o.visualMap[0].max, mainMax: mx / 3.6e6 }; });
    check('query.heat-other-own-scale', h7.vm === 2 && h7.series === 2 && Math.abs(h7.max - h7.mainMax) < 1e-6, JSON.stringify(h7));
    await f.screenshot({ path: join(SHOTS, 'qf-heat-other-1440.png'), fullPage: true });
    await setQ({ m: 'ms', g: 'artist', n: 8, k: null, o: true, t: 'auto', v: 'top' });
    const t7 = await Lq(() => ({ foot: document.getElementById('qFoot').textContent, vis: !document.getElementById('qFoot').classList.contains('hide'), bars: window.__LHE.option('qChart').series[0].data.length }));
    check('query.top-other-as-text', t7.vis && /^Everyone else: [\d,]+\sh, \d+% of the total\.$/.test(t7.foot) && t7.bars === 8, JSON.stringify(t7));
    // 12 + 13: a rate heatmap caps its colours at the 95th percentile, labels its ends with values, and draws real zeros
    await setQ({ m: 'skiprate', g: 'hour', n: 50, k: null, o: false, t: 'month', v: 'heat' });
    const h12 = await Lq(async () => { const o = window.__LHE.option('qChart'), m = await import('/js/query.js'), r = m._query.compute(); let zeros = 0, mx = 0; const nB = r.bk.list.length; for (let c = 0; c < r.drawn.length * nB; c++) { const x = r.cells.rows[c] >= 5 ? r.cells.sk[c] / r.cells.rows[c] : null; if (x === 0) zeros++; if (x > mx) mx = x; } const z = o.series[0].data.filter(d => d[2] === 0).length; return { text: o.visualMap[0].text, max: o.visualMap[0].max, mx, zeros, z }; });
    check('query.heat-rate-scale', /%\+?$/.test(h12.text[0]) && h12.text[1] === '0%' && h12.max <= h12.mx && h12.z === h12.zeros, JSON.stringify(h12));
    await f.screenshot({ path: join(SHOTS, 'qf-heat-1440.png'), fullPage: true });
    // 8: empty results say why and offer a way out
    await setQ({ m: 'ms', g: 'artist', n: 8, k: [], o: false, t: 'auto', v: 'bars' });
    const e1 = await Lq(() => ({ vis: !document.getElementById('qNone').classList.contains('hide'), chart: document.getElementById('qChart').classList.contains('hide'), h: document.querySelector('#qNone h2')?.textContent, b: [...document.querySelectorAll('#qNone button')].map(b => b.textContent) }));
    check('query.empty-none-chosen', e1.vis && e1.chart && e1.b.includes('Choose values'), JSON.stringify(e1));
    await f.screenshot({ path: join(SHOTS, 'qf-empty-1440.png'), fullPage: true });
    await f.click('#qNone [data-fk=qNonePick]'); await settle(f);
    check('query.empty-choose-opens', await Lq(() => !document.getElementById('qPanel').classList.contains('hide') && document.activeElement?.id === 'qPS'));
    await setQ({ m: 'ms', g: 'song', n: 8, k: null, o: false, t: 'auto', v: 'bars' });
    const rare = await Lq(async () => { const m = await import('/js/query.js'), r = m._query.compute(); return r.ranked.findLast(k => r.tot.rows[k] < 5); });
    await setQ({ m: 'skiprate', g: 'song', n: 8, k: [rare], o: false, t: 'month', v: 'lines' });
    const e2 = await Lq(async () => ({ why: (await import('/js/query.js')).queryPage.last.empty, b: [...document.querySelectorAll('#qNone button')].map(b => b.textContent) }));
    check('query.empty-rate', e2.why === 'rate' && e2.b.includes('Show by year'), JSON.stringify({ rare, ...e2 }));
    await setQ({ m: 'ms', g: 'artist', n: 8, k: [999999999], o: false, t: 'auto', v: 'bars' });
    const e3 = await Lq(async () => ({ why: (await import('/js/query.js')).queryPage.last.empty, k: window.__LHE.S.q.k }));
    check('query.empty-bad-ids', e3.why === 'none' && JSON.stringify(e3.k) === '[]', JSON.stringify(e3));
    // 16: a range with no plays keeps the query builder above the message
    await setQ({ m: 'ms', g: 'artist', n: 8, k: null, o: false, t: 'auto', v: 'bars' });
    await Lq(() => { window.__LHE.S.f.sets.platform = new Set([0]); window.__LHE.S.f.not.platform = new Set([0]); window.__LHE.schedule(); }); await settle(f);
    const e4 = await Lq(() => ({ row: !!document.querySelector('#qRow #qM'), inCard: !!document.querySelector('#qResult #qEmpty:not(.hide) .empty-state'), idx: window.__LHE.S.idx.length }));
    check('query.no-plays-keeps-builder', e4.idx > 0 || (e4.row && e4.inCard), JSON.stringify(e4));
    await Lq(() => { const L = window.__LHE; delete L.S.f.sets.platform; delete L.S.f.not.platform; L.schedule(); }); await settle(f);
    // 11: a daily axis over years names every year
    const t11 = await Lq(async () => { const core = await import('/js/core.js'), L = window.__LHE, bk = core.buckets(L.days(2021, 1, 1), L.days(2023, 12, 31), 'day'), lab = core.timeLabels(bk.list, 'day'); const shown = bk.list.map((_, i) => i).filter(i => lab.interval(i)).map(i => lab.formatter('', i)); return shown; });
    check('query.day-axis-years', ['2021', '2022', '2023'].every(y => t11.includes(y)) && t11.length <= 12, t11.join(','));
    // 20: the filter panel's counts are kept while it stays open
    const c20 = await Lq(async () => { const m = await import('/js/query.js'); m._query.valuesOf('platform'); const a = m._query.fcache().val; m._query.valuesOf('platform'); return a === m._query.fcache().val; });
    check('query.filter-panel-cached', c20);
    // 1: importing another export drops the last one's query (chosen ids, open panel)
    await setQ({ m: 'ms', g: 'artist', n: 8, k: [0, 1, 2, 3000, 5000], o: false, t: 'auto', v: 'bars' });
    await f.setInputFiles('#file2', FIX);
    await f.waitForFunction((n) => window.__LHE.S.v && window.__LHE.S.v.n !== n && !window.__LHE.S.pending, await Lq(() => window.__LHE.S.v.n), { timeout: 60000 }); await settle(f);
    await f.evaluate(() => window.__LHE.go('query')); await settle(f);
    const i1 = await Lq(() => ({ q: window.__LHE.S.q, dim: document.getElementById('app').classList.contains('dimmed'), canvas: !!document.querySelector('#qChart canvas') }));
    check('query.reimport-resets', i1.q.k === null && !i1.dim && i1.canvas && f.errors.length === 0, JSON.stringify({ ...i1, e: f.errors.slice(0, 2) }));
    check('query.regressions-no-errors', f.errors.length === 0, f.errors.slice(0, 3).join(' | '));
    await f.ctx.close();
  }
  // accessibility (axe) on the query page with its panel and table open
  {
    const axe = readFileSync(join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
    const a = await page();
    await load(a);
    await a.evaluate(() => window.__LHE.go('query')); await settle(a);
    await a.selectOption('#qN', 'pick'); await settle(a);
    await a.$eval('details.tbl[data-for="q-data"] summary', s => s.click());
    await a.addScriptTag({ content: axe }).catch(async () => { await a.evaluate(axe); });
    const res = await a.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] })).violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes.slice(0, 2).map(x => x.target.join(' ')) })));
    const serious = res.filter(v => v.impact === 'serious' || v.impact === 'critical');
    check('query.axe', serious.length === 0 ? (res.length ? 'warn' : true) : false, res.map(v => `${v.id}(${v.impact},${v.n}) ${v.sample.join(', ')}`).join('; ').slice(0, 500));
    await a.ctx.close();
  }
  // perf on the big export: one update of the query (the computation, and the whole page render)
  {
    if (!existsSync(BIG)) execFileSync('node', [join(ROOT, 'tools/make_fixture.mjs'), BIG, '--rows', '240000'], { stdio: 'inherit' });
    const b = await page();
    await load(b, BIG);
    await b.evaluate(() => window.__LHE.go('query')); await settle(b);
    const t = await b.evaluate(async () => {
      const m = await import('/js/query.js'), L = window.__LHE, out = {};
      const qs = { 'artist-month': { m: 'ms', g: 'artist', n: 10, k: null, o: true, t: 'month', v: 'bars' }, 'songs-distinct': { m: 'songs', g: 'platform', n: 10, k: null, o: true, t: 'week', v: 'lines' }, 'skiprate-heat': { m: 'skiprate', g: 'hour', n: 50, k: null, o: false, t: 'month', v: 'heat' }, 'song-top': { m: 'plays', g: 'song', n: 20, k: null, o: true, t: 'auto', v: 'top' } };
      for (const [name, q] of Object.entries(qs)) { L.S.q = q; const a = performance.now(); L.render(); out[name] = { all: performance.now() - a, compute: m.queryPage.last.ms }; }
      return out;
    });
    for (const [name, x] of Object.entries(t)) check(`query.perf.${name}`, x.compute < 150 ? true : x.compute < 300 ? 'warn' : false, `${x.compute.toFixed(0)} ms to compute, ${x.all.toFixed(0)} ms for the whole page`);
    check('query.perf.no-errors', b.errors.length === 0, b.errors.slice(0, 2).join(' | '));
    await b.ctx.close();
  }
}

const SUITE_FNS = { errors: async () => { await errorsSuite(); await storageBlocked(); }, data: dataSuite, math: mathSuite, invariants: invariantsSuite, flows: flowsSuite, layout: async () => { await layoutSuite(); await reachSuite(); }, a11y: a11ySuite, perf: perfSuite, colour: async () => { await colourSuite(); await colourPickSuite(); }, query: querySuite };
for (const s of SUITES) { try { await SUITE_FNS[s](); } catch (e) { check(`${s}.crashed`, false, e.message.split('\n')[0]); } }
await browser.close(); server.close();

const totals = checks.reduce((t, c) => { t[c.status] = (t[c.status] || 0) + 1; return t; }, {});
let commit = ''; try { commit = execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD']).toString().trim(); } catch { /* no git */ }
writeFileSync(join(OUT, 'summary.json'), JSON.stringify({ meta: { commit, suites: SUITES, seconds: Math.round((Date.now() - t0) / 1000) }, totals, checks }, null, 1));
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const shots = existsSync(SHOTS) ? (await import('node:fs')).readdirSync(SHOTS).filter(f => f.endsWith('.png')).sort() : [];
writeFileSync(join(OUT, 'index.html'), `<!doctype html><meta charset=utf-8><title>vt ${commit}</title><style>body{font:14px system-ui;margin:20px}td{padding:2px 8px;border-bottom:1px solid #ddd}.fail{color:#b00}.warn{color:#a60}img{width:360px;border:1px solid #ccc;margin:4px}</style>
<h1>Explorer checks ${esc(commit)}</h1><p>${esc(JSON.stringify(totals))}</p><table>${checks.filter(c => c.status !== 'pass').map(c => `<tr class=${c.status}><td>${c.status}<td>${esc(c.id)}<td>${esc(c.message)}`).join('')}</table>
<h2>Screens</h2>${shots.map(f => `<figure style="display:inline-block"><img src="shots/${f}" loading=lazy><figcaption>${f}</figcaption></figure>`).join('')}`);
console.log(`\nTOTALS ${Object.entries(totals).map(([k, v]) => `${k} ${v}`).join(', ')} in ${Math.round((Date.now() - t0) / 1000)} s (${commit})`);
process.exit(totals.fail ? 1 : 0);
