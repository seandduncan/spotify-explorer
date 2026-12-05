// Test suite for the explorer, modelled on krisha-mapper's tools/vt: it drives the real page in headless Chromium,
// offline, through real input, and prints one line per check plus a totals line. Exit 0 means nothing failed.
// It only ever uses the synthetic export from tools/make_fixture.mjs. Never point it at real listening data in CI.
//
//   node tools/vt/run.mjs [--suites errors,data,flows,layout,a11y,perf] [--chrome /path/to/chrome]
//
// Results: out/vt/summary.json, contact sheet out/vt/index.html, screenshots out/vt/shots/.
import http from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WEB = join(ROOT, 'web'), OUT = join(ROOT, 'out', 'vt'), SHOTS = join(OUT, 'shots');
mkdirSync(SHOTS, { recursive: true });
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const SUITES = opt('--suites', 'errors,data,flows,layout,a11y,perf').split(',');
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
  if (remember) await p.check('#remember');
  await p.setInputFiles('#file', file);
  await p.waitForFunction(() => window.__LHE?.S.idx && document.querySelectorAll('#l-artist li').length > 0, null, { timeout: 120000 });
  await p.waitForTimeout(300);
}
const settle = (p) => p.waitForTimeout(150);

// ---------- suite: errors ----------
async function errorsSuite() {
  const p = await page();
  await load(p);
  const steps = [
    ['top-artist', () => p.click('#l-artist li button')],
    ['metric-plays', () => p.click('#metric button[data-v=plays]')],
    ['taste-share', () => p.click('#tasteMode button[data-v=share]')],
    ['spectro-drag', async () => { const b = await p.locator('#spectrogram canvas').boundingBox(); await p.mouse.move(b.x + b.width * 0.3, b.y + 50); await p.mouse.down(); await p.mouse.move(b.x + b.width * 0.6, b.y + 60, { steps: 5 }); await p.mouse.up(); }],
    ['spectro-hover', async () => { const b = await p.locator('#spectrogram canvas').boundingBox(); for (let x = 0.05; x < 1; x += 0.15) await p.mouse.move(b.x + b.width * x, b.y + 80); }],
    ['week-click', async () => { const b = await p.locator('#week').boundingBox(); await p.mouse.click(b.x + b.width * 0.6, b.y + b.height * 0.5); }],
    ['clear', () => p.click('#chips .link')],
    ['taste-hover', async () => { const b = await p.locator('#taste').boundingBox(); for (let x = 0.1; x < 1; x += 0.2) await p.mouse.move(b.x + b.width * x, b.y + b.height * 0.8); }],
    ['treemap-hover-click', async () => { const b = await p.locator('#treemap').boundingBox(); await p.mouse.move(b.x + 60, b.y + 100); await p.mouse.click(b.x + 60, b.y + 100); await settle(p); await p.mouse.move(b.x + 80, b.y + 140); }],
    ['calendar-year', async () => { const o = await p.$$eval('#calYear option', os => os.map(x => x.value)); await p.selectOption('#calYear', o[o.length - 1]); }],
    ['pivot', async () => { await p.selectOption('#prow', 'hour'); await p.selectOption('#pcol', 'platform'); await p.check('#pshare'); }],
    ['tables', async () => { for (const d of await p.$$('details.tbl summary')) await d.click(); }],
    ['log-order', async () => { await p.click('#logorder button[data-v=long]'); await p.click('#logmore'); }],
    ['theme', () => p.click('#theme')],
    ['tz', () => p.selectOption('#tz', 'Asia/Tokyo')],
    ['kinds', async () => { await p.click('#kinds button:nth-child(2)'); await p.click('#kinds button:nth-child(3)'); }],
    ['preset-year', () => p.click('#presets button:nth-child(5)')],
    ['resize', async () => { await p.setViewportSize({ width: 800, height: 900 }); await p.waitForTimeout(400); await p.setViewportSize({ width: 1440, height: 900 }); }],
  ];
  for (const [name, fn] of steps) {
    const before = p.errors.length;
    try { await fn(); await settle(p); check(`errors.step.${name}`, p.errors.length === before, p.errors.slice(before).join(' | ')); }
    catch (e) { check(`errors.step.${name}`, false, e.message.split('\n')[0]); }
  }
  check('errors.no-outside-requests', p.outside.length === 0, p.outside.slice(0, 3).join(', '));
  check('errors.no-script-injection', !(await p.evaluate(() => window.__xss)), 'names with HTML must render as text');
  check('errors.csp-meta', await p.evaluate(() => /connect-src 'none'/.test(document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || '')));
  await p.ctx.close();

  // damaged settings
  const d = await page({ storage: { theme: 'neon', thr: 'abc', tz: 'Mars/Olympus', metric: '{' } });
  await load(d);
  check('errors.damaged-settings', d.errors.length === 0 && (await d.$eval('#tz', s => s.value)) === 'America/New_York', d.errors.join(' | '));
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
    await b.setInputFiles('#file', f); await b.waitForTimeout(800);
    const msg = (await b.textContent('#progress')).trim();
    check(`errors.bad-file.${name}`, b.errors.length === 0 && msg.length > 10 && !/undefined|TypeError|position \d/.test(msg) && !(await b.isVisible('#dash')), msg);
    await b.ctx.close();
  }
}

// ---------- suite: data (app engine vs an independent count in Node) ----------
function reference(rowsFile, tz = 'America/New_York', thr = 30000) {
  const { audio, video } = JSON.parse(readFileSync(rowsFile, 'utf8'));
  const seen = new Set(), rows = [];
  for (const r of [...audio, ...video]) {
    if (!r || !r.master_metadata_track_name) continue;
    const k = `${r.ts}|${r.spotify_track_uri}|${r.ms_played}`; if (seen.has(k)) continue; seen.add(k); rows.push(r);
  }
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', weekday: 'short', hour: 'numeric' });
  const DOWS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  let ms = 0, plays = 0; const years = {}, dh = new Array(168).fill(0), art = new Map();
  for (const r of rows) {
    ms += r.ms_played; if (r.ms_played >= thr) plays++;
    const start = Date.parse(r.ts) - Math.round(r.ms_played / 1000) * 1000;
    const p = Object.fromEntries(f.formatToParts(new Date(start)).map(x => [x.type, x.value]));
    years[p.year] = (years[p.year] || 0) + r.ms_played;
    if (r.ms_played >= thr) dh[DOWS.indexOf(p.weekday) * 24 + (+p.hour % 24)]++;
    art.set(r.master_metadata_album_artist_name, (art.get(r.master_metadata_album_artist_name) || 0) + r.ms_played);
  }
  return { rows: rows.length, ms, plays, years, dh, top: [...art].sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0]), artists: art.size };
}
async function dataSuite() {
  const p = await page();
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
  await p.selectOption('#tz', 'UTC'); await p.waitForTimeout(400);
  const utc = await p.evaluate(() => window.__LHE.stats());
  const refU = reference(FIX.replace(/\.zip$/, '.rows.json'), 'UTC');
  check('data.utc-weekday-hour', utc.dh.every((x, i) => x === refU.dh[i]) && utc.ms === ref.ms, '');
  await p.ctx.close();
}

// ---------- suite: flows ----------
async function flowsSuite() {
  const p = await page();
  await load(p, FIX, true);
  const name = await p.textContent('#l-artist li .n1');
  await p.click('#l-artist li button'); await settle(p);
  check('flows.filter-chip', (await p.textContent('#chips')).includes(name), name);
  check('flows.headline-follows-filter', (await p.textContent('#headline')).includes(name));
  const hash = await p.evaluate(() => location.hash);
  await p.reload(); await p.waitForFunction(() => window.__LHE?.S.idx, null, { timeout: 30000 }); await settle(p);
  check('flows.saved-and-restored', (await p.evaluate(() => location.hash)) === hash && (await p.textContent('#chips')).includes(name), hash);
  // keyboard on the hero: Tab to it, move, Enter zooms
  await p.click('#chips .link'); await settle(p);
  await p.focus('#spectrogram canvas'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('Enter'); await settle(p);
  check('flows.keyboard-zoom', (await p.evaluate(() => location.hash)).includes('from='), await p.evaluate(() => location.hash));
  check('flows.keyboard-announce', (await p.textContent('#announce')).length > 5);
  // search by keyboard finds a CJK name
  await p.click('#chips .link'); await settle(p);
  await p.fill('#q', '坂本'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await settle(p);
  check('flows.search-keyboard', (await p.textContent('#chips')).includes('坂本龍一'));
  // podcasts found by search switch their type on
  await p.click('#chips .link'); await p.fill('#q', 'night radio'); await p.keyboard.press('Enter'); await settle(p);
  check('flows.search-podcast', (await p.evaluate(() => window.__LHE.S.idx.length)) > 0, await p.textContent('#headline'));
  // heat table keyboard: one tab stop, arrows move, Enter filters
  await p.click('#chips .link'); await settle(p);
  const stops = await p.$$eval('#yearmonth td[tabindex="0"]', x => x.length);
  check('flows.heat-one-tab-stop', stops === 1, `${stops}`);
  // every table view has rows
  for (const d of await p.$$('details.tbl')) { await d.$eval('summary', s => s.click()); }
  await settle(p);
  const empty = await p.$$eval('details.tbl', ds => ds.filter(d => !d.querySelector('tbody tr')).map(d => d.dataset.for));
  check('flows.table-views', empty.length === 0, empty.join(', '));
  // forget clears storage and returns to the welcome screen
  await p.click('#forget'); await p.waitForSelector('#welcome:not(.hide)', { timeout: 15000 });
  await p.reload(); await p.waitForTimeout(800);
  check('flows.forget', await p.isVisible('#welcome'));
  // without Remember nothing is kept
  const q = await page(); await load(q, FIX, false); await q.reload(); await q.waitForTimeout(800);
  check('flows.not-saved-by-default', await q.isVisible('#welcome'));
  await q.ctx.close();
  await p.ctx.close();
}

// ---------- suite: layout (every viewport, both themes) ----------
const VIEWPORTS = { phone: [390, 844, true], small: [320, 640, true], tablet: [768, 1024, true], laptop: [1280, 800, false], desktop: [1440, 900, false], wide: [1920, 1080, false] };
async function layoutSuite() {
  for (const theme of ['dark', 'light']) for (const [vp, [w, h, touch]] of Object.entries(VIEWPORTS)) {
    const p = await page({ w, h, theme, touch });
    await p.goto(`${BASE}/?test`); await p.waitForSelector('#welcome:not(.hide)');
    if (theme === 'dark') await p.screenshot({ path: join(SHOTS, `welcome-${vp}-${theme}.png`), fullPage: true });
    await load(p);
    await p.screenshot({ path: join(SHOTS, `dash-${vp}-${theme}.png`), fullPage: true });
    const r = await p.evaluate(({ touch }) => {
      const out = { overflow: document.scrollingElement.scrollWidth - innerWidth, small: [], tiny: [], outside: [], overlap: [] };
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
      const hdr = [...document.querySelectorAll('.top .brand, .top .tools > *')].filter(vis).map(e => [e, e.getBoundingClientRect()]);
      for (let i = 0; i < hdr.length; i++) for (let j = i + 1; j < hdr.length; j++) { const a = hdr[i][1], b = hdr[j][1]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.overlap.push(`${name(hdr[i][0])} / ${name(hdr[j][0])}`); }
      return out;
    }, { touch });
    const id = `${vp}.${theme}`;
    check(`layout.no-sideways-scroll.${id}`, r.overflow <= 0, `${r.overflow}px too wide`);
    check(`layout.targets.${id}`, r.small.length === 0 ? true : r.small.every(s => /x(4[0-3])$/.test(s)) ? 'warn' : false, r.small.slice(0, 4).join('; ') + (r.small.length > 4 ? ` (+${r.small.length - 4})` : ''));
    check(`layout.text-12px.${id}`, r.tiny.length === 0, r.tiny.slice(0, 3).join('; '));
    check(`layout.inside.${id}`, r.outside.length === 0, r.outside.slice(0, 3).join('; '));
    check(`layout.header-overlap.${id}`, r.overlap.length === 0, r.overlap.slice(0, 2).join('; '));
    check(`layout.errors.${id}`, p.errors.length === 0, p.errors.slice(0, 2).join(' | '));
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
    await p.addScriptTag({ content: axe }).catch(async () => { await p.evaluate(axe); });
    const res = await p.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] })).violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes.slice(0, 2).map(x => x.target.join(' ')) })));
    const serious = res.filter(v => v.impact === 'serious' || v.impact === 'critical');
    check(`a11y.axe.${vp}.${theme}`, serious.length === 0 ? (res.length ? 'warn' : true) : false, res.map(v => `${v.id}(${v.impact},${v.n}) ${v.sample.join(', ')}`).join('; ').slice(0, 500));
    await p.ctx.close();
  }
}

// ---------- suite: perf ----------
async function perfSuite() {
  const p = await page();
  const s = Date.now(); await load(p, BIG); const imp = Date.now() - s;
  const n = await p.evaluate(() => window.__LHE.S.v.n);
  check('perf.import-240k', imp < 20000, `${(imp / 1000).toFixed(1)} s for ${n.toLocaleString()} streams`);
  const times = await p.evaluate(() => { const t = []; for (let i = 0; i < 5; i++) { const a = performance.now(); window.__LHE.render(); t.push(performance.now() - a); } return t.sort((x, y) => x - y); });
  check('perf.render-median', times[2] < 700 ? true : times[2] < 1200 ? 'warn' : false, `${times[2].toFixed(0)} ms (all: ${times.map(x => x.toFixed(0)).join(', ')})`);
  const f = await p.evaluate(() => { const a = performance.now(); document.querySelector('#l-artist li button').click(); return performance.now() - a; });
  check('perf.filter-click', f < 700 ? true : f < 1200 ? 'warn' : false, `${f.toFixed(0)} ms`);
  const mem = await p.evaluate(() => performance.memory ? performance.memory.usedJSHeapSize / 1e6 : 0);
  check('perf.memory', mem < 600 ? true : 'warn', `${mem.toFixed(0)} MB heap`);
  await p.ctx.close();
}

const SUITE_FNS = { errors: errorsSuite, data: dataSuite, flows: flowsSuite, layout: layoutSuite, a11y: a11ySuite, perf: perfSuite };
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
