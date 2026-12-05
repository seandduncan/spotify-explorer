import { loadDataset, saveDataset, clearDataset } from './store.js';
import { derive, mask, groupBy, ranked, summary, emptyFilters, civil, daysFrom, fmtDay, isoDay, parseIso, DOW, MONTHS, KIND_NAMES, hourName } from './data.js';
import { el, tip, heatmap, barList, dataTable, fmtInt, compact, fmtDuration } from './charts.js';
import { spectrogram } from './spectrogram.js';
import { echarts, chart, resizeAll, tipHtml, esc, palette, ramp, TEST } from './viz.js';

const $ = (id) => document.getElementById(id);
const DEFAULT_TZ = 'America/New_York';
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
try { new Intl.DateTimeFormat('en-US', { timeZone: S.tz }); } catch { S.tz = DEFAULT_TZ; }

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
    const b = el('button', { type: 'button', 'aria-pressed': String(v === current) }, label);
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
wireSeg($('metric'), () => S.metric, (v) => { S.metric = v; store.set('metric', v); render(); });
wireSeg($('logorder'), () => S.logOrder, (v) => { S.logOrder = v; S.logN = 50; renderLog(); });
wireSeg($('tasteMode'), () => S.tasteMode, (v) => { S.tasteMode = v; renderTaste(); });
$('thr').value = String(S.thr);
$('thr').onchange = () => { S.thr = +$('thr').value; store.set('thr', S.thr); render(); };

const zones = (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [DEFAULT_TZ]);
for (const z of [S.tz, 'America/New_York', 'UTC']) if (!zones.includes(z)) zones.unshift(z);
$('tz').replaceChildren(...zones.map(z => el('option', { value: z }, z.replace(/_/g, ' '))));
$('tz').value = S.tz;
$('tz').onchange = () => { S.tz = $('tz').value; store.set('tz', S.tz); busy('Recomputing local times…'); setTimeout(() => { S.v = derive(S.ds, S.tz); busy(); render(); }, 20); };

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
function fillTable(d) { let t = S.tables[d.dataset.for]; if (typeof t === 'function') t = S.tables[d.dataset.for] = t(); if (t) dataTable(d.querySelector('.tbl-body'), t); }
function setTable(key, t) { S.tables[key] = t; const d = document.querySelector(`details.tbl[data-for="${key}"]`); if (d?.open) fillTable(d); }

// ---------- import ----------
function busy(msg) { $('busy').textContent = msg || ''; $('busy').classList.toggle('hide', !msg); }
function importFiles(files) {
  if (!files || !files.length) return;
  const w = new Worker(new URL('./ingest-worker.js', import.meta.url), { type: 'module' });
  const say = (m) => { $('progress').textContent = m; busy(m); };
  const fail = (msg) => {
    w.terminate();
    if (S.ds) { busy(msg); setTimeout(() => busy(), 6000); } else { busy(); $('progress').textContent = msg; $('welcome').classList.remove('hide'); }
  };
  say('Reading your export…');
  w.onmessage = async (e) => {
    const m = e.data;
    if (m.type === 'progress') say(m.msg);
    else if (m.type === 'error') fail(m.msg);
    else if (m.type === 'done') {
      w.terminate();
      const keep = S.ds ? S.saved : $('remember').checked;
      if (keep) await remember(m.data); else { await clearDataset().catch(() => {}); S.saved = false; }
      history.replaceState(null, '', location.pathname + location.search);
      start(m.data);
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
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); importFiles(e.dataTransfer.files); });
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
$('saveNow').onclick = () => remember(S.ds);
$('forget').onclick = async () => {
  const b = $('forget');
  if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Click again to remove it from this browser'; setTimeout(() => { delete b.dataset.armed; b.textContent = 'Remove it from this browser'; }, 5000); return; }
  await clearDataset(); S.saved = false; history.replaceState(null, '', location.pathname); location.reload();
};

function start(ds) {
  S.ds = ds; searchIndex = null; S.colorOf.clear(); footer(); busy('Working out local times…');
  setTimeout(() => {
    S.v = derive(ds, S.tz);
    readHash();
    $('welcome').classList.add('hide'); $('dash').classList.remove('hide');
    busy(); render();
  }, 20);
}

// ---------- filter state <-> URL ----------
function writeHash() {
  const f = S.f, o = {};
  if (f.from != null) o.from = isoDay(f.from);
  if (f.to != null) o.to = isoDay(f.to);
  const k = [...f.kinds].sort().join(''); if (k !== '0') o.k = k;
  for (const [d, set] of Object.entries(f.sets)) if (set.size) o[d] = [...set].join('.');
  const h = new URLSearchParams(o).toString();
  const url = h ? `#${h}` : location.pathname + location.search;
  if ((location.hash || '') === (h ? `#${h}` : '')) return;
  if (S.push) history.pushState(null, '', url); else history.replaceState(null, '', url);
}
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1)); const f = emptyFilters();
  for (const [key, val] of p) {
    if (key === 'from') f.from = parseIso(val);
    else if (key === 'to') f.to = parseIso(val);
    else if (key === 'k') f.kinds = new Set([...val].map(Number).filter(x => x >= 0 && x < 3));
    else if (S.v.dims[key] && key !== 'kind') f.sets[key] = new Set(val.split('.').filter(x => /^\d+$/.test(x)).map(Number).filter(x => x < S.v.dims[key].size));
  }
  if (!f.kinds.size) f.kinds.add(0);
  if (f.from != null && f.to != null && f.from > f.to) [f.from, f.to] = [f.to, f.from];
  if (f.from != null && f.from <= S.v.minDay) f.from = null;
  if (f.to != null && f.to >= S.v.maxDay) f.to = null;
  if ((f.from != null && f.from > S.v.maxDay) || (f.to != null && f.to < S.v.minDay)) { f.from = null; f.to = null; }
  S.f = f;
}
addEventListener('hashchange', () => { if (S.v) { readHash(); render({ quiet: true }); } });
addEventListener('popstate', () => { if (S.v) { readHash(); render({ quiet: true }); } });

function toggle(dim, key, only = false) {
  const set = S.f.sets[dim] || (S.f.sets[dim] = new Set());
  if (set.has(key)) set.delete(key); else { if (only) set.clear(); set.add(key); }
  render();
}
function setRange(a, b) {
  if (a != null && b != null && a > b) [a, b] = [b, a];
  if (a != null && S.v && a <= S.v.minDay) a = null;
  if (b != null && S.v && b >= S.v.maxDay) b = null;
  if ((a != null && a > S.v.maxDay) || (b != null && b < S.v.minDay)) return;
  S.f.from = a; S.f.to = b; render();
}

// ---------- formatting ----------
const isPlays = () => S.metric === 'plays';
const valOf = (ms, plays) => (isPlays() ? plays : ms);
const valText = (ms, plays) => (isPlays() ? `${fmtInt(plays)} ${plays === 1 ? 'play' : 'plays'}` : fmtDuration(ms));
const playsLabel = () => (S.thr ? `plays of ${S.thr / 1000}s or more` : 'plays');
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
let pending = 0, lastFilters = null;
function filterKey() { return JSON.stringify([S.f.from, S.f.to, [...S.f.kinds].sort(), Object.entries(S.f.sets).filter(([, x]) => x.size).map(([k, x]) => [k, [...x].sort()])]); }
function render(opts = {}) {
  if (!S.v) return;
  S.pending = true;
  $('dash').classList.add('dimmed');
  const fk = document.activeElement?.dataset?.fk || (document.activeElement?.closest?.('#chips') ? 'chips' : null);
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(() => setTimeout(() => {
    const before = lastFilters;
    S.push = !opts.quiet && before != null;
    renderNow();
    S.push = false;
    $('dash').classList.remove('dimmed');
    S.pending = false;
    const now = filterKey();
    if (!opts.quiet && before != null && before !== now) {
      const s = summary(S.v, S.idx, S.thr);
      say(S.idx.length ? `${$('headline').textContent} ${fmtInt(s.rows)} streams.` : 'Nothing matches these filters.');
    }
    if (fk) {
      const t = fk === 'chips' ? ($('chips').querySelector('button') || $('q')) : document.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
      if (t) { t.tabIndex = 0; t.focus({ preventScroll: true }); }
    }
  }, 0));
}
function say(msg) { $('announce').textContent = ''; setTimeout(() => { $('announce').textContent = msg; }, 30); }
function renderNow() {
  const v = S.v; if (!v) return;
  S.idx = mask(v, S.f);
  S.span = span();
  writeHash();
  lastFilters = filterKey();
  renderFilters(); renderHero(); renderSpectrogram();
  for (const k of ['artist', 'album', 'song']) renderTop(k);
  renderTaste(); renderWeek(); renderCalendar(); renderYearMonth(); renderDiscover(); renderTreemap(); renderPivot(); renderHabits();
  S.logN = 50; renderLog();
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
  $('from').value = f.from != null ? isoDay(f.from) : ''; $('to').value = f.to != null ? isoDay(f.to) : '';
  $('from').min = $('to').min = isoDay(v.minDay); $('from').max = $('to').max = isoDay(v.maxDay);
  $('from').onchange = () => setRange(parseIso($('from').value), f.to);
  $('to').onchange = () => setRange(f.from, parseIso($('to').value));
  $('kinds').replaceChildren(...KIND_NAMES.map((name, k) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(f.kinds.has(k)) }, name);
    b.onclick = () => { if (f.kinds.has(k)) { if (f.kinds.size > 1) f.kinds.delete(k); } else f.kinds.add(k); render(); };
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
    if (one('song') != null) return v.dims.song.full(one('song'));
  }
  const kinds = [...f.kinds].sort().map(k => ['music', 'podcasts', 'audiobooks'][k]);
  const what = kinds.length === 1 ? kinds[0] : kinds.length === 2 ? `${kinds[0]} and ${kinds[1]}` : 'music, podcasts and audiobooks';
  return others ? `${what} matching your filters` : what;
}
const monthYear = (d) => { const c = civil(d); return `${MONTHS[c.m - 1]} ${c.y}`; };

function renderHero() {
  const v = S.v, idx = S.idx, s = summary(v, idx, S.thr);
  const [a, b] = S.span;
  const hours = s.ms / 3.6e6;
  const amount = isPlays() ? `${fmtInt(s.plays)} ${s.plays === 1 ? 'play' : 'plays'}` : hours >= 10 ? `${fmtInt(hours)} hours` : hours >= 1 ? `${hours.toFixed(1)} hours` : `${fmtInt(s.ms / 60000)} minutes`;
  const range = monthYear(a) === monthYear(b) ? monthYear(a) : `${monthYear(a)} to ${monthYear(b)}`;
  $('headline').textContent = idx.length ? `${amount} of ${subject()}, ${range}.` : 'Nothing matches these filters.';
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
    ? `${isPlays() ? fmtDuration(s.ms) + ' listened' : fmtInt(s.plays) + ' ' + playsLabel()} across ${fmtInt(s.days)} of ${fmtInt(days)} days. On a day you listened, it came to ${fmtDuration(s.days ? s.ms / s.days : 0)}.`
    : 'Remove a filter or widen the dates.';
  const pod = S.f.kinds.size === 1 && S.f.kinds.has(1), book = S.f.kinds.size === 1 && S.f.kinds.has(2);
  const stats = [
    [pod ? 'Shows' : book ? 'Books' : 'Artists', fmtInt(s.artists), pod || book ? '' : `${fmtInt(s.albums)} albums`],
    [pod ? 'Episodes' : book ? 'Chapters' : 'Songs', fmtInt(s.songs), s.songs ? `${(s.plays / s.songs).toFixed(1)} plays each on average` : ''],
    ['Skipped', s.rows ? `${Math.round((s.skips / s.rows) * 100)}%` : '–', 'of streams ended with Next'],
    ['Longest streak', streak ? `${fmtInt(streak)} ${streak === 1 ? 'day' : 'days'}` : '–', streak > 1 ? `ending ${fmtDay(sEnd)}` : ''],
    ['Biggest day', best != null ? (isPlays() ? `${fmtInt(bestVal)} plays` : fmtDuration(bestMs)) : '–', best != null ? fmtDay(best) : ''],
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
    onLayout: ({ perCol, height }) => {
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
  const g = groupBy(v, S.idx, d.col, d.size, S.thr);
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
  const sp = sparks(dimKey, keys);
  items.forEach((it, i) => { it.spark = sp[i]; });
  barList($(`l-${dimKey}`), {
    items, onPick: (k) => toggle(dimKey, k),
    tipLines: (it) => tipFor(d.full ? d.full(it.key) : it.name, it.ms, it.plays, [[peakYear(it.spark), 'was the peak year'], [it.active ? 'Click to remove the filter' : 'Click to filter by this']]),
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
  const top = ranked(groupBy(v, idx, ad.col, ad.size, S.thr), S.metric).slice(0, 8);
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
  let maxStack = 0; for (let k = 0; k < n; k++) { let t = 0; for (const s of series) t += s[k]; if (t > maxStack) maxStack = t; }
  const u = unitFor(maxStack);
  const norm = (arr) => [...arr].map((x, k) => (share ? (total[k] ? (x / total[k]) * 100 : 0) : x / u.div));
  const slots = slotsFor(top), pal = palette();
  const ss = top.map((k, i) => ({ name: ad.name(k), key: k, slot: slots.get(k), data: norm(series[i]) }));
  const fmtY = share ? (x) => (x > 0 && x < 1 ? '<1%' : `${Math.round(x)}%`) : u.fmt;
  const host = $('taste');
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', top.length ? `Stacked area chart of your top artists over time: ${ss.map(x => x.name).join(', ')}. The table below has the numbers.` : 'No listening in this selection.');
  chart(host, {
    aria: { enabled: false },
    legend: { type: 'scroll', top: 0, left: 0, right: 0, data: ss.map(s => s.name), pageIconSize: 14 },
    grid: { top: 40, left: 8, right: 16, bottom: 8, containLabel: true },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: cssVar('--ink-2'), type: 'solid', width: 1 } },
      formatter: (ps) => {
        const k = ps[0].dataIndex, rows = [...ps].sort((x, y) => y.value - x.value).filter(p => p.value > 0);
        let inTop = 0; for (const s of series) inTop += s[k];
        const rest = total[k] - inTop;
        return tipHtml([[list[k].label]]) + rows.map(p => `<div class="tt-r"><span class="tt-k c${ss[p.seriesIndex].slot}"></span><b>${esc(fmtY(p.value))}</b> <span>${esc(p.seriesName)}</span></div>`).join('')
          + `<div class="tt-r"><span class="tt-k c9"></span><b>${esc(share ? fmtY(total[k] ? (rest / total[k]) * 100 : 0) : fmtY(rest / u.div))}</b> <span>everyone else</span></div>`;
      },
    },
    xAxis: { type: 'category', data: list.map(x => x.label), boundaryGap: false, axisLabel: timeLabels(list, g), axisTick: { show: false } },
    yAxis: { type: 'value', axisLabel: { formatter: fmtY } },
    series: ss.map(s => ({
      name: s.name, type: 'line', stack: 'all', symbol: 'none', data: s.data,
      lineStyle: { width: 1, color: cssVar('--page') },
      areaStyle: { color: pal[s.slot - 1], opacity: 0.88 }, itemStyle: { color: pal[s.slot - 1] },
      emphasis: { focus: 'series' }, triggerLineEvent: true,
    })),
  }, { click: (p) => { const s = ss[p.seriesIndex]; if (s) toggle('artist', s.key); } });
  setTable('taste', () => ({
    columns: [g === 'day' ? 'Day' : g === 'week' ? 'Week' : 'Month', ...ss.map(s => s.name), 'Everyone else'],
    rows: list.map((x, k) => { let t = 0; for (const s of series) t += s[k]; return [{ text: x.label, onClick: () => setRange(Math.max(x.a, v.minDay), Math.min(x.b, v.maxDay)), title: 'Zoom to this period' }, ...ss.map(s => fmtY(s.data[k])), share ? fmtY(total[k] ? ((total[k] - t) / total[k]) * 100 : 0) : fmtY((total[k] - t) / u.div)]; }),
  }));
}

function renderWeek() {
  const v = S.v, idx = S.idx;
  const ms = new Float64Array(168), pl = new Uint32Array(168);
  for (let j = 0; j < idx.length; j++) { const i = idx[j], k = v.dow[i] * 24 + v.hour[i]; ms[k] += v.ms[i]; if (v.ms[i] >= S.thr) pl[k]++; }
  const data = []; let max = 0;
  for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) { const x = valOf(ms[d * 24 + h], pl[d * 24 + h]); data.push([h, d, x > 0 ? x : -1]); if (x > max) max = x; }
  const host = $('week');
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', 'Heatmap of listening by day of week and hour. The table below has the numbers.');
  chart(host, {
    aria: { enabled: false },
    grid: { top: 8, left: 8, right: 8, bottom: 44, containLabel: true },
    tooltip: { formatter: (p) => tipHtml(tipFor(`${DOW[p.value[1]]}, ${hourName(p.value[0])}`, ms[p.value[1] * 24 + p.value[0]], pl[p.value[1] * 24 + p.value[0]], [['Click to filter by this hour and day']])) },
    xAxis: { type: 'category', data: Array.from({ length: 24 }, (_, h) => hourName(h).replace(' ', '').toLowerCase()), axisLabel: { interval: 2, fontSize: 12 }, axisTick: { show: false }, axisLine: { show: false } },
    yAxis: { type: 'category', data: DOW, inverse: true, axisLabel: { fontSize: 12 } },
    visualMap: heatScale(max, (x) => valText(isPlays() ? 0 : x, isPlays() ? x : 0), { left: 'center', bottom: 0, min: 1e-9 }),
    series: [{ type: 'heatmap', data, itemStyle: { borderColor: cssVar('--page'), borderWidth: 2, borderRadius: 3 }, emphasis: { itemStyle: { borderColor: cssVar('--ink') } } }],
  }, { click: (p) => { if (p.value[2] <= 0) return; (S.f.sets.dow ||= new Set()).add(p.value[1]); (S.f.sets.hour ||= new Set()).add(p.value[0]); render(); } });
  setTable('week', () => ({ columns: ['Day', ...Array.from({ length: 24 }, (_, h) => hourName(h))], rows: DOW.map((d, i) => [{ text: d, onClick: () => toggle('dow', i), title: `Filter by ${d}` }, ...Array.from({ length: 24 }, (_, h) => shortVal(valOf(ms[i * 24 + h], pl[i * 24 + h])))]) }));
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
  const cell = Math.max(10, Math.min(24, Math.floor((w - 50) / 54)));
  host.style.height = `${cell * 7 + 84}px`;
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', `Calendar of ${y}, one square per day. The table below lists each day.`);
  const longDay = (d) => new Date(Date.UTC(1970, 0, 1 + d)).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  chart(host, {
    aria: { enabled: false },
    tooltip: { formatter: (p) => { const d = parseIso(p.value[0]); return tipHtml(tipFor(longDay(d), ms[d - d0], pl[d - d0], [['Click to zoom to this day']])); } },
    visualMap: heatScale(max, (x) => valText(isPlays() ? 0 : x, isPlays() ? x : 0), { left: 34, bottom: 0, min: 1e-9 }),
    calendar: {
      range: String(y), left: 34, right: 8, top: 24, cellSize: [cell, cell], orient: 'horizontal',
      itemStyle: { color: cssVar('--cell-empty'), borderColor: cssVar('--page'), borderWidth: 2 },
      splitLine: { show: false }, yearLabel: { show: false },
      dayLabel: { firstDay: 1, nameMap: ['S', 'M', 'T', 'W', 'T', 'F', 'S'], color: cssVar('--ink-2'), fontSize: 12 },
      monthLabel: { color: cssVar('--ink-2'), fontSize: 12 },
    },
    series: [{ type: 'heatmap', coordinateSystem: 'calendar', data }],
  }, { click: (p) => { const d = parseIso(p.value[0]); setRange(d, d); } });
  setTable('calendar', () => ({ columns: ['Day', isPlays() ? 'Plays' : 'Time'], rows: data.map(([d, x]) => [{ text: fmtDay(parseIso(d)), onClick: () => setRange(parseIso(d), parseIso(d)), title: 'Zoom to this day' }, valText(isPlays() ? 0 : x, isPlays() ? x : 0)]) }));
}

function renderYearMonth() {
  const v = S.v, idx = S.idx, ny = v.y1 - v.y0 + 1;
  const ms = Array.from({ length: ny }, () => new Float64Array(12)), pl = Array.from({ length: ny }, () => new Uint32Array(12));
  for (let j = 0; j < idx.length; j++) { const i = idx[j], r = v.year[i] - v.y0, c = v.dims.month.col[i] - 1; ms[r][c] += v.ms[i]; if (v.ms[i] >= S.thr) pl[r][c]++; }
  const yrs = Array.from({ length: ny }, (_, i) => String(v.y0 + i));
  heatmap($('yearmonth'), {
    rows: yrs, cols: MONTHS, values: (isPlays() ? pl : ms).map(r => [...r]), showValues: true, label: 'Listening by year and month', cornerLabel: 'Year',
    fmt: isPlays() ? compact : (x) => (x < 3.6e6 ? '<1h' : `${compact(x / 3.6e6)}h`),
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
  // The export's first month is left out: every artist is "new" then.
  const c0 = civil(v.minDay), firstMonth = c0.y * 12 + c0.m - 1;
  const ca = civil(a), cb = civil(b), m0 = Math.max(firstMonth + 1, ca.y * 12 + ca.m - 1), m1 = cb.y * 12 + cb.m - 1;
  const count = new Uint32Array(Math.max(0, m1 - m0 + 1)), finds = [];
  for (let k = 0; k < ad.size; k++) {
    if (!seen[k]) continue;
    const f = v.artistFirst[k]; if (f < a || f > b) continue;
    const c = civil(f), m = c.y * 12 + c.m - 1;
    if (m >= m0 && m <= m1) count[m - m0]++;
    finds.push(k);
  }
  const months = Array.from({ length: count.length }, (_, i) => { const m = m0 + i, y = Math.floor(m / 12), mo = (m % 12) + 1; return { a: daysFrom(y, mo, 1), b: daysFrom(mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1, 1) - 1, label: `${MONTHS[mo - 1]} ${y}` }; });
  const host = $('discover');
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', 'Bar chart of new artists per month. The table below has the numbers.');
  chart(host, {
    aria: { enabled: false },
    grid: { top: 16, left: 8, right: 12, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => tipHtml([[months[ps[0].dataIndex].label], [fmtInt(ps[0].value), ps[0].value === 1 ? 'new artist' : 'new artists'], ['Click to zoom to this month']]) },
    xAxis: { type: 'category', data: months.map(m => m.label), axisLabel: timeLabels(months, 'month'), axisTick: { show: false } },
    yAxis: { type: 'value', minInterval: 1 },
    series: [{ type: 'bar', data: [...count], barMaxWidth: 24, itemStyle: { color: cssVar('--series'), borderRadius: [4, 4, 0, 0] } }],
  }, { click: (p) => { const m = months[p.dataIndex]; setRange(Math.max(m.a, v.minDay), Math.min(m.b, v.maxDay)); } });
  setTable('discover', () => ({ columns: ['Month', 'New artists'], rows: months.map((m, i) => [{ text: m.label, onClick: () => setRange(Math.max(m.a, v.minDay), Math.min(m.b, v.maxDay)), title: 'Zoom to this month' }, fmtInt(count[i])]) }));
  finds.sort((x, y) => valOf(msBy[y], plBy[y]) - valOf(msBy[x], plBy[x]));
  const set = S.f.sets.artist;
  barList($('l-finds'), {
    items: finds.slice(0, 8).map(k => ({ key: k, name: ad.name(k), sub: `first played ${fmtDay(v.artistFirst[k])}`, value: valOf(msBy[k], plBy[k]), valueText: valText(msBy[k], plBy[k]), ms: msBy[k], plays: plBy[k], active: !!set && set.has(k) })),
    onPick: (k) => toggle('artist', k), empty: 'No first-time artists in this selection.',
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
      itemStyle: { color: S.colorOf.has(ar) ? pal[S.colorOf.get(ar) - 1] : other },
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
      label: { show: true, formatter: '{b}', color: '#ffffff', fontSize: 13, overflow: 'truncate', textShadowColor: 'rgba(0,0,0,0.6)', textShadowBlur: 4 },
      upperLabel: { show: true, height: 24, color: '#ffffff', textShadowColor: 'rgba(0,0,0,0.6)', textShadowBlur: 4 },
      itemStyle: { borderColor: cssVar('--page'), borderWidth: 2, gapWidth: 2 },
      levels: [
        { itemStyle: { borderWidth: 0, gapWidth: 3 } },
        { itemStyle: { gapWidth: 2 }, colorSaturation: [0.35, 0.55] },
        { itemStyle: { gapWidth: 1 }, colorSaturation: [0.3, 0.5] },
      ],
    }],
  }, { click: (p) => { if (p.data?.dim === 'song') toggle('song', p.data.key); } });
  setTable('treemap', () => {
    const rows = [];
    for (const [ar, A] of topA.slice(0, 25)) for (const [al, B] of [...A.albums.entries()].sort((x, y) => val(y[1]) - val(x[1])).slice(0, 5)) {
      rows.push([{ text: ad.name(ar), onClick: () => toggle('artist', ar), title: 'Filter by this artist' }, { text: D.albums[al], onClick: () => toggle('album', al), title: 'Filter by this album' }, valText(B.ms, B.pl)]);
    }
    return { columns: ['Artist', 'Album', isPlays() ? 'Plays' : 'Time'], rows };
  });
}

function renderPivot() {
  const v = S.v, rk = $('prow').value, ck = $('pcol').value, N = +$('pn').value, share = $('pshare').checked;
  const rd = v.dims[rk], cd = v.dims[ck];
  const g = groupBy(v, S.idx, rd.col, rd.size, S.thr);
  let rows = ranked(g, S.metric, rd.ordered ? rd.from : 0).slice(0, N);
  if (rd.ordered) rows.sort((a, b) => a - b);
  const cg = groupBy(v, S.idx, cd.col, cd.size, S.thr);
  const cols = []; for (let k = cd.ordered ? cd.from : 0; k < cd.size; k++) if (cg.any[k]) cols.push(k);
  if (!cd.ordered) cols.sort((a, b) => cg.ms[b] - cg.ms[a]);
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
    const startMs = (v.end[i] - Math.round(v.ms[i] / 1000)) * 1000;
    tr.append(el('td', {}, fmt.format(startMs)), el('td', {}, D.songs[tc.song[t]]), el('td', {}, D.artists[tc.artist[t]]), el('td', {}, D.albums[tc.album[t]]),
      el('td', { class: 'num' }, fmtClock(v.ms[i])), el('td', {}, D.devices[S.ds.cols.device[i]]), el('td', {}, v.dims.rend.name(S.ds.cols.rend[i])));
    body.append(tr);
  }
  const thead = el('thead'); thead.append(head);
  $('log').replaceChildren(thead, body);
  $('loghint').textContent = `${fmtInt(idx.length)} streams match. Times are in ${S.tz.replace(/_/g, ' ')}.`;
  $('logmore').classList.toggle('hide', n >= idx.length);
  $('logmore').onclick = () => { S.logN += 200; renderLog(); };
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
$('q').addEventListener('input', () => {
  const q = $('q').value.trim().toLowerCase(), box = $('qres');
  if (q.length < 2 || !S.v) { box.classList.add('hide'); return; }
  searchIndex ||= buildSearch();
  const hits = []; for (const it of searchIndex) { if (it.text.includes(q)) { hits.push(it); if (hits.length >= 12) break; } }
  box.replaceChildren(...(hits.length ? hits.map(h => {
    const d = S.v.dims[h.dk];
    const label = h.kind === 0 ? d.label : h.dk === 'song' ? (h.kind === 1 ? 'Episode' : 'Chapter') : (h.kind === 1 ? 'Podcast' : 'Audiobook');
    const b = el('button', { type: 'button' });
    b.append(el('span', { class: 'qk' }, label), el('span', {}, d.full ? d.full(h.k) : d.name(h.k)), el('span', { class: 'qv' }, fmtDuration(h.ms)));
    b.onclick = () => { $('q').value = ''; box.classList.add('hide'); S.f.kinds.add(h.kind); toggle(h.dk, h.k); };
    return b;
  }) : [el('p', { class: 'empty' }, 'No artist, album or song matches.')]));
  box.classList.remove('hide');
  $('qcount').textContent = hits.length ? `${hits.length} matches. Press the down arrow to choose one.` : 'No matches.';
});
$('q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('qres').querySelector('button')?.click();
  if (e.key === 'Escape') $('qres').classList.add('hide');
  if (e.key === 'ArrowDown') { e.preventDefault(); $('qres').querySelector('button')?.focus(); }
});
$('qres').addEventListener('keydown', (e) => {
  const bs = [...$('qres').querySelectorAll('button')], i = bs.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); bs[Math.min(bs.length - 1, i + 1)]?.focus(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) $('q').focus(); else bs[i - 1].focus(); }
  if (e.key === 'Escape') { $('qres').classList.add('hide'); $('q').focus(); }
});
document.addEventListener('click', (e) => { if (!e.target.closest('.search')) $('qres').classList.add('hide'); });

let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (S.v) { renderSpectrogram(); renderCalendar(); resizeAll(); } }, 150); });
addEventListener('scroll', () => tip(null, null), { passive: true });
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--toph', `${Math.ceil(e.target.getBoundingClientRect().height)}px`)).observe($('top'));

// ---------- boot ----------
(async () => {
  const ds = await loadDataset();
  if (ds && ds.version === 2) { S.saved = true; start(ds); }
  else { if (ds) clearDataset().catch(() => {}); $('welcome').classList.remove('hide'); }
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
