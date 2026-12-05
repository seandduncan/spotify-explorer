import { loadDataset, saveDataset, clearDataset } from './store.js';
import { derive, mask, groupBy, ranked, summary, emptyFilters, civil, daysFrom, fmtDay, isoDay, parseIso, DOW, MONTHS, KIND_NAMES, hourName } from './data.js';
import { el, tip, timeline, heatmap, barList, fmtInt, compact, fmtDuration } from './charts.js';

const $ = (id) => document.getElementById(id);
const DEFAULT_TZ = 'America/New_York';
let searchIndex = null;
const S = {
  ds: null, v: null, f: emptyFilters(),
  metric: localStorage.getItem('metric') || 'ms',
  thr: +(localStorage.getItem('thr') ?? 30000),
  tz: localStorage.getItem('tz') || DEFAULT_TZ,
  gran: 'auto', listN: { artist: 10, album: 10, song: 10 },
  logOrder: 'new', logN: 50, idx: null,
};

// ---------- theme ----------
const theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
const setTheme = (t) => { document.documentElement.dataset.theme = t; $('theme').textContent = t === 'dark' ? 'Light mode' : 'Dark mode'; };
setTheme(theme);
$('theme').onclick = () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(t); localStorage.setItem('theme', t); if (S.v) render();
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
wireSeg($('metric'), () => S.metric, (v) => { S.metric = v; localStorage.setItem('metric', v); render(); });
wireSeg($('logorder'), () => S.logOrder, (v) => { S.logOrder = v; S.logN = 50; renderLog(); });
$('thr').value = String(S.thr);
$('thr').onchange = () => { S.thr = +$('thr').value; localStorage.setItem('thr', S.thr); render(); };

const zones = (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [DEFAULT_TZ]);
if (!zones.includes(S.tz)) zones.unshift(S.tz);
$('tz').replaceChildren(...zones.map(z => el('option', { value: z }, z.replace(/_/g, ' '))));
$('tz').value = S.tz;
$('tz').onchange = () => { S.tz = $('tz').value; localStorage.setItem('tz', S.tz); busy('Recomputing local times…'); setTimeout(() => { S.v = derive(S.ds, S.tz); busy(); render(); }, 20); };

for (const b of document.querySelectorAll('button.more')) {
  b.onclick = () => { const k = b.dataset.list; S.listN[k] = S.listN[k] === 10 ? 100 : 10; b.textContent = S.listN[k] === 10 ? 'Show 100' : 'Show 10'; renderLists(); };
}

const PIVOT_ROWS = ['artist', 'album', 'song', 'platform', 'device', 'country', 'rend', 'rstart', 'year', 'dow', 'hour'];
const PIVOT_COLS = ['year', 'month', 'dow', 'hour', 'platform', 'shuffle'];
$('prow').replaceChildren(...PIVOT_ROWS.map(k => el('option', { value: k }, labelOf(k))));
$('pcol').replaceChildren(...PIVOT_COLS.map(k => el('option', { value: k }, labelOf(k))));
$('prow').value = 'artist'; $('pcol').value = 'year';
for (const id of ['prow', 'pcol', 'pn', 'pshare']) $(id).onchange = () => renderPivot();
function labelOf(k) {
  return { artist: 'Artist', album: 'Album', song: 'Song', platform: 'Platform', device: 'Device', country: 'Country', rend: 'How it ended', rstart: 'How it started', year: 'Year', month: 'Month of year', dow: 'Day of week', hour: 'Hour of day', shuffle: 'Shuffle' }[k];
}

// ---------- import ----------
function busy(msg) { $('busy').textContent = msg || ''; $('busy').classList.toggle('hide', !msg); }
function importFiles(files) {
  if (!files || !files.length) return;
  const w = new Worker(new URL('./ingest-worker.js', import.meta.url), { type: 'module' });
  const say = (m) => { $('progress').textContent = m; busy(m); };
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
  const fail = (msg) => {
    w.terminate();
    if (S.ds) { busy(msg); setTimeout(() => busy(), 6000); } else { busy(); $('progress').textContent = msg; $('welcome').classList.remove('hide'); }
  };
  w.onerror = (e) => { e.preventDefault(); fail('Could not read that file. Pick the my_spotify_data.zip export, or the JSON files inside it.'); };
  w.postMessage({ files: [...files] });
}
$('file').onchange = (e) => importFiles(e.target.files);
$('file2').onchange = (e) => importFiles(e.target.files);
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
    ? 'Your data is saved in this browser only (never uploaded).'
    : 'Your data lives only in this tab. Nothing is uploaded or saved; closing the tab clears it.';
  $('forget').classList.toggle('hide', !S.saved); $('saveNow').classList.toggle('hide', !!S.saved);
}
$('saveNow').onclick = () => remember(S.ds);
$('forget').onclick = async () => { await clearDataset(); S.saved = false; history.replaceState(null, '', location.pathname); location.reload(); };

function start(ds) {
  S.ds = ds; searchIndex = null; footer(); busy('Working out local times…');
  setTimeout(() => {
    S.v = derive(ds, S.tz);
    readHash();
    $('welcome').classList.add('hide'); $('dash').classList.remove('hide');
    $('dsinfo').textContent = `${fmtInt(ds.n)} plays · ${fmtDay(S.v.minDay)} to ${fmtDay(S.v.maxDay)}`;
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
  history.replaceState(null, '', h ? `#${h}` : location.pathname + location.search);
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
  S.f = f;
}
addEventListener('hashchange', () => { if (S.v) { readHash(); render(); } });

function toggle(dim, key, only = false) {
  const set = S.f.sets[dim] || (S.f.sets[dim] = new Set());
  if (set.has(key)) set.delete(key); else { if (only) set.clear(); set.add(key); }
  render();
}
function setRange(a, b) {
  if (a != null && b != null && a > b) [a, b] = [b, a];
  S.f.from = a; S.f.to = b; render();
}

// ---------- formatting ----------
const isPlays = () => S.metric === 'plays';
const valText = (ms, plays) => (isPlays() ? `${fmtInt(plays)} ${plays === 1 ? 'play' : 'plays'}` : fmtDuration(ms));
const tipFor = (title, ms, plays, extra = []) => [[title], [fmtDuration(ms), 'listened'], [fmtInt(plays), S.thr ? `plays (${S.thr / 1000}s or more)` : 'plays'], ...extra];
function axisFmt(maxVal) {
  if (isPlays()) return (v) => compact(v);
  if (maxVal >= 5 * 3.6e6) return (v) => `${compact(v / 3.6e6)}h`;
  return (v) => `${compact(v / 60000)}m`;
}

// ---------- render ----------
function render() {
  const v = S.v; if (!v) return;
  writeHash();
  S.idx = mask(v, S.f);
  renderFilters(); renderKpis(); renderTimeline(); renderHeatmaps(); renderLists(); renderPivot(); renderSmall(); S.logN = 50; renderLog();
}

function renderFilters() {
  const v = S.v, f = S.f;
  const years = []; for (let y = v.y1; y >= v.y0; y--) years.push([`y${y}`, String(y)]);
  const cur = f.from == null && f.to == null ? 'all' : (() => {
    const c = f.from != null && civil(f.from);
    if (c && c.m === 1 && c.d === 1 && f.to === daysFrom(c.y, 12, 31)) return `y${c.y}`;
    return '';
  })();
  seg($('presets'), [['all', 'All time'], ['365', 'Last 12 months'], ['90', 'Last 90 days'], ...years], cur, (p) => {
    if (p === 'all') setRange(null, null);
    else if (p[0] === 'y') { const y = +p.slice(1); setRange(daysFrom(y, 1, 1), daysFrom(y, 12, 31)); }
    else setRange(v.maxDay - +p + 1, v.maxDay);
  });
  $('from').value = f.from != null ? isoDay(f.from) : ''; $('to').value = f.to != null ? isoDay(f.to) : '';
  $('from').min = $('to').min = isoDay(v.minDay); $('from').max = $('to').max = isoDay(v.maxDay);
  $('from').onchange = () => setRange(parseIso($('from').value), f.to);
  $('to').onchange = () => setRange(f.from, parseIso($('to').value));
  // type toggles (multi-select)
  const kh = $('kinds'); kh.replaceChildren(...KIND_NAMES.map((name, k) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(f.kinds.has(k)) }, name);
    b.onclick = () => { if (f.kinds.has(k)) { if (f.kinds.size > 1) f.kinds.delete(k); } else f.kinds.add(k); render(); };
    return b;
  }));
  // chips
  const chips = [];
  if (f.from != null || f.to != null) chips.push([`${f.from != null ? fmtDay(f.from) : 'Start'} – ${f.to != null ? fmtDay(f.to) : 'Now'}`, () => setRange(null, null)]);
  for (const [d, set] of Object.entries(f.sets)) for (const k of set) {
    const dim = v.dims[d]; if (!dim) continue;
    chips.push([`${dim.label}: ${dim.full ? dim.full(k) : dim.name(k)}`, () => { set.delete(k); render(); }]);
  }
  const host = $('chips');
  host.replaceChildren(...chips.map(([text, off]) => {
    const b = el('button', { type: 'button', class: 'chip', 'aria-label': `Remove filter ${text}` });
    b.append(el('span', {}, text), el('span', { class: 'x', 'aria-hidden': 'true' }, '×'));
    b.onclick = off; return b;
  }));
  if (chips.length) { const c = el('button', { type: 'button', class: 'link' }, 'Clear all'); c.onclick = () => { const k = f.kinds; S.f = emptyFilters(); S.f.kinds = k; render(); }; host.append(c); }
  else host.append(el('span', { class: 'hint' }, 'Click any bar, cell or row below to filter by it. Filters stack.'));
}

function renderKpis() {
  const s = summary(S.v, S.idx, S.thr);
  const span = s.first != null ? s.last - s.first + 1 : 0;
  const tiles = [
    ['Time listened', fmtInt(s.ms / 3.6e6) + ' h', `${fmtInt(s.ms / 60000)} minutes`, true],
    ['Plays', compact(s.plays), S.thr ? `${S.thr / 1000}s or longer, of ${fmtInt(s.rows)} streams` : 'all streams'],
    ['Artists', fmtInt(s.artists), `${fmtInt(s.albums)} albums`],
    ['Songs', fmtInt(s.songs), s.plays ? `${(s.plays / Math.max(1, s.songs)).toFixed(1)} plays per song` : ''],
    ['Per active day', fmtDuration(s.days ? s.ms / s.days : 0), `${fmtInt(s.days)} of ${fmtInt(span)} days`],
    ['Skipped', s.rows ? `${Math.round((s.skips / s.rows) * 100)}%` : '–', 'ended with the next button'],
    ['First and last', s.first != null ? fmtDay(s.first) : '–', s.last != null ? `to ${fmtDay(s.last)}` : ''],
  ];
  $('kpis').replaceChildren(...tiles.map(([label, value, sub, hero]) => {
    const d = el('div', { class: hero ? 'kpi hero' : 'kpi' });
    d.append(el('div', { class: 'kl' }, label), el('div', { class: 'kv' }, value), el('div', { class: 'ks' }, sub));
    return d;
  }));
}

function renderTimeline() {
  const v = S.v, idx = S.idx;
  let lo = Infinity, hi = -Infinity;
  if (S.f.from == null || S.f.to == null) for (let j = 0; j < idx.length; j++) { const d = v.day[idx[j]]; if (d < lo) lo = d; if (d > hi) hi = d; }
  if (!idx.length) { lo = v.minDay; hi = v.maxDay; }
  const a = Math.max(v.minDay, S.f.from ?? lo), b = Math.min(v.maxDay, S.f.to ?? hi);
  const span = b - a + 1;
  let g = S.gran;
  if (g === 'auto') g = span <= 120 ? 'day' : span <= 900 ? 'week' : span <= 365 * 12 ? 'month' : 'year';
  seg($('gran'), [['auto', `Auto (${g})`], ['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']], S.gran, (x) => { S.gran = x; renderTimeline(); });
  const ca = civil(a), cb = civil(b);
  let keyOf, buckets = [], base;
  if (g === 'day') { base = a; keyOf = (i) => v.day[i] - a; for (let d = a; d <= b; d++) buckets.push({ a: d, b: d, label: fmtDay(d), ...(() => { const c = civil(d); return { short: c.d === 1 ? `${MONTHS[c.m - 1]} ${c.y}` : `${MONTHS[c.m - 1]} ${c.d}`, major: c.d === 1 || c.d === 15 }; })() }); }
  else if (g === 'week') { base = Math.floor((a - 4) / 7); keyOf = (i) => v.week[i] - base; for (let w = base; w <= Math.floor((b - 4) / 7); w++) { const d0 = w * 7 + 4; buckets.push({ a: d0, b: d0 + 6, label: `Week of ${fmtDay(d0)}`, ...(() => { const c = civil(d0), c1 = civil(d0 - 7); return { short: `${MONTHS[c.m - 1]} ${c.y}`, major: c.m !== c1.m }; })() }); } }
  else if (g === 'month') { base = (ca.y - v.y0) * 12 + ca.m - 1; keyOf = (i) => v.ym[i] - base; for (let m = base; m <= (cb.y - v.y0) * 12 + cb.m - 1; m++) { const y = v.y0 + Math.floor(m / 12), mo = m % 12 + 1; buckets.push({ a: daysFrom(y, mo, 1), b: daysFrom(mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1, 1) - 1, label: `${MONTHS[mo - 1]} ${y}`, short: String(y), major: mo === 1 }); } }
  else { base = ca.y; keyOf = (i) => v.year[i] - base; for (let y = ca.y; y <= cb.y; y++) buckets.push({ a: daysFrom(y, 1, 1), b: daysFrom(y, 12, 31), label: String(y) }); }
  const ms = new Float64Array(buckets.length), plays = new Uint32Array(buckets.length);
  for (let j = 0; j < idx.length; j++) { const i = idx[j], k = keyOf(i); if (k < 0 || k >= buckets.length) continue; ms[k] += v.ms[i]; if (v.ms[i] >= S.thr) plays[k]++; }
  buckets.forEach((bk, k) => { bk.ms = ms[k]; bk.plays = plays[k]; bk.value = isPlays() ? plays[k] : ms[k]; });
  const max = Math.max(1, ...buckets.map(x => x.value));
  timeline($('timeline'), {
    buckets, fmt: axisFmt(max),
    tipLines: (bk) => tipFor(bk.label, bk.ms, bk.plays),
    label: `Listening ${isPlays() ? 'plays' : 'time'} by ${g}, ${fmtDay(a)} to ${fmtDay(b)}`,
    onRange: (x, y) => { x = Math.max(x, v.minDay); y = Math.min(y, v.maxDay); if (x <= y) setRange(x, y); },
    onPick: (bk) => { const x = Math.max(bk.a, v.minDay), y = Math.min(bk.b, v.maxDay); if (bk.a !== bk.b && x <= y) setRange(x, y); },
  });
}

function grid2(rowsCol, rowsN, rowsBase, colsCol, colsN, colsBase) {
  const v = S.v, idx = S.idx;
  const ms = Array.from({ length: rowsN }, () => new Float64Array(colsN));
  const pl = Array.from({ length: rowsN }, () => new Uint32Array(colsN));
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], r = rowsCol[i] - rowsBase, c = colsCol[i] - colsBase;
    if (r < 0 || r >= rowsN || c < 0 || c >= colsN) continue;
    ms[r][c] += v.ms[i]; if (v.ms[i] >= S.thr) pl[r][c]++;
  }
  return { ms, pl, val: isPlays() ? pl.map(a => [...a]) : ms.map(a => [...a]) };
}

function renderHeatmaps() {
  const v = S.v;
  const dh = grid2(v.dow, 7, 0, v.hour, 24, 0);
  heatmap($('dowhour'), {
    rows: DOW, cols: Array.from({ length: 24 }, (_, h) => (h % 3 ? '' : hourName(h).replace(' ', ''))), colNames: Array.from({ length: 24 }, (_, h) => hourName(h)), values: dh.val, label: 'Listening by day of week and hour',
    tipLines: (r, c) => tipFor(`${DOW[r]}, ${hourName(c)}`, dh.ms[r][c], dh.pl[r][c]),
    onCell: (r, c) => { S.f.sets.dow = new Set([r]); S.f.sets.hour = new Set([c]); render(); },
    onRow: (r) => toggle('dow', r), onCol: (c) => toggle('hour', c),
  });
  const ny = v.y1 - v.y0 + 1;
  const ym = grid2(v.year, ny, v.y0, v.dims.month.col, 12, 1);
  const yrs = Array.from({ length: ny }, (_, i) => String(v.y0 + i));
  heatmap($('yearmonth'), {
    rows: yrs, cols: MONTHS, values: ym.val, showValues: true, label: 'Listening by year and month', fmt: isPlays() ? compact : (x) => (x < 3.6e6 ? '<1' : compact(x / 3.6e6)),
    tipLines: (r, c) => tipFor(`${MONTHS[c]} ${yrs[r]}`, ym.ms[r][c], ym.pl[r][c]),
    onCell: (r, c) => { const y = v.y0 + r; setRange(Math.max(v.minDay, daysFrom(y, c + 1, 1)), Math.min(v.maxDay, daysFrom(c === 11 ? y + 1 : y, c === 11 ? 1 : c + 2, 1) - 1)); },
    onRow: (r) => { const y = v.y0 + r; setRange(Math.max(v.minDay, daysFrom(y, 1, 1)), Math.min(v.maxDay, daysFrom(y, 12, 31))); },
    onCol: (c) => toggle('month', c + 1),
  });
}

function listItems(dimKey, limit) {
  const v = S.v, d = v.dims[dimKey];
  const g = groupBy(v, S.idx, d.col, d.size, S.thr);
  const keys = ranked(g, S.metric, d.ordered ? d.from : 0).slice(0, limit);
  const set = S.f.sets[dimKey];
  return keys.map(k => ({
    key: k, name: d.name(k), sub: d.sub ? d.sub(k) : null,
    value: isPlays() ? g.plays[k] : g.ms[k], valueText: valText(g.ms[k], g.plays[k]),
    ms: g.ms[k], plays: g.plays[k], active: !!set && set.has(k),
  }));
}
function renderList(dimKey, limit) {
  const d = S.v.dims[dimKey];
  barList($(`l-${dimKey}`), {
    items: listItems(dimKey, limit),
    onPick: (k) => toggle(dimKey, k),
    tipLines: (it) => tipFor(d.full ? d.full(it.key) : it.name, it.ms, it.plays, [[it.active ? 'Click to remove filter' : 'Click to filter']]),
  });
}
function renderLists() { for (const k of ['artist', 'album', 'song']) renderList(k, S.listN[k]); }
function renderSmall() { for (const k of ['platform', 'device', 'country', 'rstart', 'rend', 'shuffle']) renderList(k, 12); }

function renderPivot() {
  const v = S.v, rk = $('prow').value, ck = $('pcol').value, N = +$('pn').value, share = $('pshare').checked;
  const rd = v.dims[rk], cd = v.dims[ck];
  const g = groupBy(v, S.idx, rd.col, rd.size, S.thr);
  let rows = ranked(g, S.metric, rd.ordered ? rd.from : 0);
  rows = rows.slice(0, N);
  if (rd.ordered) rows.sort((a, b) => a - b);
  // which columns have data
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
  const values = raw.map((row) => { const tot = row.reduce((a, b) => a + b, 0) || 1; return [...row].map(x => (share ? x / tot : x)); });
  const fmt = share ? (x) => (x < 0.005 ? '<1' : `${Math.round(x * 100)}`) : isPlays() ? compact : (x) => (x >= 3.6e6 ? compact(x / 3.6e6) : x < 3.6e5 ? '<.1' : `${(x / 3.6e6).toFixed(1)}`);
  const unit = share ? '% of row' : isPlays() ? 'plays' : 'hours';
  $('pivot').dataset.unit = unit;
  const rowName = (k) => (rd.full ? rd.full(k) : rd.name(k));
  heatmap($('pivot'), {
    rows: rows.map(rowName), cols: cols.map(k => cd.name(k)), values, showValues: true, fmt, cellW: 34, label: `${rd.label} by ${cd.label}`,
    tipLines: (r, c) => tipFor(`${rowName(rows[r])} · ${cd.name(cols[c])}`, ms[r][c], pl[r][c], share ? [[`${Math.round(values[r][c] * 100)}%`, 'of this row']] : []),
    onCell: (r, c) => { (S.f.sets[rk] ||= new Set()).add(rows[r]); (S.f.sets[ck] ||= new Set()).add(cols[c]); render(); },
    onRow: (r) => toggle(rk, rows[r]), onCol: (c) => toggle(ck, cols[c]),
  });
  const cap = el('p', { class: 'hint' }, `Cells show ${unit}. Rows are the top ${rows.length} by ${isPlays() ? 'plays' : 'time'}${rd.ordered ? ', in order' : ''}.`);
  $('pivot').prepend(cap);
}

function renderLog() {
  const v = S.v, idx = S.idx, D = S.ds.dims, tc = S.ds.trackCols;
  let order;
  if (S.logOrder === 'new') order = (j) => idx[idx.length - 1 - j];
  else if (S.logOrder === 'old') order = (j) => idx[j];
  else {
    if (!S._long || S._longFor !== idx) { S._long = Int32Array.from(idx).sort((a, b) => v.ms[b] - v.ms[a]); S._longFor = idx; }
    order = (j) => S._long[j];
  }
  const n = Math.min(S.logN, idx.length);
  const tz = new Intl.DateTimeFormat('en-US', { timeZone: S.tz, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', weekday: 'short' });
  const head = el('tr'); for (const h of ['Started', 'Song', 'Artist', 'Album', 'Played', 'Platform', 'Ended']) head.append(el('th', { scope: 'col' }, h));
  const body = el('tbody');
  for (let j = 0; j < n; j++) {
    const i = order(j), t = S.ds.cols.track[i];
    const tr = el('tr');
    const start = (v.end[i] - Math.round(v.ms[i] / 1000)) * 1000;
    tr.append(el('td', { class: 'nowrap' }, tz.format(start)), el('td', {}, D.songs[tc.song[t]]), el('td', {}, D.artists[tc.artist[t]]), el('td', {}, D.albums[tc.album[t]]),
      el('td', { class: 'num' }, fmtClock(v.ms[i])), el('td', {}, D.devices[S.ds.cols.device[i]]), el('td', {}, v.dims.rend.name(S.ds.cols.rend[i])));
    body.append(tr);
  }
  $('log').replaceChildren(el('thead'), body); $('log').firstChild.append(head);
  $('loghint').textContent = `${fmtInt(idx.length)} streams match. Times are in ${S.tz.replace(/_/g, ' ')}.`;
  $('logmore').classList.toggle('hide', n >= idx.length);
  $('logmore').onclick = () => { S.logN += 200; renderLog(); };
}
const fmtClock = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// ---------- search ----------
function buildSearch() {
  const v = S.v, out = [];
  for (const dk of ['artist', 'album', 'song']) {
    const d = v.dims[dk];
    const g = groupBy(v, mask(v, { ...emptyFilters(), kinds: new Set([0, 1, 2]) }), d.col, d.size, 0);
    const tc = S.ds.trackCols, kindOf = new Uint8Array(d.size);
    const keyCol = dk === 'artist' ? tc.artist : dk === 'album' ? tc.album : tc.song;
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
    const b = el('button', { type: 'button' });
    b.append(el('span', { class: 'qk' }, h.kind ? KIND_NAMES[h.kind].replace(/s$/, '') : d.label), el('span', {}, d.full ? d.full(h.k) : d.name(h.k)), el('span', { class: 'qv' }, fmtDuration(h.ms)));
    b.onclick = () => { $('q').value = ''; box.classList.add('hide'); S.f.kinds.add(h.kind); toggle(h.dk, h.k); };
    return b;
  }) : [el('p', { class: 'empty' }, 'No matches.')]));
  box.classList.remove('hide');
  $('qcount').textContent = hits.length ? `${hits.length} matches. Use the down arrow to choose.` : 'No matches.';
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

let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => S.v && renderTimeline(), 150); });
addEventListener('scroll', () => tip(null, null), { passive: true });

// ---------- boot ----------
(async () => {
  const ds = await loadDataset();
  if (ds && ds.version === 2) { S.saved = true; start(ds); }
  else { if (ds) clearDataset().catch(() => {}); $('welcome').classList.remove('hide'); }
})();
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--toph', `${Math.ceil(e.target.getBoundingClientRect().height)}px`)).observe(document.querySelector('.top'));
