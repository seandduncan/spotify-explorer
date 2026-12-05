import { loadDataset, saveDataset, clearDataset } from './store.js';
import { derive, mask, groupBy, ranked, summary, emptyFilters, civil, daysFrom, fmtDay, isoDay, parseIso, DOW, MONTHS, KIND_NAMES, hourName } from './data.js';
import { el, tip, tapGate, heatmap, barList, dataTable, fmtInt, compact, fmtDuration } from './charts.js';
import { spectrogram } from './spectrogram.js';
import { parseList, matchList, rankings, compare, cutoffLabel } from './wrapped.js';
import { echarts, chart, resizeAll, tipHtml, esc, palette, ramp, TEST } from './viz.js';

const $ = (id) => document.getElementById(id);
const FALLBACK_TZ = 'America/New_York';
const DEFAULT_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || FALLBACK_TZ; } catch { return FALLBACK_TZ; } })();
const store = {
  get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage off */ } },
};
let searchIndex = null;
const S = {
  ds: null, v: null, f: emptyFilters(), idx: null, saved: false,
  metric: store.get('metric', 'ms') === 'plays' ? 'plays' : 'ms',
  thr: [0, 30000, 60000, 120000].includes(+store.get('thr', 30000)) ? +store.get('thr', 30000) : 30000,
  tz: store.get('tz', DEFAULT_TZ),
  listN: { artist: 10, album: 10, song: 10 }, tasteMode: 'abs', calYear: null,
  logOrder: 'new', logN: 50, tables: {}, colorOf: new Map(),
};
try { S.tz = new Intl.DateTimeFormat('en-US', { timeZone: S.tz }).resolvedOptions().timeZone; } catch { S.tz = DEFAULT_TZ; }

// ---------- theme ----------
function setTheme(t) { document.documentElement.dataset.theme = t; $('theme').textContent = t === 'dark' ? 'Light mode' : 'Dark mode'; }
setTheme(['dark', 'light'].includes(store.get('theme')) ? store.get('theme') : (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
$('theme').onclick = () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(t); store.set('theme', t); if (S.v) render();
};

// ---------- controls ----------
function seg(host, options, current, onPick) {
  host.replaceChildren(...options.map(([v, label]) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(v === current), 'data-fk': `${host.id}:${v}` }, label);
    b.onclick = () => onPick(v);
    return b;
  }));
}
function wireSeg(host, get, set) {
  host.querySelectorAll('button').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.v === get()));
    b.onclick = () => { set(b.dataset.v); host.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); };
  });
}
wireSeg($('metric'), () => S.metric, (v) => { S.metric = v; store.set('metric', v); render({ announce: true }); });
wireSeg($('logorder'), () => S.logOrder, (v) => { S.logOrder = v; S.logN = 50; renderLog(); });
wireSeg($('tasteMode'), () => S.tasteMode, (v) => { S.tasteMode = v; renderTaste(); });
$('thr').value = String(S.thr);
$('thr').onchange = () => { S.thr = +$('thr').value; store.set('thr', S.thr); render({ announce: true }); };

const zones = (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [DEFAULT_TZ]);
for (const z of [S.tz, FALLBACK_TZ, 'UTC']) if (!zones.includes(z)) zones.unshift(z);
$('tz').replaceChildren(...zones.map(z => el('option', { value: z }, z.replace(/_/g, ' '))));
$('tz').value = S.tz;
$('tz').onchange = () => { S.tz = $('tz').value; store.set('tz', S.tz); busy('Recomputing local times…'); setTimeout(() => { setView(derive(S.ds, S.tz)); busy(); render({ announce: true }); }, 20); };

for (const b of document.querySelectorAll('button.more')) {
  b.onclick = () => {
    const k = b.dataset.list; const open = S.listN[k] === 10;
    S.listN[k] = open ? 50 : 10; b.textContent = open ? 'Show 10' : 'Show 50'; b.setAttribute('aria-expanded', String(open)); renderTop(k);
  };
}
$('calYear').onchange = () => { S.calYear = +$('calYear').value; renderCalendar(); };

const PIVOT_ROWS = ['artist', 'album', 'song', 'year', 'month', 'dow', 'hour', 'platform', 'device', 'country', 'rend', 'rstart'];
const PIVOT_COLS = ['year', 'month', 'dow', 'hour', 'platform', 'shuffle'];
const LABELS = { artist: 'Artist', album: 'Album', song: 'Song', platform: 'Platform', device: 'Device', country: 'Country', rend: 'How it ended', rstart: 'How it started', year: 'Year', month: 'Month of year', dow: 'Day of week', hour: 'Hour of day', shuffle: 'Shuffle' };
$('prow').replaceChildren(...PIVOT_ROWS.map(k => el('option', { value: k }, LABELS[k])));
$('pcol').replaceChildren(...PIVOT_COLS.map(k => el('option', { value: k }, LABELS[k])));
$('prow').value = 'artist'; $('pcol').value = 'year';
for (const id of ['prow', 'pcol', 'pn', 'pshare']) $(id).onchange = () => renderPivot();

// Table views render only when opened.
for (const d of document.querySelectorAll('details.tbl')) d.addEventListener('toggle', () => { if (d.open) fillTable(d); });
function fillTable(d) { let t = S.tables[d.dataset.for]; if (typeof t === 'function') t = S.tables[d.dataset.for] = t(); if (t) dataTable(d.querySelector('.tbl-body'), t, d.dataset.for); }
function setTable(key, t) { S.tables[key] = t; const d = document.querySelector(`details.tbl[data-for="${key}"]`); if (d?.open) fillTable(d); }

// ---------- import ----------
function busy(msg) { $('busy').textContent = msg || ''; $('busy').classList.toggle('hide', !msg); }
let worker = null;
function importFiles(files) {
  if (!files || !files.length) return;
  worker?.terminate();
  const w = worker = new Worker(new URL('./ingest-worker.js', import.meta.url), { type: 'module' });
  const step = (m) => { $('progress').textContent = m; busy(m); };
  const fail = (msg) => {
    w.terminate();
    if (worker === w) worker = null;
    if (S.ds) { busy(msg); setTimeout(() => { if ($('busy').textContent === msg) busy(); }, 15000); } else { busy(); $('progress').textContent = msg; $('welcome').classList.remove('hide'); }
  };
  step('Reading your export…');
  w.onmessage = async (e) => {
    const m = e.data;
    if (worker !== w) return;
    if (m.type === 'progress') step(m.msg);
    else if (m.type === 'error') fail(m.msg);
    else if (m.type === 'done') {
      w.terminate(); worker = null;
      const keep = S.ds ? S.saved : $('remember').checked;
      if (keep) await remember(m.data); else { await clearDataset().catch(() => {}); S.saved = false; }
      const replacing = !!S.ds;
      if (worker) return; // a newer import started while this one was saving
      if (replacing) history.replaceState(null, '', location.pathname + location.search); // a different export: old filters don't apply
      start(m.data, true);
    }
  };
  w.onerror = (e) => { e.preventDefault(); fail('That file could not be read. Choose the my_spotify_data.zip export, or the JSON files inside it.'); };
  w.postMessage({ files: [...files] });
}
$('file').onchange = (e) => importFiles(e.target.files);
$('file2').onchange = (e) => { importFiles(e.target.files); e.target.value = ''; };
$('importBtn').onclick = () => $('file2').click();
const drop = $('drop');
for (const t of ['dragenter', 'dragover']) drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.remove('over'); importFiles(e.dataTransfer.files); });
// A file dropped anywhere else is imported too, instead of the browser leaving the page to open it.
addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); importFiles(e.dataTransfer.files); } });
async function remember(ds) {
  busy(`Saving ${fmtInt(ds.n)} plays in this browser…`);
  try { await saveDataset(ds); S.saved = true; } catch (err) { S.saved = false; console.warn('Could not save dataset', err); }
  busy(); footer();
}
function footer() {
  $('savednote').textContent = S.saved
    ? 'Your listening history is saved in this browser only. It has never been uploaded.'
    : 'Your listening history lives only in this tab. Nothing was uploaded or saved, and closing the tab clears it.';
  $('forget').classList.toggle('hide', !S.saved); $('saveNow').classList.toggle('hide', !!S.saved);
}
$('saveNow').onclick = async () => { await remember(S.ds); if (S.saved) { $('forget').focus(); say('Saved in this browser.'); } };
$('forget').onclick = async () => {
  const b = $('forget');
  if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Press again to remove it from this browser'; say('Press again to remove your listening history from this browser.'); setTimeout(() => { delete b.dataset.armed; b.textContent = 'Remove it from this browser'; }, 5000); return; }
  await clearDataset(); S.saved = false; try { sessionStorage.setItem('removed', '1'); } catch { /* storage off */ }
  history.replaceState(null, '', location.pathname); location.reload();
};

// A short id for a dataset, kept in the URL so a link (or Back) from one export is never applied to another.
const dsId = (ds) => { let h = 2166136261 >>> 0; for (const x of [ds.n, ds.cols.end[0], ds.cols.end[ds.n - 1], ds.dims.artists.length, ds.dims.songs.length]) { h ^= x >>> 0; h = Math.imul(h, 16777619) >>> 0; } return h.toString(36).slice(0, 5); };
function start(ds, fresh = false) {
  S.ds = ds; S.id = dsId(ds); S.w = null; searchIndex = null; S.colorOf.clear(); footer(); busy('Working out local times…');
  setTimeout(() => {
    S.v = derive(ds, S.tz);
    readHash(); setView(S.v);
    document.body.classList.add('loaded');
    const wasHidden = $('dash').classList.contains('hide');
    $('welcome').classList.add('hide'); $('dash').classList.remove('hide');
    busy(); render({ quiet: true });
    if (fresh || wasHidden) afterRender(() => { $('headline').focus({ preventScroll: true }); say(`Loaded. ${$('headline').textContent} ${$('subline').textContent}`); });
  }, 20);
}

// ---------- filter state <-> URL ----------
function writeHash() {
  const f = S.f, o = {};
  if (f.from != null) o.from = isoDay(f.from);
  if (f.to != null) o.to = isoDay(f.to);
  const k = [...f.kinds].sort().join(''); if (k !== '0') o.k = k;
  for (const [d, set] of Object.entries(f.sets)) if (set.size) o[d] = [...set].join('.');
  if (Object.keys(o).some(k => f.sets[k])) o.d = S.id;
  const h = new URLSearchParams(o).toString();
  const url = h ? `#${h}` : location.pathname + location.search;
  if ((location.hash || '') === (h ? `#${h}` : '')) return;
  if (S.push) history.pushState(null, '', url); else history.replaceState(null, '', url);
}
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1)); const f = emptyFilters();
  const sameData = !p.has('d') || p.get('d') === S.id; // name filters from another export would point at the wrong names
  for (const [key, val] of p) {
    if (key === 'from') f.from = parseIso(val);
    else if (key === 'to') f.to = parseIso(val);
    else if (key === 'k') f.kinds = new Set([...val].map(Number).filter(x => x >= 0 && x < 3));
    else if (sameData && Object.hasOwn(S.v.dims, key) && key !== 'kind') f.sets[key] = new Set(val.split('.').filter(x => /^\d+$/.test(x)).map(Number).filter(x => x < S.v.dims[key].size));
  }
  if (!f.kinds.size) f.kinds.add(0);
  if (f.from != null && f.to != null && f.from > f.to) [f.from, f.to] = [f.to, f.from];
  if (f.from != null && f.from <= S.v.minDay) f.from = null;
  if (f.to != null && f.to >= S.v.maxDay) f.to = null;
  if ((f.from != null && f.from > S.v.maxDay) || (f.to != null && f.to < S.v.minDay)) { f.from = null; f.to = null; }
  S.f = f;
}
addEventListener('hashchange', () => { if (S.v) { readHash(); render({ quiet: true }); } });
addEventListener('popstate', () => { if (S.v) { readHash(); render({ quiet: true, announce: true }); } });

function toggle(dim, key, only = false) {
  const set = S.f.sets[dim] || (S.f.sets[dim] = new Set());
  if (set.has(key)) set.delete(key); else { if (only) set.clear(); set.add(key); }
  render();
}
function setRange(a, b) {
  if (a != null && b != null && a > b) [a, b] = [b, a];
  if (a != null && S.v && a > S.v.maxDay) a = S.v.maxDay;
  if (b != null && S.v && b < S.v.minDay) b = S.v.minDay;
  if (a != null && S.v && a <= S.v.minDay) a = null;
  if (b != null && S.v && b >= S.v.maxDay) b = null;
  if ((a != null && a > S.v.maxDay) || (b != null && b < S.v.minDay)) return;
  S.f.from = a; S.f.to = b; render();
}

// Swap in a new derived view (new export or time zone) and refresh what depends on it right away,
// so nothing reads the old export's rows before the next render.
function setView(v) { S.v = v; S.idx = mask(v, S.f); gcache.clear(); S.span = span(); }

// ---------- formatting ----------
const isPlays = () => S.metric === 'plays';
const valOf = (ms, plays) => (isPlays() ? plays : ms);
const valText = (ms, plays) => (isPlays() ? `${fmtInt(plays)} ${plays === 1 ? 'play' : 'plays'}` : fmtDuration(ms));
const playsLabel = (n = 2) => (S.thr ? `${n === 1 ? 'play' : 'plays'} of ${S.thr / 1000}s or more` : n === 1 ? 'play' : 'plays');
const tipFor = (title, ms, plays, extra = []) => [[title], [fmtDuration(ms), 'listened'], [fmtInt(plays), playsLabel()], ...extra];
const axisVal = (x) => (isPlays() ? compact(x) : x >= 3.6e6 ? `${compact(x / 3.6e6)} h` : `${Math.round(x / 60000)} min`);
const shortVal = (x) => (isPlays() ? compact(x) : x >= 3.6e6 * 10 ? `${compact(x / 3.6e6)}h` : x >= 3.6e6 ? `${(x / 3.6e6).toFixed(1)}h` : x >= 60000 ? `${Math.round(x / 60000)}m` : x > 0 ? '<1m' : '0');

// Range actually covered: explicit filter or the data under the filters.
function span() {
  const v = S.v, idx = S.idx;
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < idx.length; j++) { const d = v.day[idx[j]]; if (d < lo) lo = d; if (d > hi) hi = d; }
  if (!idx.length) { lo = v.minDay; hi = v.maxDay; }
  const a = Math.max(v.minDay, S.f.from ?? lo), b = Math.min(v.maxDay, S.f.to ?? hi);
  return a <= b ? [a, b] : [v.minDay, v.maxDay];
}

// ---------- render ----------
// Every user action goes through render(): it shows the click registered at once (the page dims), records the
// change in history so Back undoes it, keeps keyboard focus on the same item, and says what changed.
let gen = 0, frame = 0, timer = 0, lastFilters = null, waiters = [];
function filterKey() { return JSON.stringify([S.f.from, S.f.to, [...S.f.kinds].sort(), Object.entries(S.f.sets).filter(([, x]) => x.size).map(([k, x]) => [k, [...x].sort()])]); }
// Runs fn once the scheduled render (if any) has finished.
function afterRender(fn) { if (S.pending) waiters.push(fn); else fn(); }
function render(opts = {}) {
  if (!S.v) return;
  S.pending = true;
  $('dash').classList.add('dimmed');
  const ae = document.activeElement;
  const fk = ae?.dataset?.fk || (ae?.closest?.('#chips') ? 'chips' : ae?.closest?.('.search') ? 'q' : null);
  const my = ++gen;
  cancelAnimationFrame(frame); clearTimeout(timer);
  frame = requestAnimationFrame(() => { timer = setTimeout(() => {
    if (my !== gen) return; // a newer render was asked for; it will do the work
    const before = lastFilters;
    S.push = !opts.quiet && before != null;
    renderNow();
    S.push = false;
    $('dash').classList.remove('dimmed');
    S.pending = false;
    const now = filterKey();
    if (opts.announce && (opts.quiet || before === now)) say(`${$('headline').textContent} ${$('subline').textContent}`);
    else if (!opts.quiet && before != null && before !== now) {
      const s = summary(S.v, S.idx, S.thr);
      say(S.idx.length ? `${$('headline').textContent} ${fmtInt(s.rows)} streams.` : 'Nothing matches these filters.');
    }
    if (fk && (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected)) {
      let t = fk === 'chips' ? ($('chips').querySelector('button') || $('q')) : fk === 'q' ? $('q') : document.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
      if (!t) { // the item is gone: stay in the same component if possible
        const host = fk.startsWith('tbl:') ? document.querySelector(`details.tbl[data-for="${CSS.escape(fk.split(':')[1])}"] .tbl-body`) : document.getElementById(fk.split(':')[0]);
        t = host?.querySelector('[tabindex="0"], button') || host?.closest('section')?.querySelector('h2') || $('headline');
        if (t.tabIndex < 0 && !t.matches('button, [tabindex]')) t.tabIndex = -1;
      }
      const heat = t.closest?.('table.heat');
      if (heat) heat.querySelectorAll('[tabindex="0"]').forEach(x => { if (x !== t) x.tabIndex = -1; });
      if (t.tabIndex < 0 && t.id !== 'headline' && !t.matches('h2')) t.tabIndex = 0;
      t.focus({ preventScroll: true });
    }
    const w = waiters; waiters = []; for (const fn of w) fn();
  }, 0); });
}
function say(msg) { $('announce').textContent = ''; setTimeout(() => { $('announce').textContent = msg; }, 30); }
// Totals per dimension, computed once per render and shared by the lists, charts and pivot.
const gcache = new Map();
function totals(dk) {
  const key = `${dk}|${S.thr}`;
  let g = gcache.get(key);
  if (!g) { const d = S.v.dims[dk]; g = groupBy(S.v, S.idx, d.col, d.size, S.thr); gcache.set(key, g); }
  return g;
}
function renderNow() {
  const v = S.v; if (!v) return;
  S.idx = mask(v, S.f); gcache.clear();
  S.span = span();
  writeHash();
  lastFilters = filterKey();
  renderFilters(); renderHero(); renderSpectrogram(); renderLabels();
  for (const k of ['artist', 'album', 'song']) renderTop(k);
  renderTaste(); renderWeek(); renderCalendar(); renderYearMonth(); renderDiscover(); renderTreemap(); renderWrapped(); renderPivot(); renderHabits();
  S.logN = 50; renderLog();
}

// Podcasts and audiobooks have shows and episodes, not artists and songs.
function words() {
  const k = S.f.kinds, only = k.size === 1 ? [...k][0] : 0;
  return only === 1 ? { who: 'show', whos: 'shows', what: 'Episodes', h: 'What you listened to' }
    : only === 2 ? { who: 'book', whos: 'books', what: 'Chapters', h: 'What you listened to' }
    : { who: 'artist', whos: 'artists', what: 'Songs', h: 'Who you listened to' };
}
function renderLabels() {
  const w = words(), music = w.who === 'artist';
  $('h-top').textContent = w.h; $('t-artist').textContent = music ? 'Artists' : w.whos[0].toUpperCase() + w.whos.slice(1); $('t-song').textContent = w.what;
  $('albumcol').classList.toggle('hide', !music); // a show's "album" is the show itself
  $('tasteHint').textContent = `Your eight most-listened ${w.whos} in this selection, stacked over time. Share shows their part of all your listening in each period. ${matchMedia('(pointer: coarse)').matches ? 'Tap a band to read it, tap again' : 'Click a band'} to filter by that ${w.who}.`;
}
function renderFilters() {
  const v = S.v, f = S.f;
  const years = []; for (let y = v.y1; y >= v.y0; y--) years.push([`y${y}`, String(y)]);
  let cur = f.from == null && f.to == null ? 'all' : '';
  if (f.from != null || f.to != null) {
    const from = f.from ?? v.minDay, to = f.to ?? v.maxDay, c = civil(from), y = civil(to).y;
    if (c.y === y && Math.max(v.minDay, daysFrom(y, 1, 1)) === from && Math.min(v.maxDay, daysFrom(y, 12, 31)) === to) cur = `y${y}`;
  }
  if (f.to == null && f.from === v.maxDay - 364) cur = '365';
  if (f.to == null && f.from === v.maxDay - 89) cur = '90';
  seg($('presets'), [['all', 'All time'], ['365', 'Last 12 months'], ['90', 'Last 90 days'], ...years], cur, (p) => {
    if (p === 'all') setRange(null, null);
    else if (p[0] === 'y') { const y = +p.slice(1); setRange(daysFrom(y, 1, 1), daysFrom(y, 12, 31)); }
    else setRange(v.maxDay - +p + 1, null);
  });
  for (const [id, x] of [['from', f.from], ['to', f.to]]) if (document.activeElement !== $(id)) $(id).value = x != null ? isoDay(x) : '';
  $('from').min = $('to').min = isoDay(v.minDay); $('from').max = $('to').max = isoDay(v.maxDay);
  // Chrome fires change on every keystroke while a date is typed (year 0002, 0020…), so wait for a plausible date.
  const okDay = (x) => x != null && x >= daysFrom(civil(v.minDay).y, 1, 1) && x <= daysFrom(civil(v.maxDay).y, 12, 31);
  $('from').onchange = () => { const x = parseIso($('from').value); if (okDay(x)) setRange(x, f.to); else if (!$('from').value) setRange(null, f.to); };
  $('to').onchange = () => { const x = parseIso($('to').value); if (okDay(x)) setRange(f.from, x); else if (!$('to').value) setRange(f.from, null); };
  $('kinds').replaceChildren(...KIND_NAMES.map((name, k) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(f.kinds.has(k)), 'data-fk': `kinds:${k}` }, name);
    b.onclick = () => { if (f.kinds.has(k)) { if (f.kinds.size > 1) f.kinds.delete(k); else { say('At least one type stays on.'); return; } } else f.kinds.add(k); render(); };
    return b;
  }));
  const chips = [];
  if (f.from != null || f.to != null) chips.push([`${fmtDay(f.from ?? v.minDay)} to ${fmtDay(f.to ?? v.maxDay)}`, () => setRange(null, null)]);
  for (const [d, set] of Object.entries(f.sets)) for (const k of set) {
    const dim = v.dims[d]; if (!dim) continue;
    chips.push([`${dim.label}: ${dim.full ? dim.full(k) : dim.name(k)}`, () => { set.delete(k); render(); }]);
  }
  const host = $('chips');
  host.replaceChildren(...chips.map(([text, off]) => {
    const b = el('button', { type: 'button', class: 'chip', title: text, 'aria-label': `Remove filter ${text}` });
    b.append(el('span', {}, text), el('span', { class: 'x', 'aria-hidden': 'true' }, '×'));
    b.onclick = off; return b;
  }));
  if (chips.length) { const c = el('button', { type: 'button', class: 'link' }, 'Clear all filters'); c.onclick = () => { const k = f.kinds; S.f = emptyFilters(); S.f.kinds = k; render(); }; host.append(c); }
  else host.append(el('span', { class: 'hint' }, 'Click any name, bar, band or cell below to filter by it. Filters stack.'));
}

function subject() {
  const v = S.v, f = S.f;
  const one = (d) => { const s = f.sets[d]; return s && s.size === 1 ? [...s][0] : null; };
  const others = Object.entries(f.sets).filter(([, s]) => s.size).length;
  if (others === 1) {
    if (one('artist') != null) return v.dims.artist.name(one('artist'));
    if (one('album') != null) return v.dims.album.full(one('album'));
    if (one('song') != null) return v.dims.song.name(one('song'));
  }
  const kinds = [...f.kinds].sort().map(k => ['music', 'podcasts', 'audiobooks'][k]);
  const what = kinds.length === 1 ? kinds[0] : kinds.length === 2 ? `${kinds[0]} and ${kinds[1]}` : 'music, podcasts and audiobooks';
  return others ? `${what} matching your filters` : what;
}
const monthYear = (d) => { const c = civil(d); return `${MONTHS[c.m - 1]} ${c.y}`; };
const longDay = (d) => new Date(Date.UTC(1970, 0, 1 + d)).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function renderHero() {
  const v = S.v, idx = S.idx, s = summary(v, idx, S.thr);
  const [a, b] = S.span;
  const hours = s.ms / 3.6e6;
  const amount = isPlays() ? `${fmtInt(s.plays)} ${s.plays === 1 ? 'play' : 'plays'}` : hours >= 10 ? `${fmtInt(hours)} hours` : hours >= 1 ? `${hours.toFixed(1)} hours` : `${fmtInt(s.ms / 60000)} minutes`;
  // Name the range as precisely as it was picked: a day, a run of days, or months.
  const ca = civil(a), cb = civil(b), long = b - a > 62;
  const wholeYear = ca.y === cb.y && (a === daysFrom(ca.y, 1, 1) || a === v.minDay) && (b === daysFrom(ca.y, 12, 31) || b === v.maxDay) && S.f.from != null;
  const range = a === b ? `on ${longDay(a)}` : wholeYear ? `in ${ca.y}` : !long ? (ca.y === cb.y ? `${MONTHS[ca.m - 1]} ${ca.d} to ${MONTHS[cb.m - 1]} ${cb.d}, ${cb.y}` : `${fmtDay(a)} to ${fmtDay(b)}`)
    : monthYear(a) === monthYear(b) ? monthYear(a) : `${monthYear(a)} to ${monthYear(b)}`;
  $('headline').textContent = idx.length ? `${amount} of ${subject()}${a === b || wholeYear ? ' ' : ', '}${range}.` : 'Nothing matches these filters.';
  const song1 = S.f.sets.song?.size === 1 && Object.values(S.f.sets).filter(x => x.size).length === 1 ? [...S.f.sets.song][0] : null;
  // per-day totals for streak and busiest day
  const per = new Map(), perPl = new Map();
  for (let j = 0; j < idx.length; j++) { const i = idx[j]; per.set(v.day[i], (per.get(v.day[i]) || 0) + v.ms[i]); if (v.ms[i] >= S.thr) perPl.set(v.day[i], (perPl.get(v.day[i]) || 0) + 1); }
  let best = null, bestMs = 0, bestVal = -1, streak = 0, run = 0, prev = null, sEnd = null;
  for (const d of [...per.keys()].sort((x, y) => x - y)) {
    const ms = per.get(d), val = isPlays() ? (perPl.get(d) || 0) : ms; if (val > bestVal) { bestVal = val; bestMs = ms; best = d; }
    run = prev != null && d === prev + 1 ? run + 1 : 1; prev = d;
    if (run > streak) { streak = run; sEnd = d; }
  }
  const days = b - a + 1;
  $('subline').textContent = idx.length
    ? `${song1 != null ? `By ${v.dims.song.sub(song1)}. ` : ''}${isPlays() ? fmtDuration(s.ms) + ' listened' : fmtInt(s.plays) + ' ' + playsLabel(s.plays)}${days > 1 ? ` across ${fmtInt(s.days)} of ${fmtInt(days)} days.${s.days > 1 ? ` On a day you listened, it came to ${fmtDuration(s.ms / s.days)}.` : ''}` : '.'}`
    : 'Remove a filter or widen the dates.';
  const pod = S.f.kinds.size === 1 && S.f.kinds.has(1), book = S.f.kinds.size === 1 && S.f.kinds.has(2);
  const stats = [
    [pod ? 'Shows' : book ? 'Books' : 'Artists', fmtInt(s.artists), pod || book ? '' : `${fmtInt(s.albums)} ${s.albums === 1 ? 'album' : 'albums'}`],
    s.songs === 1 ? ['Plays', fmtInt(s.plays), playsLabel()] : [pod ? 'Episodes' : book ? 'Chapters' : 'Songs', fmtInt(s.songs), s.songs ? `${(s.plays / s.songs).toFixed(1)} plays each on average` : ''],
    ['Skipped', s.rows ? `${Math.round((s.skips / s.rows) * 100)}%` : '–', 'of streams skipped by you or Spotify'],
    ...(days < 7 ? [] : [['Longest streak', streak ? `${fmtInt(streak)} ${streak === 1 ? 'day' : 'days'}` : '–', streak > 1 ? `ending ${fmtDay(sEnd)}` : ''],
    ['Biggest day', best != null ? (isPlays() ? `${fmtInt(bestVal)} ${bestVal === 1 ? 'play' : 'plays'}` : fmtDuration(bestMs)) : '–', best != null ? fmtDay(best) : '']]),
  ];
  $('stats').replaceChildren(...stats.map(([t, d, sub]) => {
    const div = el('div'); const dd = el('dd', {}, d); if (sub) dd.append(el('small', {}, sub));
    div.append(el('dt', {}, t), dd); return div;
  }));
}

function renderSpectrogram() {
  const [a, b] = S.span;
  const t = spectrogram($('spectrogram'), {
    v: S.v, idx: S.idx, a, b, metric: S.metric, thr: S.thr, fmtValue: shortVal,
    onRange: (x, y) => setRange(Math.max(x, S.v.minDay), Math.min(y, S.v.maxDay)),
    onHour: (h) => toggle('hour', h), tip, tipLines: tipFor,
    announce: (msg) => { $('announce').textContent = msg; },
    onLayout: ({ perCol, height, cap }) => {
      $('speccap').textContent = `${isPlays() ? `${fmtInt(cap)} ${cap === 1 ? 'play' : 'plays'}` : fmtDuration(cap)} or more in an hour`;
      const n = Math.round(perCol);
      $('spechint').textContent = `Each column is ${n > 1 ? `${n} days` : 'a day'} and each row an hour, in ${S.tz.replace(/_/g, ' ')} time. Stronger color means more listening; the bars underneath are each column's total. Drag across to zoom in. Tap or hover to read a value.`;
      $('spectrogram').style.minHeight = `${height}px`;
    },
  });
  setTable('spectrogram', t);
}

// ---- top lists with per-year sparklines ----
function listItems(dimKey, limit) {
  const v = S.v, d = v.dims[dimKey];
  const g = totals(dimKey);
  const keys = ranked(g, S.metric, d.ordered ? d.from : 0).slice(0, limit);
  const set = S.f.sets[dimKey];
  return { g, keys, items: keys.map(k => ({
    key: k, name: d.name(k), sub: d.sub ? d.sub(k) : null,
    value: valOf(g.ms[k], g.plays[k]), valueText: valText(g.ms[k], g.plays[k]),
    ms: g.ms[k], plays: g.plays[k], active: !!set && set.has(k),
  })) };
}
function sparks(dimKey, keys) {
  const v = S.v, d = v.dims[dimKey], ny = v.y1 - v.y0 + 1;
  const pos = new Map(keys.map((k, i) => [k, i]));
  const out = keys.map(() => new Float64Array(ny));
  const col = d.col, idx = S.idx, thr = S.thr, plays = isPlays();
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], p = pos.get(col[i]); if (p === undefined) continue;
    out[p][v.year[i] - v.y0] += plays ? (v.ms[i] >= thr ? 1 : 0) : v.ms[i];
  }
  return out.map(a => [...a]);
}
const peakYear = (sp) => { let m = 0; sp.forEach((x, i) => { if (x > sp[m]) m = i; }); return String(S.v.y0 + m); };
function renderTop(dimKey) {
  const d = S.v.dims[dimKey];
  const { items, keys } = listItems(dimKey, S.listN[dimKey]);
  const [a, b] = S.span, sp = b - a > 366 ? sparks(dimKey, keys) : null;
  items.forEach((it, i) => { it.spark = sp ? sp[i] : null; if (it.spark) it.note = `peak year ${peakYear(it.spark)}`; });
  barList($(`l-${dimKey}`), {
    items, onPick: (k) => toggle(dimKey, k),
    tipLines: (it) => tipFor(d.full ? d.full(it.key) : it.name, it.ms, it.plays, [...(it.spark ? [[peakYear(it.spark), 'was the peak year']] : []), [it.active ? 'Click to remove the filter' : 'Click to filter by this']]),
  });
}
function renderHabits() {
  const d = S.v.dims;
  for (const k of ['platform', 'device', 'country', 'rstart', 'rend', 'shuffle']) {
    const { items } = listItems(k, 12);
    barList($(`l-${k}`), { items, onPick: (key) => toggle(k, key), tipLines: (it) => tipFor(d[k].name(it.key), it.ms, it.plays, [[it.active ? 'Click to remove the filter' : 'Click to filter by this']]) });
  }
}

// ---- time buckets shared by charts ----
function buckets(a, b) {
  const v = S.v, days = b - a + 1;
  const g = days <= 92 ? 'day' : days <= 730 ? 'week' : 'month';
  const out = [];
  let keyOf;
  if (g === 'day') { keyOf = (i) => v.day[i] - a; for (let d = a; d <= b; d++) out.push({ a: d, b: d, label: fmtDay(d) }); }
  else if (g === 'week') { const w0 = Math.floor((a - 4) / 7); keyOf = (i) => v.week[i] - w0; for (let w = w0; w <= Math.floor((b - 4) / 7); w++) out.push({ a: w * 7 + 4, b: w * 7 + 10, label: `Week of ${fmtDay(w * 7 + 4)}` }); }
  else { const ca = civil(a), m0 = (ca.y - v.y0) * 12 + ca.m - 1, cb = civil(b), m1 = (cb.y - v.y0) * 12 + cb.m - 1; keyOf = (i) => v.ym[i] - m0; for (let m = m0; m <= m1; m++) { const y = v.y0 + Math.floor(m / 12), mo = (m % 12) + 1; out.push({ a: daysFrom(y, mo, 1), b: daysFrom(mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1, 1) - 1, label: `${MONTHS[mo - 1]} ${y}` }); } }
  return { g, list: out, keyOf };
}
// Stable colour per artist: an artist keeps its slot while it stays on screen; newcomers take free slots.
function slotsFor(keys) {
  const keep = new Map(); for (const k of keys) if (S.colorOf.has(k)) keep.set(k, S.colorOf.get(k));
  const used = new Set(keep.values());
  for (const k of keys) if (!keep.has(k)) { for (let s = 1; s <= 8; s++) if (!used.has(s)) { keep.set(k, s); used.add(s); break; } }
  S.colorOf = keep; return keep;
}
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

// Values for charts in readable units: hours (or minutes for small totals), or plays.
function unitFor(maxMs) {
  if (isPlays()) return { div: 1, fmt: (x) => compact(x), name: 'plays' };
  return maxMs >= 5 * 3.6e6
    ? { div: 3.6e6, fmt: (x) => (x > 0 && x < 1 ? '<1 h' : `${compact(x)} h`), name: 'hours' }
    : { div: 60000, fmt: (x) => (x > 0 && x < 1 ? '<1 min' : `${compact(x)} min`), name: 'minutes' };
}
// Category-axis labels: years on January when the axis is monthly, months on the 1st when it is daily or weekly.
function timeLabels(list, g) {
  const show = list.map((x) => { const c = civil(x.a); return g === 'month' ? c.m === 1 : g === 'week' ? c.d <= 7 : c.d === 1; });
  if (show.filter(Boolean).length < 2) return { interval: 'auto', formatter: (s) => s.replace('Week of ', '') };
  return {
    interval: (i) => show[i],
    formatter: (_, i) => { const c = civil(list[i].a); return g === 'month' || c.m === 1 ? String(c.y) : MONTHS[c.m - 1]; },
  };
}
// A small two-ended scale for heatmaps (ECharts continuous visualMap).
function heatScale(max, fmt, extra = {}) {
  return {
    type: 'continuous', min: 0, max: Math.max(1e-9, max), show: true, orient: 'horizontal', calculable: false, itemWidth: 10, itemHeight: 120,
    text: [fmt(max), 'Less'], textGap: 8, textStyle: { color: cssVar('--ink-2'), fontSize: 12 },
    inRange: { color: ramp().slice(1) }, outOfRange: { color: [cssVar('--cell-empty')] }, ...extra,
  };
}

function renderTaste() {
  const v = S.v, idx = S.idx, [a, b] = S.span;
  const { g, list, keyOf } = buckets(a, b);
  const ad = v.dims.artist;
  const top = ranked(totals('artist'), S.metric).slice(0, 8);
  const pos = new Map(top.map((k, i) => [k, i]));
  const n = list.length, series = top.map(() => new Float64Array(n)), total = new Float64Array(n);
  const plays = isPlays();
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], k = keyOf(i); if (k < 0 || k >= n) continue;
    const x = plays ? (v.ms[i] >= S.thr ? 1 : 0) : v.ms[i];
    const p = pos.get(ad.col[i]); if (p !== undefined) series[p][k] += x;
    total[k] += x;
  }
  const share = S.tasteMode === 'share';
  // Share mode is a full 100% stack: everyone outside the top eight is its own grey band.
  const rest = new Float64Array(n); for (let k = 0; k < n; k++) { let t = 0; for (const s of series) t += s[k]; rest[k] = total[k] - t; }
  let maxStack = 0; for (let k = 0; k < n; k++) { const t = total[k] - rest[k]; if (t > maxStack) maxStack = t; }
  const u = unitFor(maxStack);
  const few = n < 3; // one or two periods: stacked bars read better than an area
  // Periods with no listening at all are gaps, not slopes down to zero.
  const norm = (arr) => [...arr].map((x, k) => (!total[k] ? null : share ? (x / total[k]) * 100 : x / u.div));
  const slots = slotsFor(top), pal = palette();
  const ss = top.map((k, i) => ({ name: ad.name(k), key: k, slot: slots.get(k), data: norm(series[i]) }));
  const fmtY = share ? (x) => (x > 0 && x < 1 ? '<1%' : `${Math.round(x)}%`) : u.fmt;
  const fmtTip = share ? fmtY : (x) => valText(x * u.div, x); // tooltips are exact: minutes under an hour
  const host = $('taste');
  const narrowTaste = host.clientWidth < 600;
  host.style.height = narrowTaste ? `${300 + 22 * Math.ceil((ss.length + (share ? 1 : 0)) / 2)}px` : '';
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', top.length ? `Stacked chart of your top ${ss.length} artists over time, led by ${ss.slice(0, 3).map(x => (x.name.length > 30 ? `${x.name.slice(0, 29)}…` : x.name)).join(', ')}. The table below has the numbers.` : 'No listening in this selection.');
  chart(host, {
    aria: { enabled: false },
    legend: { type: narrowTaste ? 'plain' : 'scroll', top: 0, left: 0, right: 0, data: [...ss.map(s => s.name), ...(share ? ['Everyone else'] : [])], pageIconSize: 14, selectedMode: false, textStyle: { width: narrowTaste ? 120 : 150, overflow: 'truncate' } },
    grid: { top: narrowTaste ? 22 * Math.ceil((ss.length + (share ? 1 : 0)) / 2) + 16 : 40, left: 8, right: 16, bottom: 8, containLabel: true },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: cssVar('--ink-2'), type: 'solid', width: 1 } },
      formatter: (ps) => {
        const k = ps[0].dataIndex; if (!total[k]) return tipHtml([[list[k].label], ['No listening']]);
        const rows = ps.filter(p => p.seriesIndex < ss.length && p.value > 0).sort((x, y) => y.value - x.value);
        const nm = (t) => (t.length > 40 ? `${t.slice(0, 39)}…` : t);
        return tipHtml([[list[k].label]]) + rows.map(p => `<div class="tt-r"><span class="tt-k c${ss[p.seriesIndex].slot}"></span><b>${esc(fmtTip(p.value))}</b> <span>${esc(nm(p.seriesName))}</span></div>`).join('')
          + `<div class="tt-r"><span class="tt-k c9"></span><b>${esc(share ? fmtY(total[k] ? (rest[k] / total[k]) * 100 : 0) : fmtTip(rest[k] / u.div))}</b> <span>everyone else</span></div>`;
      },
    },
    xAxis: { type: 'category', data: list.map(x => x.label), boundaryGap: few, axisLabel: few ? { interval: 0 } : timeLabels(list, g), axisTick: { show: false } },
    yAxis: { type: 'value', max: share ? 100 : null, axisLabel: { formatter: fmtY } },
    series: [...ss.map(s => few
      ? { name: s.name, type: 'bar', stack: 'all', data: s.data, barMaxWidth: 64, itemStyle: { color: pal[s.slot - 1], borderColor: cssVar('--page'), borderWidth: 1 } }
      : { name: s.name, type: 'line', stack: 'all', symbol: 'none', data: s.data,
        lineStyle: { width: 1, color: cssVar('--page') },
        areaStyle: { color: pal[s.slot - 1], opacity: 0.88 }, itemStyle: { color: pal[s.slot - 1] }, triggerLineEvent: true }),
    ...(share ? [few
      ? { name: 'Everyone else', type: 'bar', stack: 'all', data: norm(rest), barMaxWidth: 64, itemStyle: { color: cssVar('--other') }, silent: true }
      : { name: 'Everyone else', type: 'line', stack: 'all', symbol: 'none', data: norm(rest), lineStyle: { width: 1, color: cssVar('--page') }, areaStyle: { color: cssVar('--other'), opacity: 0.9 }, itemStyle: { color: cssVar('--other') }, silent: true }] : [])],
  }, { click: (p) => { const s = ss[p.seriesIndex]; if (s) tapGate(`taste:${s.key}`, p, () => toggle('artist', s.key)); } });
  setTable('taste', () => ({
    columns: [g === 'day' ? 'Day' : g === 'week' ? 'Week' : 'Month', ...ss.map(s => s.name), 'Everyone else'],
    rows: list.map((x, k) => [{ text: x.label, onClick: () => setRange(Math.max(x.a, v.minDay), Math.min(x.b, v.maxDay)), title: 'Zoom to this period' },
      ...ss.map(s => ({ text: fmtTip(s.data[k] ?? 0), onClick: () => toggle('artist', s.key), title: `Filter by ${s.name}` })), share ? fmtY(total[k] ? (rest[k] / total[k]) * 100 : 0) : fmtTip(rest[k] / u.div)]),
  }));
}

function renderWeek() {
  const v = S.v, idx = S.idx;
  const ms = new Float64Array(168), pl = new Uint32Array(168);
  for (let j = 0; j < idx.length; j++) { const i = idx[j], k = v.dow[i] * 24 + v.hour[i]; ms[k] += v.ms[i]; if (v.ms[i] >= S.thr) pl[k]++; }
  const data = []; let max = 0;
  const blank = [];
  for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) { const x = valOf(ms[d * 24 + h], pl[d * 24 + h]); if (x > 0) data.push([h, d, x]); else blank.push([h, d, 0]); if (x > max) max = x; }
  const host = $('week');
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', 'Heatmap of listening by day of week and hour. The table below has the numbers.');
  chart(host, {
    aria: { enabled: false },
    grid: { top: 8, left: 8, right: 8, bottom: 44, containLabel: true },
    tooltip: { formatter: (p) => tipHtml(tipFor(`${DOW[p.value[1]]}, ${hourName(p.value[0])}`, ms[p.value[1] * 24 + p.value[0]], pl[p.value[1] * 24 + p.value[0]], [['Click to filter by this hour and day']])) },
    xAxis: { type: 'category', data: Array.from({ length: 24 }, (_, h) => hourName(h).replace(' ', '').toLowerCase()), axisLabel: { interval: 2, fontSize: 12 }, axisTick: { show: false }, axisLine: { show: false } },
    yAxis: { type: 'category', data: DOW, inverse: true, axisLabel: { fontSize: 12 } },
    visualMap: heatScale(max, (x) => valText(isPlays() ? 0 : x, isPlays() ? x : 0), { left: 'center', bottom: 0, min: 1e-9, seriesIndex: 0 }),
    series: [
      { type: 'heatmap', data, itemStyle: { borderColor: cssVar('--page'), borderWidth: 2, borderRadius: 3 }, emphasis: { itemStyle: { borderColor: cssVar('--ink') } } },
      { type: 'heatmap', data: blank, itemStyle: { color: cssVar('--cell-empty'), borderColor: cssVar('--page'), borderWidth: 2, borderRadius: 3 }, silent: true, tooltip: { show: false } },
    ],
  }, { click: (p) => { if (p.seriesIndex !== 0 || p.value[2] <= 0) return; tapGate(`week:${p.value[0]}:${p.value[1]}`, p, () => { (S.f.sets.dow ||= new Set()).add(p.value[1]); (S.f.sets.hour ||= new Set()).add(p.value[0]); render(); }); } });
  const both = (d, h) => { (S.f.sets.dow ||= new Set()).add(d); (S.f.sets.hour ||= new Set()).add(h); render(); };
  setTable('week', () => ({ columns: ['Day', ...Array.from({ length: 24 }, (_, h) => hourName(h))], rows: DOW.map((d, i) => [{ text: d, onClick: () => toggle('dow', i), title: `Filter by ${d}` },
    ...Array.from({ length: 24 }, (_, h) => { const x = valOf(ms[i * 24 + h], pl[i * 24 + h]); return x > 0 ? { text: shortVal(x), onClick: () => both(i, h), title: `Filter by ${d}, ${hourName(h)}` } : '0'; })]) }));
}

function renderCalendar() {
  const v = S.v, idx = S.idx, [a, b] = S.span;
  const ya = civil(a).y, yb = civil(b).y;
  if (S.calYear == null || S.calYear < ya || S.calYear > yb) S.calYear = yb;
  const sel = $('calYear');
  sel.replaceChildren(...Array.from({ length: yb - ya + 1 }, (_, i) => { const y = yb - i; return el('option', { value: y }, String(y)); }));
  sel.value = String(S.calYear);
  const y = S.calYear, d0 = daysFrom(y, 1, 1), d1 = daysFrom(y, 12, 31);
  const ms = new Float64Array(d1 - d0 + 1), pl = new Uint32Array(d1 - d0 + 1);
  for (let j = 0; j < idx.length; j++) { const i = idx[j], d = v.day[i]; if (d < d0 || d > d1) continue; ms[d - d0] += v.ms[i]; if (v.ms[i] >= S.thr) pl[d - d0]++; }
  let max = 0; const data = [];
  for (let d = d0; d <= d1; d++) { const x = valOf(ms[d - d0], pl[d - d0]); if (x > max) max = x; if (x > 0) data.push([isoDay(d), x]); }
  const host = $('calendar');
  const w = host.clientWidth || 600;
  // Wide: weeks run left to right. Narrow: weeks run down the page, so cells stay square and labels readable.
  const vertical = w < 700;
  const cell = vertical ? Math.max(14, Math.min(26, Math.floor((w - 60) / 7))) : Math.max(10, Math.min(24, Math.floor((w - 50) / 54)));
  host.style.height = vertical ? `${cell * 54 + 90}px` : `${cell * 7 + 84}px`;
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', `Calendar of ${y}, one square per day. The table below lists each day.`);
  chart(host, {
    aria: { enabled: false },
    tooltip: { formatter: (p) => { const d = parseIso(p.value[0]); return tipHtml(tipFor(longDay(d), ms[d - d0], pl[d - d0], [['Click to zoom to this day']])); } },
    visualMap: heatScale(max, (x) => valText(isPlays() ? 0 : x, isPlays() ? x : 0), { left: vertical ? 'center' : 34, bottom: 0, min: 1e-9 }),
    calendar: {
      range: String(y), left: vertical ? Math.max(40, Math.round((w - cell * 7) / 2)) : 40, right: vertical ? null : 8, top: vertical ? 30 : 24, cellSize: [cell, cell], orient: vertical ? 'vertical' : 'horizontal',
      itemStyle: { color: cssVar('--cell-empty'), borderColor: cssVar('--page'), borderWidth: 2 },
      splitLine: { show: false }, yearLabel: { show: false },
      dayLabel: { firstDay: 1, nameMap: vertical ? ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] : ['Sun', 'Mon', '', 'Wed', '', 'Fri', ''], color: cssVar('--ink-2'), fontSize: 12 },
      monthLabel: { color: cssVar('--ink-2'), fontSize: 12, ...(vertical ? { position: 'start', margin: 8 } : {}) },
    },
    series: [{ type: 'heatmap', coordinateSystem: 'calendar', data }],
  }, { click: (p) => { const d = parseIso(p.value[0]); tapGate(`cal:${d}`, p, () => setRange(d, d)); } });
  setTable('calendar', () => ({ columns: ['Day', isPlays() ? 'Plays' : 'Time'], rows: data.map(([d, x]) => [{ text: fmtDay(parseIso(d)), onClick: () => setRange(parseIso(d), parseIso(d)), title: 'Zoom to this day' }, valText(isPlays() ? 0 : x, isPlays() ? x : 0)]) }));
}

function renderYearMonth() {
  const v = S.v, idx = S.idx, ny = v.y1 - v.y0 + 1;
  const ms = Array.from({ length: ny }, () => new Float64Array(12)), pl = Array.from({ length: ny }, () => new Uint32Array(12));
  for (let j = 0; j < idx.length; j++) { const i = idx[j], r = v.year[i] - v.y0, c = v.dims.month.col[i] - 1; ms[r][c] += v.ms[i]; if (v.ms[i] >= S.thr) pl[r][c]++; }
  const yrs = Array.from({ length: ny }, (_, i) => String(v.y0 + i));
  heatmap($('yearmonth'), {
    rows: yrs, cols: MONTHS, values: (isPlays() ? pl : ms).map(r => [...r]), showValues: true, label: 'Listening by year and month', cornerLabel: 'Year',
    fmt: isPlays() ? fmtInt : (x) => (x < 3.6e6 ? '<1h' : `${compact(x / 3.6e6)}h`),
    tipLines: (r, c) => tipFor(`${MONTHS[c]} ${yrs[r]}`, ms[r][c], pl[r][c]),
    onCell: (r, c) => { const y = v.y0 + r; setRange(daysFrom(y, c + 1, 1), daysFrom(c === 11 ? y + 1 : y, c === 11 ? 1 : c + 2, 1) - 1); },
    onRow: (r) => { const y = v.y0 + r; setRange(daysFrom(y, 1, 1), daysFrom(y, 12, 31)); },
    onCol: (c) => toggle('month', c + 1),
  });
}

function renderDiscover() {
  const v = S.v, idx = S.idx, [a, b] = S.span, ad = v.dims.artist;
  const seen = new Uint8Array(ad.size), msBy = new Float64Array(ad.size), plBy = new Uint32Array(ad.size);
  for (let j = 0; j < idx.length; j++) { const i = idx[j], k = ad.col[i]; seen[k] = 1; msBy[k] += v.ms[i]; if (v.ms[i] >= S.thr) plBy[k]++; }
  // The export's first 30 days are left out everywhere here: at the start, every artist looks new.
  const c0 = civil(v.minDay + 30), firstMonth = c0.y * 12 + c0.m; // first whole month after the warm-up
  const warm = daysFrom(Math.floor(firstMonth / 12), (firstMonth % 12) + 1, 1);
  const ca = civil(a), cb = civil(b), m0 = Math.max(firstMonth, ca.y * 12 + ca.m - 1), m1 = cb.y * 12 + cb.m - 1;
  const count = new Uint32Array(Math.max(0, m1 - m0 + 1)), finds = [];
  for (let k = 0; k < ad.size; k++) {
    if (!seen[k]) continue;
    const f = v.artistFirst[k]; if (f < a || f > b || f < warm) continue;
    const c = civil(f), m = c.y * 12 + c.m - 1;
    if (m >= m0 && m <= m1) count[m - m0]++;
    finds.push(k);
  }
  const none = !finds.length;
  const months = Array.from({ length: count.length }, (_, i) => { const m = m0 + i, y = Math.floor(m / 12), mo = (m % 12) + 1; return { a: daysFrom(y, mo, 1), b: daysFrom(mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1, 1) - 1, label: `${MONTHS[mo - 1]} ${y}` }; });
  const host = $('discover');
  host.style.height = none ? '120px' : '';
  document.querySelector('details.tbl[data-for="discover"]').classList.toggle('hide', none);
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', 'Bar chart of new artists per month. The table below has the numbers.');
  chart(host, {
    aria: { enabled: false },
    grid: { top: 16, left: 8, right: 12, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => tipHtml([[months[ps[0].dataIndex].label], [fmtInt(ps[0].value), ps[0].value === 1 ? 'new artist' : 'new artists'], ['Click to zoom to this month']]) },
    xAxis: { type: 'category', show: !none, data: months.map(m => m.label), axisLabel: timeLabels(months, 'month'), axisTick: { show: false } },
    yAxis: { type: 'value', minInterval: 1, show: !none },
    graphic: none ? [{ type: 'text', left: 'center', top: 'middle', style: { text: 'No new artists in this selection.', fill: cssVar('--ink-2'), fontSize: 14, fontFamily: cssVar('--font-ui') } }] : [],
    series: [{ type: 'bar', data: none ? [] : [...count], barMaxWidth: 24, itemStyle: { color: cssVar('--series'), borderRadius: [4, 4, 0, 0] } }],
  }, { click: (p) => { const m = months[p.dataIndex]; tapGate(`disc:${m.a}`, p, () => setRange(Math.max(m.a, v.minDay), Math.min(m.b, v.maxDay))); } });
  setTable('discover', () => ({ columns: ['Month', 'New artists'], rows: months.map((m, i) => [{ text: m.label, onClick: () => setRange(Math.max(m.a, v.minDay), Math.min(m.b, v.maxDay)), title: 'Zoom to this month' }, fmtInt(count[i])]) }));
  finds.sort((x, y) => valOf(msBy[y], plBy[y]) - valOf(msBy[x], plBy[x]));
  const set = S.f.sets.artist;
  barList($('l-finds'), {
    items: finds.slice(0, 8).map(k => ({ key: k, name: ad.name(k), sub: `first played ${fmtDay(v.artistFirst[k])}`, value: valOf(msBy[k], plBy[k]), valueText: valText(msBy[k], plBy[k]), ms: msBy[k], plays: plBy[k], active: !!set && set.has(k) })),
    onPick: (k) => toggle('artist', k), empty: 'No new artists in this selection.',
    tipLines: (it) => tipFor(it.name, it.ms, it.plays, [[it.sub], ['Click to filter by this artist']]),
  });
}

function renderTreemap() {
  const v = S.v, idx = S.idx, D = S.ds.dims, tc = S.ds.trackCols, T = S.ds.cols.track;
  const ad = v.dims.artist;
  const plays = isPlays();
  // artist -> album -> song, built from the filtered plays themselves so children always add up to their parent
  const tree = new Map();
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], t = T[i], x = plays ? (v.ms[i] >= S.thr ? 1 : 0) : v.ms[i];
    const ar = tc.artist[t], al = tc.album[t], so = tc.song[t];
    let A = tree.get(ar); if (!A) tree.set(ar, A = { ms: 0, pl: 0, albums: new Map() });
    let B = A.albums.get(al); if (!B) A.albums.set(al, B = { ms: 0, pl: 0, songs: new Map() });
    let C = B.songs.get(so); if (!C) B.songs.set(so, C = { ms: 0, pl: 0 });
    for (const n of [A, B, C]) { n.ms += v.ms[i]; if (v.ms[i] >= S.thr) n.pl++; }
  }
  const val = (n) => (plays ? n.pl : n.ms);
  const topA = [...tree.entries()].sort((x, y) => val(y[1]) - val(x[1])).slice(0, 40);
  const pal = palette(), other = cssVar('--other');
  const rest = (list, cut, label) => { const r = list.slice(cut); if (!r.length) return []; const ms = r.reduce((s, x) => s + x[1].ms, 0), pl = r.reduce((s, x) => s + x[1].pl, 0); return [{ name: `${r.length} more ${label}`, value: plays ? pl : ms, ms, pl, dim: 'rest' }]; };
  const data = topA.map(([ar, A]) => {
    const albums = [...A.albums.entries()].sort((x, y) => val(y[1]) - val(x[1]));
    return {
      name: ad.name(ar), value: val(A), ms: A.ms, pl: A.pl, dim: 'artist', key: ar,
      itemStyle: { color: S.colorOf.has(ar) ? pal[S.colorOf.get(ar) - 1] : other }, ...(S.colorOf.has(ar) ? {} : { label: { color: cssVar('--ink'), textShadowBlur: 0 }, upperLabel: { color: cssVar('--ink'), textShadowBlur: 0 } }),
      children: [...albums.slice(0, 12).map(([al, B]) => {
        const songs = [...B.songs.entries()].sort((x, y) => val(y[1]) - val(x[1]));
        return { name: D.albums[al], value: val(B), ms: B.ms, pl: B.pl, dim: 'album', key: al,
          children: [...songs.slice(0, 15).map(([so, C]) => ({ name: D.songs[so], value: val(C), ms: C.ms, pl: C.pl, dim: 'song', key: so })), ...rest(songs, 15, 'songs')] };
      }), ...rest(albums, 12, 'albums')],
    };
  });
  const host = $('treemap');
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', 'Treemap of your top artists, their albums and songs, sized by listening. The table below lists them.');
  chart(host, {
    aria: { enabled: false },
    tooltip: { formatter: (p) => { const d = p.data; if (!d || d.ms == null) return ''; return tipHtml(tipFor(p.treePathInfo.slice(1).map(x => x.name).join(' / '), d.ms, d.pl, [[d.dim === 'song' ? 'Click to filter by this song' : d.dim === 'rest' ? '' : 'Click to look inside']].filter(x => x[0]))); } },
    series: [{
      type: 'treemap', name: 'All artists', data, top: 34, left: 0, right: 0, bottom: 0, roam: false, nodeClick: 'zoomToNode', leafDepth: 1, squareRatio: 1.2, drillDownIcon: '',
      breadcrumb: { show: true, top: 0, left: 0, height: 28, emptyItemWidth: 0, itemStyle: { color: cssVar('--surface-2'), borderColor: cssVar('--line'), textStyle: { color: cssVar('--ink'), fontSize: 13 } } },
      label: { show: true, formatter: (p) => (p.data?.ms != null ? `${p.name}\n${valText(p.data.ms, p.data.pl)}` : p.name), lineHeight: 16, color: '#ffffff', fontSize: 13, overflow: 'truncate', textShadowColor: 'rgba(0,0,0,0.6)', textShadowBlur: 4 },
      upperLabel: { show: true, height: 24, color: '#ffffff', textShadowColor: 'rgba(0,0,0,0.6)', textShadowBlur: 4 },
      itemStyle: { borderColor: cssVar('--page'), borderWidth: 2, gapWidth: 2 },
      levels: [
        { itemStyle: { borderWidth: 0, gapWidth: 3 }, upperLabel: { show: false } },
        { itemStyle: { gapWidth: 2 } },
        { itemStyle: { gapWidth: 1 } },
      ],
    }],
  }, { click: (p) => { if (p.data?.dim === 'song') tapGate(`tm:${p.data.key}`, p, () => toggle('song', p.data.key)); } });
  setTable('treemap', () => {
    const rows = [];
    for (const [ar, A] of topA.slice(0, 25)) for (const [al, B] of [...A.albums.entries()].sort((x, y) => val(y[1]) - val(x[1])).slice(0, 5)) {
      rows.push([{ text: ad.name(ar), onClick: () => toggle('artist', ar), title: 'Filter by this artist' }, { text: D.albums[al], onClick: () => toggle('album', al), title: 'Filter by this album' }, valText(B.ms, B.pl)]);
    }
    return { columns: ['Artist', 'Album', isPlays() ? 'Plays' : 'Time'], rows };
  });
}

// ---- Wrapped against your history (see wrapped.js) ----
function wrappedControls() {
  const v = S.v, sel = $('wYear');
  // Only years with music in them can be compared.
  const has = new Set(); const kind = v.dims.kind.col; for (let i = 0; i < v.n; i++) if (kind[i] === 0) has.add(v.year[i]);
  const years = []; for (let y = v.y1; y >= v.y0; y--) if (has.has(y)) years.push(y);
  if (!S.w) S.w = { year: years.find(y => y < v.y1 || civil(v.maxDay).m === 12) ?? years[0], list: null };
  sel.replaceChildren(...years.map(y => el('option', { value: y }, String(y))));
  sel.value = String(S.w.year);
  const setEnd = () => { $('wEnd').value = `${S.w.year}-11-15`; $('wEnd').min = `${S.w.year}-10-01`; $('wEnd').max = `${S.w.year}-12-31`; };
  setEnd();
  sel.onchange = () => { S.w.year = +sel.value; setEnd(); renderWrapped(); };
  $('wEnd').onchange = () => { if (!parseIso($('wEnd').value)) setEnd(); renderWrapped(); };
  $('wGo').onclick = () => {
    const list = parseList($('wPaste').value);
    S.w.list = list.length ? list : null;
    renderWrapped();
    if (!list.length) { say('Paste the songs of a Your Top Songs playlist first.'); $('wPaste').focus(); return; }
    $('wSummary').tabIndex = -1; $('wSummary').focus(); // focus reads it; no separate announcement
  };
  $('wClear').onclick = () => { $('wPaste').value = ''; S.w.list = null; renderWrapped(); $('wPaste').focus(); };
}
function renderWrapped() {
  const v = S.v, out = $('wOut');
  if (!S.w) wrappedControls();
  if (!S.w.list) { out.classList.add('hide'); return; }
  out.classList.remove('hide');
  const y = S.w.year, end = parseIso($('wEnd').value) ?? daysFrom(y, 11, 15);
  const R = rankings(v, y, end, S.thr, S.metric);
  const m = matchList(S.ds, S.w.list), c = compare(m, R), N = m.length, F = c.found;
  const sd = v.dims.song, art = (s) => sd.sub(s), pl = (n, one, many) => `${fmtInt(n)} ${n === 1 ? one : many}`;
  const notFound = c.unmatched ? ` ${pl(c.unmatched, 'line was', 'lines were')} not found in your export${m.some(x => x.song < 0 && x.id) ? '; for a link that isn’t found, typing “Song - Artist” instead usually works' : ''}.` : '';
  const extra = S.w.list.extra ? ` Only the first 100 lines were read.` : '';
  const ok = R.wTotal > 0 && F > 0;
  $('wDetail').classList.toggle('hide', !ok);
  if (!R.wTotal) $('wSummary').textContent = `Your export has no music plays between Jan 1 and ${cutoffLabel(end)}, ${y}. Pick another year.`;
  else if (!F) $('wSummary').textContent = `None of the ${pl(N, 'line', 'lines')} matched a song in your export. Paste the track links from the playlist, or type one “Song - Artist” per line.${extra}`;
  else {
    const fullBy = isPlays() ? `plays of ${S.thr / 1000}s or more` : 'listening time';
    const agree = c.rho == null ? '' : c.rho > 0.7 ? ' The two orders agree closely.' : c.rho > 0.4 ? ' The two orders broadly agree.' : ' The two orders differ a lot.';
    const gap = c.medianGap == null || F < 2 ? '' : c.medianGap === 0 ? ' Most songs sit exactly where Wrapped put them.' : ` A typical song sits ${pl(c.medianGap, 'place', 'places')} from where Wrapped put it.`;
    $('wSummary').textContent = `Wrapped ${y} listed ${pl(N, 'song', 'songs')}; ${F} ${F === 1 ? 'is' : 'are'} in your export. `
      + `Applying Wrapped's rules to your plays (Jan 1 to ${cutoffLabel(end)}, 30 seconds or more, private sessions left out), ${c.inTop} of ${F === 1 ? 'it makes' : 'them make'} your own top ${F}.`
      + gap + agree + (c.unranked ? ` ${pl(c.unranked, 'song has', 'songs have')} no qualifying plays in that window.` : '')
      + ` Over the whole of ${y} by ${fullBy}, ${c.yTop} ${c.yTop === 1 ? 'is' : 'are'} in your top ${F}.` + notFound + extra;
  }
  if (!ok) return;
  // Rank against rank: on the diagonal means Wrapped agrees with your play counts.
  const cap = Math.ceil((F + 10) / 10) * 10, M = Math.ceil((N + 1) / 10) * 10;
  const pts = m.filter(x => x.song >= 0).map(x => { const wr = R.wRank.get(x.song); return { value: [x.rank, wr && wr < cap ? wr : cap], song: x.song, beyond: !wr || wr >= cap, wr }; });
  const host = $('wChart');
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', `Each song's Wrapped rank against its rank by your plays under Wrapped's rules, ${y}. The table below has the numbers.`);
  chart(host, {
    aria: { enabled: false },
    grid: { top: 16, left: 8, right: 16, bottom: 28, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => { const d = pts[p.dataIndex]; if (p.seriesIndex !== 1 || !d) return ''; const s = d.song;
      return tipHtml([[`${sd.name(s)} · ${art(s)}`], [`#${d.value[0]}`, 'in Wrapped'], [d.wr ? `#${d.wr}` : 'not ranked', `by your plays (${fmtInt(R.wPl[s])} by ${cutoffLabel(end)})`], [R.yRank.get(s) ? `#${R.yRank.get(s)}` : 'not ranked', `for the whole year by ${isPlays() ? 'plays' : 'time'}`]]); } },
    xAxis: { type: 'value', name: 'Wrapped rank', nameLocation: 'middle', nameGap: 26, min: 0, max: M, interval: 10, axisLabel: { formatter: (x) => (x >= 1 ? `#${x}` : '') } },
    yAxis: { type: 'value', name: 'Rank by your plays', nameLocation: 'middle', nameGap: 44, min: 0, max: cap, interval: 10, inverse: true, axisLabel: { formatter: (x) => (x === cap ? `${cap}+` : x >= 1 ? `#${x}` : '') } },
    series: [
      { type: 'line', data: [[0, 0], [Math.min(M, cap), Math.min(M, cap)]], symbol: 'none', silent: true, lineStyle: { color: cssVar('--axis'), type: 'dashed', width: 1 }, tooltip: { show: false },
        endLabel: { show: true, formatter: 'same rank', color: cssVar('--ink-2'), fontSize: 12 } },
      { type: 'scatter', data: pts.map(d => ({ value: d.value, itemStyle: d.beyond ? { color: 'transparent', borderColor: cssVar('--series'), borderWidth: 1.5 } : { color: cssVar('--series') } })), symbolSize: 9 },
    ],
  }, { click: (p) => { const d = pts[p.dataIndex]; if (p.seriesIndex === 1 && d) tapGate(`w:${d.song}`, p, () => toggle('song', d.song)); } });
  setTable('wrapped', () => ({
    columns: ['Wrapped', 'Song', 'Artist', `By your plays to ${cutoffLabel(end)}`, 'Plays', `Whole year by ${isPlays() ? 'plays' : 'time'}`],
    rows: m.map(x => x.song < 0 ? [`#${x.rank}`, x.id ? `Track link ${x.id}` : (x.text || x.line), '', 'not found', '', '']
      : [`#${x.rank}`, { text: sd.name(x.song), onClick: () => toggle('song', x.song), title: 'Filter by this song' }, art(x.song), R.wRank.get(x.song) ? `#${R.wRank.get(x.song)}` : '–', fmtInt(R.wPl[x.song]), R.yRank.get(x.song) ? `#${R.yRank.get(x.song)}` : '–']),
    text: [1, 2],
  }));
  const set = S.f.sets.song;
  barList($('l-wmissing'), {
    items: c.missing.slice(0, 8).map(s => ({ key: s, name: sd.name(s), sub: `${art(s)} · your #${R.wRank.get(s)}`, value: R.wPl[s], valueText: pl(R.wPl[s], 'play', 'plays'), ms: R.wMs[s], plays: R.wPl[s], active: !!set && set.has(s) })),
    onPick: (k) => toggle('song', k), empty: 'Every song you played most is on this list.',
    tipLines: (it) => [[`${it.name}`], [it.valueText, `from Jan 1 to ${cutoffLabel(end)}`], ['Click to filter by this song']],
  });
  barList($('l-whigher'), {
    items: c.higher.slice(0, 5).map(x => ({ key: x.song, name: sd.name(x.song), sub: `${art(x.song)} · Wrapped #${x.rank}, your ${x.yours ? `#${x.yours}` : 'plays: none'}`, value: R.wPl[x.song] || 0, valueText: pl(R.wPl[x.song] || 0, 'play', 'plays'), ms: R.wMs[x.song], plays: R.wPl[x.song], active: !!set && set.has(x.song) })),
    onPick: (k) => toggle('song', k), empty: 'No song is more than 4 places higher in Wrapped than in your plays.',
    tipLines: (it) => [[`${it.name}`], [it.valueText, `from Jan 1 to ${cutoffLabel(end)}`], ['Click to filter by this song']],
  });
}

function renderPivot() {
  const v = S.v, rk = $('prow').value, ck = $('pcol').value, N = +$('pn').value, share = $('pshare').checked;
  const rd = v.dims[rk], cd = v.dims[ck];
  const g = totals(rk);
  let rows = ranked(g, S.metric, rd.ordered ? rd.from : 0).slice(0, N);
  if (rd.ordered) rows.sort((a, b) => a - b);
  const cg = totals(ck);
  const cols = []; for (let k = cd.ordered ? cd.from : 0; k < cd.size; k++) if (cg.any[k]) cols.push(k);
  if (!cd.ordered) cols.sort((a, b) => valOf(cg.ms[b], cg.plays[b]) - valOf(cg.ms[a], cg.plays[a]));
  const rpos = new Int32Array(rd.size).fill(-1); rows.forEach((k, i) => { rpos[k] = i; });
  const cpos = new Int32Array(cd.size).fill(-1); cols.forEach((k, i) => { cpos[k] = i; });
  const ms = rows.map(() => new Float64Array(cols.length)), pl = rows.map(() => new Uint32Array(cols.length));
  const idx = S.idx;
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], r = rpos[rd.col[i]]; if (r < 0) continue;
    const c = cpos[cd.col[i]]; if (c < 0) continue;
    ms[r][c] += v.ms[i]; if (v.ms[i] >= S.thr) pl[r][c]++;
  }
  const raw = isPlays() ? pl : ms;
  const values = raw.map((row) => { const tot = row.reduce((x, y) => x + y, 0) || 1; return [...row].map(x => (share ? x / tot : x)); });
  const fmt = share ? (x) => (x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`) : shortVal;
  const rowName = (k) => (rd.full ? rd.full(k) : rd.name(k));
  heatmap($('pivot'), {
    rows: rows.map(rowName), cols: cols.map(k => cd.name(k)), values, showValues: true, fmt, label: `${rd.label} by ${cd.label}`, cornerLabel: rd.label,
    tipLines: (r, c) => tipFor(`${rowName(rows[r])}, ${cd.name(cols[c])}`, ms[r][c], pl[r][c], share ? [[`${Math.round(values[r][c] * 100)}%`, 'of this row']] : []),
    onCell: (r, c) => { (S.f.sets[rk] ||= new Set()).add(rows[r]); (S.f.sets[ck] ||= new Set()).add(cols[c]); render(); },
    onRow: (r) => toggle(rk, rows[r]), onCol: (c) => toggle(ck, cols[c]),
  });
  $('pivot').prepend(el('p', { class: 'hint' }, `Rows are the top ${rows.length} by ${isPlays() ? 'plays' : 'time'}${rd.ordered ? ', in order' : ''}. Click a row or column name, or a cell, to filter.`));
}

function renderLog() {
  const v = S.v, idx = S.idx, D = S.ds.dims, tc = S.ds.trackCols;
  let order;
  if (S.logOrder === 'new') order = (j) => idx[idx.length - 1 - j];
  else if (S.logOrder === 'old') order = (j) => idx[j];
  else {
    if (!S._long || S._longFor !== idx) { S._long = Int32Array.from(idx).sort((x, y) => v.ms[y] - v.ms[x]); S._longFor = idx; }
    order = (j) => S._long[j];
  }
  const n = Math.min(S.logN, idx.length);
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: S.tz, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', weekday: 'short' });
  const head = el('tr'); for (const h of ['Started', 'Song', 'Artist', 'Album', 'Played', 'Device', 'Ended']) head.append(el('th', { scope: 'col', class: h === 'Played' ? 'num' : null }, h));
  const body = el('tbody');
  for (let j = 0; j < n; j++) {
    const i = order(j), t = S.ds.cols.track[i];
    const tr = el('tr');
    const startMs = (v.end[i] - Math.ceil(v.ms[i] / 1000)) * 1000;
    tr.append(el('td', {}, fmt.format(startMs)), el('td', {}, D.songs[tc.song[t]]), el('td', {}, D.artists[tc.artist[t]]), el('td', {}, D.albums[tc.album[t]]),
      el('td', { class: 'num' }, fmtClock(v.ms[i])), el('td', {}, D.devices[S.ds.cols.device[i]]), el('td', {}, v.dims.rend.name(S.ds.cols.rend[i])));
    body.append(tr);
  }
  const thead = el('thead'); thead.append(head);
  $('log').replaceChildren(thead, body);
  $('loghint').textContent = `${fmtInt(idx.length)} streams match. Times are in ${S.tz.replace(/_/g, ' ')}.`;
  $('logmore').classList.toggle('hide', n >= idx.length);
  $('logmore').onclick = () => {
    const had = S.logN; S.logN += 200; renderLog();
    const row = $('log').querySelectorAll('tbody tr')[had]; if (row) { row.tabIndex = -1; row.focus(); } else $('log').closest('[tabindex]')?.focus();
  };
}
const fmtClock = (ms) => { const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`; };

// ---------- search ----------
function buildSearch() {
  const v = S.v, out = [], tc = S.ds.trackCols;
  const all = mask(v, { ...emptyFilters(), kinds: new Set([0, 1, 2]) });
  for (const dk of ['artist', 'album', 'song']) {
    const d = v.dims[dk];
    const g = groupBy(v, all, d.col, d.size, 0);
    const kindOf = new Uint8Array(d.size), keyCol = dk === 'artist' ? tc.artist : dk === 'album' ? tc.album : tc.song;
    for (let t = 0; t < keyCol.length; t++) kindOf[keyCol[t]] = tc.kind[t];
    for (let k = 0; k < d.size; k++) out.push({ dk, k, kind: kindOf[k], text: (d.full ? d.full(k) : d.name(k)).toLowerCase(), ms: g.ms[k] });
  }
  out.sort((a, b) => b.ms - a.ms);
  return out;
}
// Search is an ARIA 1.2 combobox: focus stays in the box, arrows move the highlighted option, Enter picks it,
// Escape closes the list (a second Escape clears the text).
let qHits = [], qActive = -1;
function qOpen(open) {
  $('qres').classList.toggle('hide', !open); $('q').setAttribute('aria-expanded', String(open));
  if (!open) { qActive = -1; $('q').removeAttribute('aria-activedescendant'); }
}
function qHighlight(i) {
  const opts = $('qres').querySelectorAll('[role=option]'); if (!opts.length) return;
  qActive = (i + opts.length) % opts.length;
  opts.forEach((o, k) => o.setAttribute('aria-selected', String(k === qActive)));
  $('q').setAttribute('aria-activedescendant', opts[qActive].id); opts[qActive].scrollIntoView({ block: 'nearest' });
}
function qPick(h) { $('q').value = ''; qOpen(false); S.f.kinds.add(h.kind); toggle(h.dk, h.k); $('q').focus(); }
$('q').addEventListener('input', () => {
  const q = $('q').value.trim().toLowerCase(), box = $('qres');
  if (q.length < 2 || !S.v) { qOpen(false); $('qcount').textContent = ''; return; }
  searchIndex ||= buildSearch();
  qHits = []; for (const it of searchIndex) { if (it.text.includes(q)) { qHits.push(it); if (qHits.length >= 12) break; } }
  box.replaceChildren(...(qHits.length ? qHits.map((h, i) => {
    const d = S.v.dims[h.dk];
    const label = h.kind === 0 ? d.label : h.dk === 'song' ? (h.kind === 1 ? 'Episode' : 'Chapter') : (h.kind === 1 ? 'Podcast' : 'Audiobook');
    const o = el('div', { role: 'option', id: `qo-${i}`, class: 'qopt', 'aria-selected': 'false' });
    o.append(el('span', { class: 'qk' }, label), el('span', {}, d.full ? d.full(h.k) : d.name(h.k)), el('span', { class: 'qv' }, fmtDuration(h.ms)));
    o.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus in the box
    o.onclick = () => qPick(h);
    return o;
  }) : [el('p', { class: 'empty' }, 'No artist, album or song matches.')]));
  qActive = -1; $('q').removeAttribute('aria-activedescendant');
  qOpen(true);
  $('qcount').textContent = qHits.length ? `${qHits.length} matches. Use the arrow keys to choose one.` : 'No matches.';
});
$('q').addEventListener('keydown', (e) => {
  const open = !$('qres').classList.contains('hide');
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!open && $('q').value.trim().length >= 2) $('q').dispatchEvent(new Event('input'));
    e.preventDefault(); qHighlight(qActive < 0 && e.key === 'ArrowUp' ? -1 : qActive + (e.key === 'ArrowDown' ? 1 : -1));
  } else if (e.key === 'Enter') {
    if (open && qHits.length) { e.preventDefault(); qPick(qHits[Math.max(0, qActive)]); }
  } else if (e.key === 'Escape') {
    if (open) qOpen(false); else $('q').value = '';
  }
});
$('q').closest('.search').addEventListener('focusout', (e) => { if (!e.currentTarget.contains(e.relatedTarget)) qOpen(false); });
document.addEventListener('click', (e) => { if (!e.target.closest('.search')) qOpen(false); });

let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (S.v) { renderSpectrogram(); renderCalendar(); resizeAll(); } }, 150); });
addEventListener('scroll', () => tip(null, null), { passive: true });
addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' && !e.target.closest?.('#spectrogram')) tip(null, null); }, { passive: true });
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--toph', `${Math.ceil(e.target.getBoundingClientRect().height)}px`)).observe($('top'));
// Focused items scroll clear of the sticky header and filter bar (when they are sticky).
const filtersEl = document.querySelector('.filters');
new ResizeObserver(() => document.documentElement.style.setProperty('--filth', getComputedStyle(filtersEl).position === 'sticky' ? `${Math.ceil(filtersEl.getBoundingClientRect().height)}px` : '0px')).observe(filtersEl);

// ---------- boot ----------
(async () => {
  const ds = await loadDataset();
  if (ds && ds.version === 2) { S.saved = true; start(ds); }
  else {
    if (ds) clearDataset().catch(() => {});
    $('welcome').classList.remove('hide');
    try { if (sessionStorage.getItem('removed')) { sessionStorage.removeItem('removed'); $('progress').textContent = 'Removed. Your listening history is no longer stored in this browser.'; } } catch { /* storage off */ }
  }
})();
// Test hook (only with ?test): access to state for the test suite.
if (TEST) window.__LHE = {
  S, render: renderNow, schedule: render, setRange, toggle,
  option: (id) => echarts.getInstanceByDom(document.getElementById(id))?.getOption(),
  // Numbers from the app's own engine, for the test suite's data checks.
  stats() {
    const v = S.v, idx = S.idx, s = summary(v, idx, S.thr), ad = v.dims.artist;
    const g = groupBy(v, idx, ad.col, ad.size, S.thr);
    const years = {}; for (let j = 0; j < idx.length; j++) { const i = idx[j]; years[v.year[i]] = (years[v.year[i]] || 0) + v.ms[i]; }
    const dh = new Array(168).fill(0); for (let j = 0; j < idx.length; j++) { const i = idx[j]; if (v.ms[i] >= S.thr) dh[v.dow[i] * 24 + v.hour[i]]++; }
    return { rows: s.rows, ms: s.ms, plays: s.plays, artists: s.artists, years, dh, top: ranked(g, 'ms').slice(0, 5).map(k => ad.name(k)) };
  },
};
