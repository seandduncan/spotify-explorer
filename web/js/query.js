// Query: build your own chart. One row reads like a sentence (what to measure, from which plays, grouped by what,
// which values to show, over what time step), then pick how to see it: bars, lines, area, share, a ranked top list,
// a table or a heatmap. Modelled on the DRUIDS metric query editor and its widget types (behaviour, not looks).
// The "from" part is the app's own filters (the same chips and facets), so there is one source of truth for which
// plays count; "Show" only decides which series are drawn. Every part of the query lives in the URL.
import { S, act, cssVar, buckets, timeLabels, colorSlot, rangeName, cap, words, heatScale, pct, fromTo, fieldColors, getPicks, isPicked, otherName, isPlays } from './core.js';
import { el, fmtInt, fmtDuration, compact, tapGate } from './charts.js';
import { mask, without, groupBy, KIND_NAMES } from './data.js';
import { grid } from './table.js';
import { chart, palette, esc } from './viz.js';
import { tableView } from './overview.js';

// ---------------------------------------------------------------- the query model

const MEASURES = ['ms', 'plays', 'skips', 'skiprate', 'artists', 'albums', 'songs', 'days'];
const ADDITIVE = new Set(['ms', 'plays', 'skips']); // these add up, so they can stack and show a share
const FIELDS = ['artist', 'album', 'song', 'year', 'month', 'dow', 'hour', 'platform', 'device', 'country', 'rstart', 'rend', 'shuffle', 'skipped', 'kind'];
const ENTITY = new Set(['artist', 'album', 'song']);
const TOPS = [5, 8, 10, 20, 50];
const STEPS = [['auto', 'Auto'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']];
const VIZ = [['bars', 'Bars'], ['lines', 'Lines'], ['area', 'Area'], ['share', 'Share'], ['top', 'Top list'], ['table', 'Table'], ['heat', 'Heatmap']];
const OVER_TIME = new Set(['bars', 'lines', 'area', 'share', 'heat']);
const MAX_COLOURED = 8; // the palette has eight validated hues; a ninth is never made up
const MAX_CHOSEN = 20;
// Everything else is left out of charts over time when the drawn values are under this part of listening (the
// explorer timelines' rule for "Everyone else"), because the grey block would flatten them.
const SMALL_SHARE = 0.25;

// The measure follows the app's Time/Plays switch until the query picks its own.
export const qDefault = () => ({ m: isPlays() ? 'plays' : 'ms', g: 'artist', n: 8, k: null, o: false, t: 'auto', v: 'bars' });
// o: false (Everything else off), true (on, unless it would flatten the values drawn), 'show' (on, always).

// Any S.q (from the URL, an example, or another page's "Open in Query") made whole: missing or unknown parts take
// their defaults, chosen ids the export doesn't have are dropped, and a measure that doesn't add up never stacks.
function qFix(q0) {
  const d = qDefault(), q = { ...d };
  for (const k of Object.keys(d)) if (q0 && q0[k] !== undefined) q[k] = q0[k];
  if (!MEASURES.includes(q.m)) q.m = d.m;
  if (q.g !== null && !FIELDS.includes(q.g)) q.g = d.g;
  if (!TOPS.includes(q.n)) q.n = d.n;
  const size = q.g && S.v ? S.v.dims[q.g].size : 0;
  q.k = q.g && Array.isArray(q.k) ? [...new Set(q.k.filter(x => Number.isInteger(x) && x >= 0 && x < size))].slice(0, MAX_CHOSEN) : null;
  if (q.o !== true && q.o !== 'show') q.o = false;
  if (!STEPS.some(s => s[0] === q.t)) q.t = d.t;
  if (!VIZ.some(s => s[0] === q.v)) q.v = d.v;
  if (!ADDITIVE.has(q.m) && (q.v === 'area' || q.v === 'share')) q.v = 'lines';
  return q;
}
// A field's own picked colours, as chosen values (in pick order), when it has any and they are what its colours mean.
function picksFor(g) {
  if (!g || !isPicked(g) || ((g === 'album' || g === 'song') && S.tlBy !== g)) return null;
  const p = getPicks(g);
  return p && p.length ? p.map(x => x[0]) : null;
}
// A query that opens without saying what to show (no qk or qn) shows the field's picked values, if it has picks.
let fresh = true;
function Q() {
  if (!S.q) { S.q = qDefault(); fresh = true; }
  const q = qFix(S.q);
  if (fresh && S.v) { fresh = false; if (q.g && !q.k) q.k = picksFor(q.g); }
  if (JSON.stringify(q) !== JSON.stringify(S.q)) S.q = q;
  return S.q;
}

// URL: qm measure, qg group (none for no grouping), qn top N, qk chosen values (dot-separated ids; present means
// "Chosen values"), qo=1 adds Everything else (qo=2 even when it would flatten the rest), qt time step, qv
// visualization. Defaults are left out, except qn when the field has picks (so Top N isn't read as "the picks").
export function qParams(q = Q()) {
  const o = {}, d = qDefault();
  if (q.m !== d.m) o.qm = q.m;
  if (q.g !== 'artist') o.qg = q.g || 'none';
  if (q.g && q.k) o.qk = q.k.join('.');
  else if (q.n !== d.n || picksFor(q.g)) o.qn = String(q.n);
  if (q.o) o.qo = q.o === 'show' ? '2' : '1';
  if (q.t !== 'auto') o.qt = q.t;
  if (q.v !== 'bars') o.qv = q.v;
  return o;
}
export function qRead(p, sameData) {
  const q = qDefault();
  if (MEASURES.includes(p.get('qm'))) q.m = p.get('qm');
  const g = p.get('qg'); if (g === 'none') q.g = null; else if (FIELDS.includes(g)) q.g = g;
  if (TOPS.includes(+p.get('qn'))) q.n = +p.get('qn');
  if (q.g && sameData && p.has('qk')) q.k = p.get('qk').split('.').filter(x => /^\d+$/.test(x)).map(Number);
  q.o = p.get('qo') === '2' ? 'show' : p.get('qo') === '1';
  if (STEPS.some(s => s[0] === p.get('qt'))) q.t = p.get('qt');
  if (VIZ.some(s => s[0] === p.get('qv'))) q.v = p.get('qv');
  fresh = !p.has('qk') && !p.has('qn');
  return qFix(q);
}
// A new export: nothing of the last one's query (chosen ids, open panel, table sort) carries over.
export function qReset() {
  S.q = null; fresh = true; memo = { key: '', r: null }; fcache = { key: '', val: null };
  ui = { panel: null, field: 'artist', addQ: '', pickQ: '', tsort: null, said: '', edit: false };
}

// ---------------------------------------------------------------- names and units

const fieldLabel = (f) => { const w = words(); return ENTITY.has(f) ? cap(w[f]) : f === 'kind' ? 'Type' : S.v.dims[f].label; };
function measureLabel(m) {
  const w = words();
  return { ms: 'Time listened', plays: 'Plays', skips: 'Skips', skiprate: 'Skip rate', artists: `Different ${w.artists}`, albums: `Different ${w.albums}`, songs: `Different ${w.songs}`, days: 'Days with listening' }[m];
}
const nameOf = (f, k) => S.v.dims[f].name(k);
const fullOf = (f, k) => { const d = S.v.dims[f]; return d.full ? d.full(k) : d.name(k); };
// What one value of a field is called, one and many: "387 artists", "Filter platforms".
const NOUNS = { year: ['year', 'years'], month: ['month', 'months'], dow: ['weekday', 'weekdays'], hour: ['hour', 'hours'], platform: ['platform', 'platforms'], device: ['device', 'devices'], country: ['country', 'countries'], rstart: ['way of starting', 'ways of starting'], rend: ['way of ending', 'ways of ending'], shuffle: ['shuffle setting', 'shuffle settings'], skipped: ['value', 'values'], kind: ['type', 'types'] };
const nounOf = (f, n = 2) => { const w = words(), x = ENTITY.has(f) ? [w[f], w[`${f}s`]] : NOUNS[f]; return n === 1 ? x[0] : x[1]; };
// One unit for an axis, from its largest value: hours or minutes, a count, or a percentage. Ticks that carry their
// unit ("12 h", "40%") need no axis name; plain counts are named ("plays").
function unitOf(m, max, share) {
  if (share) return { div: 1, name: '', ax: (x) => `${Math.round(x * 100)}%`, full: (x) => pct(x) };
  if (m === 'ms') return max >= 3.6e6
    ? { div: 3.6e6, name: '', ax: (x) => `${x < 10 ? +x.toFixed(1) : fmtInt(x)} h`, full: fmtDuration }
    : { div: 60000, name: '', ax: (x) => `${fmtInt(x)} min`, full: fmtDuration };
  if (m === 'skiprate') return { div: 1, name: '', ax: (x) => `${Math.round(x * 100)}%`, full: (x) => (x == null ? '–' : pct(x)) };
  const nm = { plays: 'plays', skips: 'skips', artists: words().artists, albums: words().albums, songs: words().songs, days: 'days' }[m];
  return { div: 1, name: nm, ax: (x) => compact(x), full: (x) => fmtInt(x) };
}

// ---------------------------------------------------------------- computation

// One pass over the matching plays: sums per cell (series × time bucket), plus a distinct count when the measure
// needs one. col/lut map a play to its series (lut: value -> series index, -1 to skip); keyOf maps it to a bucket.
function agg(idx, col, lut, nS, keyOf, nB, m) {
  const v = S.v, N = nS * nB, ms = new Float64Array(N), pl = new Float64Array(N), sk = new Float64Array(N), rows = new Float64Array(N);
  const thr = S.thr, M = v.ms, SK = v.skip;
  const ent = m === 'artists' ? v.dims.artist.col : m === 'albums' ? v.dims.album.col : m === 'songs' ? v.dims.song.col : m === 'days' ? v.day : null;
  const E = m === 'days' ? v.maxDay - v.minDay + 1 : ent ? v.dims[m.slice(0, -1)].size : 0, off = m === 'days' ? v.minDay : 0;
  const seen = ent ? new Set() : null, dist = ent ? new Float64Array(N) : null;
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j];
    let s = 0; if (col) { s = lut ? lut[col[i]] : col[i]; if (s < 0) continue; }
    let b = 0; if (keyOf) { b = keyOf(i); if (b < 0 || b >= nB) continue; }
    const c = s * nB + b, x = M[i];
    ms[c] += x; rows[c]++; if (x >= thr) pl[c]++; sk[c] += SK[i];
    if (ent) { const key = c * E + (ent[i] - off); if (!seen.has(key)) { seen.add(key); dist[c]++; } }
  }
  return { ms, pl, sk, rows, dist, nS, nB };
}
// A skip rate needs a few streams behind it: with fewer than MIN_RATE it has no value rather than a noisy 0% or 100%.
const MIN_RATE = 5;
const valAt = (a, m, c) => (m === 'ms' ? a.ms[c] : m === 'plays' ? a.pl[c] : m === 'skips' ? a.sk[c] : m === 'skiprate' ? (a.rows[c] >= MIN_RATE ? a.sk[c] / a.rows[c] : null) : a.dist[c]);

// Colour slots for the listed series (in rank or picked order). Colour follows the value across the app:
// - a value with a colour elsewhere (colorSlot) keeps it;
// - when the field has picked colours, every other value is uncoloured;
// - otherwise the others take colours nobody else in this field holds right now (so no colour means two values),
//   in listing order; when none is free they are uncoloured (0). Past eight there is no colour.
function slotsFor(dim, keys) {
  const out = new Map(); if (!dim) return out;
  // albums and songs carry their artist's colour unless the timeline is coloured by them
  const pf = (dim === 'album' || dim === 'song') && S.tlBy !== dim ? 'artist' : dim;
  const held = new Set(fieldColors(pf).values()), used = new Set(), list = keys.slice(0, MAX_COLOURED);
  for (const k of list) { const s = colorSlot(dim, k); if (s && !used.has(s)) { out.set(k, s); used.add(s); } }
  if (isPicked(pf)) return out;
  for (const k of list) if (!out.has(k)) for (let s = 1; s <= 8; s++) if (!used.has(s) && !held.has(s)) { out.set(k, s); used.add(s); break; }
  return out;
}

let memo = { key: '', r: null };
function compute(q) {
  const key = JSON.stringify([S.v.tz, S.thr, S.f.from, S.f.to, [...S.f.kinds], Object.entries(S.f.sets).map(([k, x]) => [k, [...x]]), Object.entries(S.f.not).map(([k, x]) => [k, [...x]]), q, S.span, S.ckv, S.tlBy, S.colorOf.size && [...S.colorOf]]);
  if (memo.key === key && memo.v === S.v) return memo.r;
  const t0 = performance.now();
  const v = S.v, idx = S.idx, m = q.m, d = q.g ? v.dims[q.g] : null;
  const [a, b] = S.span, bk = buckets(a, b, q.t === 'auto' ? undefined : q.t), nB = bk.list.length;
  const r = { q, bk, d, m, additive: ADDITIVE.has(m) };
  r.all = agg(idx, null, null, 1, null, 1, m); // the whole selection, one number
  // every value of the group over the whole range: the ranking, the top list and the table
  if (d) {
    const tot = agg(idx, d.col, null, d.size, null, 1, m);
    const keys = []; for (let k = 0; k < d.size; k++) if (tot.rows[k]) keys.push(k);
    const val = (k) => valAt(tot, m, k) ?? -1;
    keys.sort((x, y) => val(y) - val(x) || tot.ms[y] - tot.ms[x] || x - y);
    r.tot = tot; r.ranked = keys; r.totVal = (k) => valAt(tot, m, k);
    const listed = (q.k || keys.slice(0, q.n)).filter(k => k < d.size);
    // charts over time draw the biggest eight (or the first eight chosen), then ordered fields (hours, weekdays,
    // years) are put in their own order
    const drawn = listed.slice(0, q.v === 'heat' ? MAX_CHOSEN * 3 : MAX_COLOURED);
    r.slots = slotsFor(q.g, drawn);
    r.shown = listed.slice(); r.drawn = drawn.slice();
    if (!q.k && d.ordered) { r.shown.sort((x, y) => x - y); r.drawn.sort((x, y) => x - y); }
  } else { r.shown = []; r.drawn = []; r.slots = new Map(); }
  const drawn = r.drawn;
  r.folded = r.shown.length - drawn.length;
  r.other = !!d && !!q.o;
  if (d) {
    const lut = new Int32Array(d.size).fill(r.other ? drawn.length : -1);
    drawn.forEach((k, i) => { lut[k] = i; });
    r.cells = agg(idx, d.col, lut, drawn.length + (r.other ? 1 : 0), bk.keyOf, nB, m);
    // Everything else as one value, for the top list (everything not listed there)
    if (r.other) { const lo = new Int32Array(d.size).fill(0); for (const k of r.shown) lo[k] = -1; r.otherTot = agg(idx, d.col, lo, 1, null, 1, m); }
    // does Everything else hold anything?
    if (r.other) { let any = 0; for (let x = 0; x < nB; x++) any += r.cells.rows[drawn.length * nB + x]; if (!any) { r.other = false; r.cells = agg(idx, d.col, lut.map(x => (x === drawn.length ? -1 : x)), drawn.length, bk.keyOf, nB, m); } }
    // the drawn values' part of all listening (by time, as on the timelines), for the Everything else rule
    let dm = 0; for (const k of drawn) dm += r.tot.ms[k];
    r.drawnShare = r.all.ms[0] ? dm / r.all.ms[0] : 1;
  } else { r.cells = agg(idx, null, null, 1, bk.keyOf, nB, m); r.drawnShare = 1; }
  r.ms = performance.now() - t0;
  memo = { key, r, v: S.v };
  return r;
}
// Is Everything else drawn in a chart over time? Off, or left out when it would flatten the values drawn.
const otherSmall = (r) => r.other && r.q.o !== 'show' && r.drawnShare < SMALL_SHARE && r.q.v !== 'heat';

// The series to draw: [{ key, name, full, slot, cls, vals }], Everything else last.
function seriesOf(r) {
  const { bk, m, cells } = r, nB = bk.list.length, out = [], seenNames = new Map();
  const vals = (s) => Array.from({ length: nB }, (_, x) => valAt(cells, m, s * nB + x));
  const uniq = (nm) => { const c = (seenNames.get(nm) || 0) + 1; seenNames.set(nm, c); return c > 1 ? `${nm} (${c})` : nm; };
  if (!r.d) out.push({ key: null, name: measureLabel(m), full: measureLabel(m), slot: -1, vals: vals(0) });
  else {
    r.drawn.forEach((k, s) => out.push({ key: k, name: uniq(nameOf(r.q.g, k)), full: fullOf(r.q.g, k), slot: r.slots.get(k) || 0, vals: vals(s) }));
    if (r.other && !otherSmall(r)) out.push({ key: -1, name: otherName(r.q.g), full: otherName(r.q.g), slot: 0, other: true, vals: vals(r.drawn.length) });
  }
  return out;
}
// -1: the single ungrouped series (the app's orange); 1-8: a palette colour; 0: a value without a colour (neutral
// grey); Everything else is the timeline's lighter grey.
const colorOfSlot = (s, other) => (other ? cssVar('--tl-total') : s === -1 ? cssVar('--series') : s ? palette()[s - 1] : cssVar('--bar'));
const swCls = (s, other) => (other ? 'ctot' : s === -1 ? 'cs' : s ? `c${s}` : 'cn');

// ---------------------------------------------------------------- drilling in

function drill(key) {
  const q = Q();
  if (!q.g || key == null || key < 0) return;
  if (ENTITY.has(q.g)) act.open(q.g, key);
  else if (q.g === 'kind') { S.f.kinds = new Set([key]); act.render(); }
  else act.toggle(q.g, key);
}
const drillHint = () => { const q = Q(); return !q.g ? 'Click to show this period' : ENTITY.has(q.g) ? `Click to open this ${words()[q.g]}` : 'Click to filter by this'; };

// ---------------------------------------------------------------- the page

let ui = { panel: null, field: 'artist', addQ: '', pickQ: '', tsort: null, said: '', edit: false };
const setQ = (patch, fk) => { Object.assign(Q(), patch); act.render({ fk, keepPanel: true }); };
// Open a panel under the row (and the row itself, on phones where it folds into a sentence).
function openPanel(which, focusId) { ui.panel = which; if (which) ui.edit = true; renderRow(); renderPanel(); document.getElementById(focusId)?.focus(); }

export const queryPage = {
  mount(root) {
    const qb = el('section', { class: 'card qb', id: 'qB', 'aria-labelledby': 'qbH' });
    // phones: the query as one sentence with "Edit query", so the chart is on screen without scrolling past the row
    const sum = el('div', { class: 'qsum', id: 'qSum' });
    sum.append(el('p', { class: 'qsumt', id: 'qSumT' }), el('button', { type: 'button', class: 'btn sm', id: 'qEdit', 'data-fk': 'qEdit', 'aria-controls': 'qRow', 'aria-expanded': 'false' }, 'Edit query'));
    qb.append(el('h2', { id: 'qbH', class: 'sr' }, 'Build a query'), sum,
      el('div', { id: 'qRow', class: 'qrow' }), el('div', { id: 'qPanel', class: 'qpanel hide' }), el('div', { id: 'qPresets', class: 'qpresets' }));
    const res = el('section', { class: 'card qres-card', 'aria-labelledby': 'qTitle', id: 'qResult' });
    const head = el('div', { class: 'chead qhead', id: 'qHead' });
    head.append(el('h2', { id: 'qTitle' }), el('div', { id: 'qViz', class: 'seg sm qviz', role: 'group', 'aria-label': 'Show it as' }));
    const body = el('div', { id: 'qBody' });
    body.append(el('p', { class: 'hint', id: 'qHint' }), el('div', { id: 'qNone', class: 'hide' }), el('div', { id: 'qChart', class: 'chart-host qchart' }), el('p', { class: 'hint qfoot hide', id: 'qFoot' }),
      el('div', { id: 'qGrid', class: 'gtable' }), tableView('q-data', 'Query result as a table'));
    // no plays at all in the range: said inside the result card, so the query stays above it
    res.append(head, el('div', { id: 'qEmpty', class: 'hide' }), body);
    root.replaceChildren(qb, res);
  },
  update() {
    const none = !S.idx.length;
    renderRow(); renderPanel(); renderPresets();
    document.getElementById('qHead').classList.toggle('hide', none);
    document.getElementById('qBody').classList.toggle('hide', none);
    document.getElementById('qEmpty').classList.toggle('hide', !none);
    if (none) { document.getElementById('qEmpty').replaceChildren(act.emptyState('plays')); queryPage.last = { title: '', series: [], empty: 'no-plays', viz: Q().v }; return; }
    renderResult();
  },
  resize() { /* charts follow their host (viz.js resizeAll) */ },
};

// ---------------------------------------------------------------- the query row

function seg(label, id, ...controls) {
  const s = el('div', { class: 'qseg', id: id ? `${id}Seg` : null });
  const l = el(id ? 'label' : 'span', { class: 'qlab', for: id || null }, label);
  s.append(l, ...controls);
  return s;
}
function select(id, opts, value, onChange, aria) {
  const s = el('select', { id, class: 'qsel', 'data-fk': id, 'aria-label': aria || null });
  for (const [v, l] of opts) { const o = el('option', { value: v }, l); s.append(o); }
  s.value = value; s.onchange = () => onChange(s.value);
  return s;
}
// Is the time step used? Charts over time, and the ungrouped top list and table (which rank or list periods).
const usesStep = (q) => OVER_TIME.has(q.v) || (!q.g && (q.v === 'top' || q.v === 'table'));

// The query in one line, for phones: "Time listened by artist, top 8 · All time · per month".
function sentence(q) {
  const [a, b] = fromTo(), nf = tokens().length;
  const what = `${measureLabel(q.m)}${q.g ? ` by ${fieldLabel(q.g).toLowerCase()}` : ''}${q.g ? (q.k ? `, ${q.k.length} chosen` : `, top ${q.n}`) : !q.g && q.v === 'top' ? `, top ${q.n}` : ''}`;
  const step = usesStep(q) && q.t !== 'auto' ? ` · per ${q.t}` : '';
  return `${what} · ${rangeName(a, b)}${nf ? ` · ${nf} ${nf === 1 ? 'filter' : 'filters'}` : ''}${step}`;
}

function renderRow() {
  const q = Q(), row = document.getElementById('qRow');
  document.getElementById('qB').classList.toggle('open', ui.edit);
  document.getElementById('qSumT').textContent = sentence(q);
  const eb = document.getElementById('qEdit');
  eb.setAttribute('aria-expanded', String(ui.edit)); eb.textContent = ui.edit ? 'Done' : 'Edit query';
  eb.onclick = () => { ui.edit = !ui.edit; if (!ui.edit) ui.panel = null; renderRow(); renderPanel(); (ui.edit ? document.getElementById('qM') : eb).focus(); };
  const measure = select('qM', MEASURES.map(m => [m, measureLabel(m)]), q.m, (m) => {
    // a measure that doesn't add up can't be stacked into area or share
    const patch = { m }; if (!ADDITIVE.has(m) && (q.v === 'area' || q.v === 'share')) patch.v = 'lines';
    setQ(patch, 'qM');
  });
  // from: the time range and the filters, as tokens worded like the filter chips
  const from = el('div', { class: 'qtokens', role: 'group', 'aria-label': 'Which plays count' });
  const [a, b] = fromTo();
  const tt = el('button', { type: 'button', class: 'qtok qtime', 'data-fk': 'qtok:time', 'aria-label': `Time range: ${rangeName(a, b)}. Change it` }, rangeName(a, b));
  tt.onclick = () => document.getElementById('trange').click();
  from.append(tt);
  for (const [text, off, neg, fk] of tokens()) {
    const t = el('button', { type: 'button', class: `qtok${neg ? ' neg' : ''}`, 'data-fk': fk, 'aria-label': `Remove filter ${text}`, title: `Remove: ${text}` });
    t.append(el('span', { class: 'qtt' }, text), el('span', { class: 'x', 'aria-hidden': 'true' }, '×'));
    t.onclick = () => { off(); act.render({ fk: 'qAdd', keepPanel: true }); };
    from.append(t);
  }
  const add = el('button', { type: 'button', class: 'qtok qadd', id: 'qAdd', 'data-fk': 'qAdd', 'aria-expanded': String(ui.panel === 'filter'), 'aria-controls': 'qPanel' }, '+ Add filter');
  add.onclick = () => (ui.panel === 'filter' ? openPanel(null, 'qAdd') : openPanel('filter', 'qFF'));
  from.append(add);
  const group = select('qG', [['none', 'Nothing'], ...FIELDS.map(f => [f, fieldLabel(f)])], q.g || 'none', (g) => {
    if (g === 'kind' && S.f.kinds.size === 1) act.say('Only one type is in the filters, so grouping by type shows one series. Add podcasts or audiobooks in the Type filter.');
    if (ui.panel === 'pick') ui.panel = null;
    const ng = g === 'none' ? null : g;
    setQ({ g: ng, k: picksFor(ng) }, 'qG'); // a field with picked colours shows those values
  });
  const parts = [seg('Measure', 'qM', measure), seg('From', null, from), seg('Group by', 'qG', group)];
  if (q.g) {
    const show = select('qN', [...TOPS.map(n => [String(n), `Top ${n}`]), ['pick', 'Chosen values']], q.k ? 'pick' : String(q.n), (x) => {
      if (x === 'pick') { ui.panel = 'pick'; ui.pickQ = ''; ui.edit = true; const r = compute(q); setQ({ k: picksFor(q.g) || r.drawn.slice(0, MAX_COLOURED) }, 'qN'); }
      else { if (ui.panel === 'pick') ui.panel = null; setQ({ n: +x, k: null }, 'qN'); }
    });
    const ctl = [show];
    if (q.k) {
      const pb = el('button', { type: 'button', class: 'btn sm', id: 'qPickBtn', 'data-fk': 'qPickBtn', 'aria-expanded': String(ui.panel === 'pick'), 'aria-controls': 'qPanel' }, `Choose values (${q.k.length})`);
      pb.onclick = () => (ui.panel === 'pick' ? openPanel(null, 'qPickBtn') : openPanel('pick', 'qPS'));
      ctl.push(pb);
    }
    const ol = el('label', { class: 'check qother' }), ob = el('input', { type: 'checkbox', id: 'qO', 'data-fk': 'qO' });
    ob.checked = !!q.o; ob.onchange = () => setQ({ o: ob.checked }, 'qO');
    ol.append(ob, document.createTextNode(otherName(q.g)));
    ctl.push(ol);
    parts.push(seg('Show', 'qN', ...ctl));
  } else if (q.v === 'top') {
    // ungrouped, the top list ranks periods: how many
    parts.push(seg('Show', 'qN', select('qN', TOPS.map(n => [String(n), `Top ${n}`]), String(q.n), (x) => setQ({ n: +x }, 'qN'))));
  }
  const over = select('qT', STEPS, q.t, (t) => setQ({ t }, 'qT'));
  const os = seg('Over', 'qT', over); os.classList.toggle('hide', !usesStep(q)); parts.push(os);
  row.replaceChildren(...parts);
  // visualization chooser
  const vz = document.getElementById('qViz');
  vz.replaceChildren(...VIZ.map(([v, l]) => {
    const off = !ADDITIVE.has(q.m) && (v === 'area' || v === 'share');
    const btn = el('button', { type: 'button', 'data-v': v, 'data-fk': `qv:${v}`, 'aria-pressed': String(q.v === v) }, l);
    if (off) { btn.disabled = true; btn.title = `${measureLabel(q.m)} doesn’t add up across values, so it can’t be stacked`; }
    btn.onclick = () => { if (q.v !== v) setQ({ v }, `qv:${v}`); };
    return btn;
  }));
  // phones: the chooser scrolls sideways; keep the chosen chart in view
  const pb = vz.querySelector('[aria-pressed="true"]');
  if (pb && vz.scrollWidth > vz.clientWidth) { const a = vz.getBoundingClientRect(), b = pb.getBoundingClientRect(); if (b.left < a.left || b.right > a.right) vz.scrollLeft += b.right > a.right ? b.right - a.right + 8 : b.left - a.left - 8; }
}

// The filters as tokens: [text, remove, negative, focus key], worded like the chips above the page ("Platform: iOS").
function tokens() {
  const f = S.f, v = S.v, out = [];
  if (!(f.kinds.size === 1 && f.kinds.has(0))) out.push([`Type: ${[...f.kinds].sort().map(k => KIND_NAMES[k]).join(', ')}`, () => { f.kinds = new Set([0]); }, false, 'qtok:kind']);
  for (const [d, set] of Object.entries(f.sets)) for (const k of set) out.push([`${v.dims[d].label}: ${fullOf(d, k)}`, () => set.delete(k), false, `qtok:${d}:${k}`]);
  for (const [d, set] of Object.entries(f.not)) for (const k of set) out.push([`${v.dims[d].label} is not ${fullOf(d, k)}`, () => set.delete(k), true, `qtok:-${d}:${k}`]);
  return out;
}

// ---------------------------------------------------------------- the panels under the row (add filter, choose values)

function renderPanel() {
  const host = document.getElementById('qPanel'), q = Q();
  if (ui.panel === 'pick' && !q.k) ui.panel = null;
  host.classList.toggle('hide', !ui.panel);
  if (!ui.panel) { host.replaceChildren(); return; }
  host.onkeydown = (e) => { if (e.key === 'Escape' && !(e.target.matches('input[type=search]') && e.target.value)) { e.preventDefault(); e.stopPropagation(); openPanel(null, ui.panel === 'filter' ? 'qAdd' : 'qPickBtn'); } };
  if (ui.panel === 'filter') filterPanel(host); else pickPanel(host);
}

// Values of a field with their amounts under every other filter (as the facets count them). Kept until the
// filters, the field or the data change, so typing in the search box or a redraw behind the panel doesn't redo it.
let fcache = { key: '', val: null };
function valuesOf(field) {
  const v = S.v, wo = without(S.f, field), key = JSON.stringify([field, S.thr, S.f.from, S.f.to, [...wo.kinds], Object.entries(wo.sets).map(([k, x]) => [k, [...x]]), Object.entries(wo.not).map(([k, x]) => [k, [...x]])]);
  if (fcache.key === key && fcache.v === v) return fcache.val;
  const idx = mask(v, wo);
  const d = v.dims[field], g = groupBy(v, idx, d.col, d.size, S.thr), keys = [];
  for (let k = 0; k < d.size; k++) if (g.any[k]) keys.push(k);
  if (d.ordered) keys.sort((x, y) => x - y); else keys.sort((x, y) => g.ms[y] - g.ms[x] || x - y);
  fcache = { key, v, val: { keys, g } };
  return fcache.val;
}
const amount = (g, k) => fmtDuration(g.ms[k]);
const matches = (field, keys, text, limit) => {
  const s = text.trim().toLowerCase(), out = [];
  let n = 0;
  for (const k of keys) { if (s && !fullOf(field, k).toLowerCase().includes(s)) continue; n++; if (out.length < limit) out.push(k); }
  return { list: out, n };
};

function filterPanel(host) {
  const f = ui.field;
  const head = el('div', { class: 'qph' });
  const lab = el('label', { class: 'field sm' }, 'Field ');
  const fs = select('qFF', FIELDS.map(x => [x, fieldLabel(x)]), f, (x) => { ui.field = x; ui.addQ = ''; filterPanel(host); document.getElementById('qFF').focus(); });
  lab.append(fs);
  const search = el('input', { type: 'search', id: 'qFS', class: 'qsearch', 'data-fk': 'qFS', placeholder: `Search ${nounOf(f)}`, 'aria-label': `Search ${nounOf(f)}`, autocomplete: 'off', spellcheck: 'false' });
  search.value = ui.addQ;
  const done = el('button', { type: 'button', class: 'btn sm', 'data-fk': 'qFDone' }, 'Done');
  done.onclick = () => openPanel(null, 'qAdd');
  head.append(lab, search, done);
  const note = el('p', { class: 'hint qpnote', id: 'qFNote', 'aria-live': 'polite' });
  const list = el('ul', { class: 'qvals', role: 'list', 'aria-label': cap(nounOf(f)) });
  // Counted under every other filter, so values this field already rules out still show (as the facets do).
  const { keys, g } = valuesOf(f);
  const fill = () => {
    const { list: shown, n } = matches(f, keys, ui.addQ, 40);
    list.replaceChildren(...shown.map(k => {
      const name = fullOf(f, k);
      const on = f === 'kind' ? S.f.kinds.has(k) && !(S.f.kinds.size === 1 && k === 0) : !!S.f.sets[f]?.has(k);
      const off = f === 'kind' ? !S.f.kinds.has(k) && S.f.kinds.size > 0 && k === 0 : !!S.f.not[f]?.has(k);
      const li = el('li', { class: `qval${on ? ' on' : ''}${off ? ' off' : ''}` });
      li.append(el('span', { class: 'qvn', title: name }, name), el('span', { class: 'qva' }, amount(g, k)));
      const is = el('button', { type: 'button', class: 'btn sm quiet', 'aria-pressed': String(on), 'data-fk': `qf:${f}:${k}:is`, 'aria-label': `${fieldLabel(f)} is ${name}` }, 'Is');
      is.onclick = () => include(f, k);
      li.append(is);
      if (f !== 'kind') {
        const not = el('button', { type: 'button', class: 'btn sm quiet', 'aria-pressed': String(off), 'data-fk': `qf:${f}:${k}:not`, 'aria-label': `${fieldLabel(f)} is not ${name}` }, 'Is not');
        not.onclick = () => act.exclude(f, k);
        li.append(not);
      }
      return li;
    }));
    note.textContent = !n ? `No ${nounOf(f, 1)} matches.` : n > shown.length ? `Showing ${shown.length} of ${fmtInt(n)}. Search to find others.` : `${fmtInt(n)} ${nounOf(f, n)}. “Is” keeps only plays with the ones you pick; “Is not” leaves one out.`;
  };
  let t; search.oninput = () => { clearTimeout(t); t = setTimeout(() => { ui.addQ = search.value; fill(); }, 80); };
  fill();
  host.replaceChildren(head, note, list);
}
function include(f, k) {
  if (f !== 'kind') { act.toggle(f, k); return; }
  const ks = S.f.kinds;
  if (ks.size === 1 && ks.has(0) && k !== 0) S.f.kinds = new Set([k]);
  else if (ks.has(k)) { if (ks.size > 1) ks.delete(k); else { act.say('At least one type stays on.'); return; } }
  else ks.add(k);
  act.render({ keepPanel: true });
}

function pickPanel(host) {
  const q = Q(), f = q.g, r = compute(q);
  const head = el('div', { class: 'qph' });
  const search = el('input', { type: 'search', id: 'qPS', class: 'qsearch', 'data-fk': 'qPS', placeholder: `Search ${nounOf(f)}`, 'aria-label': `Search ${nounOf(f)} to show`, autocomplete: 'off', spellcheck: 'false' });
  search.value = ui.pickQ;
  const clear = el('button', { type: 'button', class: 'btn sm quiet', 'data-fk': 'qPClear' }, 'Clear all');
  clear.onclick = () => setQ({ k: [] }, 'qPS');
  const top = el('button', { type: 'button', class: 'btn sm quiet', 'data-fk': 'qPTop' }, `Use the top ${MAX_COLOURED}`);
  top.onclick = () => setQ({ k: r.ranked.slice(0, MAX_COLOURED) }, 'qPTop');
  const done = el('button', { type: 'button', class: 'btn sm', 'data-fk': 'qPDone' }, 'Done');
  done.onclick = () => openPanel(null, 'qPickBtn');
  head.append(search, top, clear, done);
  const note = el('p', { class: 'hint qpnote', 'aria-live': 'polite' });
  const list = el('ul', { class: 'qvals', role: 'list', 'aria-label': `${cap(nounOf(f))} to show` });
  const chosen = new Set(q.k);
  const fill = () => {
    // chosen values first, in the order picked (that order sets their colours), then the rest by the measure
    const rest = r.ranked.filter(k => !chosen.has(k));
    const { list: shown, n } = matches(f, [...q.k, ...rest], ui.pickQ, 60);
    list.replaceChildren(...shown.map(k => {
      const name = fullOf(f, k), on = chosen.has(k), slot = r.slots.get(k);
      const li = el('li', { class: `qval${on ? ' on' : ''}` });
      const lab = el('label', { class: 'check qvc' }), cb = el('input', { type: 'checkbox', 'data-fk': `qk:${k}` });
      cb.checked = on; cb.disabled = !on && q.k.length >= MAX_CHOSEN;
      cb.onchange = () => setQ({ k: cb.checked ? [...q.k, k] : q.k.filter(x => x !== k) }, `qk:${k}`);
      lab.append(cb); if (on) lab.append(el('span', { class: `sw ${swCls(slot || 0)}`, 'aria-hidden': 'true' })); lab.append(el('span', { class: 'qvn', title: name }, name));
      const tv = r.totVal(k);
      li.append(lab, el('span', { class: 'qva' }, tv == null ? '–' : unitOf(q.m, 0).full(tv)));
      return li;
    }));
    note.textContent = `${q.k.length} chosen${q.k.length > MAX_COLOURED ? `; charts over time draw the first ${MAX_COLOURED}${q.o ? ` and put the rest in ${otherName(f)}` : ''}` : ''}. ${n > shown.length ? `Showing ${shown.length} of ${fmtInt(n)}; search to find others.` : ''}`;
  };
  let t; search.oninput = () => { clearTimeout(t); t = setTimeout(() => { ui.pickQ = search.value; fill(); }, 80); };
  fill();
  host.replaceChildren(head, note, list);
}

// ---------------------------------------------------------------- examples

const PRESETS = [
  ['Top artists by month', { m: 'ms', g: 'artist', n: 8, k: null, o: false, t: 'month', v: 'bars' }],
  ['Platforms over the years', { m: 'ms', g: 'platform', n: 10, k: null, o: true, t: 'year', v: 'share' }],
  ['Skip rate by hour of day', { m: 'skiprate', g: 'hour', n: 50, k: null, o: false, t: 'year', v: 'heat' }],
  ['New songs each month', { m: 'songs', g: null, n: 10, k: null, o: false, t: 'month', v: 'bars' }],
  ['Most-played songs', { m: 'plays', g: 'song', n: 20, k: null, o: false, t: 'auto', v: 'top' }],
  ['Weekdays as a table', { m: 'ms', g: 'dow', n: 10, k: null, o: false, t: 'auto', v: 'table' }],
];
function renderPresets() {
  const host = document.getElementById('qPresets'), q = JSON.stringify(Q());
  const box = el('div', { class: 'qpre', role: 'group', 'aria-labelledby': 'qPreL' });
  box.append(el('span', { class: 'qlab', id: 'qPreL' }, 'Examples'));
  PRESETS.forEach(([label, p], i) => {
    const on = JSON.stringify(p) === q;
    const b = el('button', { type: 'button', class: 'btn sm quiet', 'aria-pressed': String(on), 'data-fk': `qpre:${i}` }, label === 'New songs each month' ? `Different ${words().songs} each month` : label);
    b.onclick = () => { ui.panel = null; fresh = false; S.q = { ...p }; act.render({ fk: `qpre:${i}`, keepPanel: true }); };
    box.append(b);
  });
  host.replaceChildren(box);
}

// ---------------------------------------------------------------- the result

function titleOf(r) {
  const q = r.q, ml = measureLabel(q.m), g = r.bk.g;
  if (!q.g && q.v === 'top') return `Top ${q.n} ${g}s by ${ml.toLowerCase()}`;
  const by = q.g ? ` by ${fieldLabel(q.g).toLowerCase()}` : '';
  return `${ml}${by}${usesStep(q) ? `, per ${g}` : ''}`;
}
// Values worth drawing? Nothing chosen ('none'), no skip rate anywhere ('rate'), or nothing at all ('nothing').
function emptyWhy(r, sr) {
  const q = r.q;
  if (q.v === 'table') return null; // the table lists every value with listening
  if (q.g && q.k && !q.k.length) return 'none';
  const vals = q.v === 'top' && q.g ? r.shown.map(k => r.totVal(k)) : sr.filter(s => !s.other).flatMap(s => s.vals);
  const any = q.m === 'skiprate' ? vals.some(x => x != null) : vals.some(x => x > 0);
  return any ? null : q.m === 'skiprate' ? 'rate' : 'nothing';
}

// What is drawn, in words.
function hintOf(r, sr) {
  const q = r.q, w = [], [a, b] = S.span, ml = measureLabel(q.m).toLowerCase(), on = otherName(q.g), small = otherSmall(r);
  w.push(`${rangeName(a, b)}, with the filters above.`);
  if (q.g) {
    const N = r.ranked.length;
    if (q.v === 'table') w.push(`All ${fmtInt(N)} ${nounOf(q.g, N)}, ranked by ${ml}.${r.slots.size ? ' The ones the charts draw keep their colour.' : ''}`);
    else {
      const what = q.k ? (q.k.length ? `${q.k.length} chosen ${nounOf(q.g, q.k.length)}` : 'Nothing chosen yet') : q.n >= N ? `All ${fmtInt(N)} ${nounOf(q.g, N)}` : `Top ${q.n} of ${fmtInt(N)} ${nounOf(q.g, N)} by ${ml}`;
      const rest = !r.other || small ? '' : q.v === 'heat' ? `, and ${on.toLowerCase()} as a grey row on its own scale` : q.v === 'top' ? `; ${on.toLowerCase()} is under the chart` : `, and ${on.toLowerCase()} in grey`;
      w.push(`${what}${rest}.`);
      if (OVER_TIME.has(q.v) && q.v !== 'heat' && r.folded > 0) w.push(`Charts over time draw ${MAX_COLOURED} at most; the other ${r.folded} are ${r.other && !small ? `in ${on}` : 'left out'}.`);
    }
  } else if (q.v === 'top') w.push(`The ${q.n} busiest ${r.bk.g}s.`);
  else if (q.v === 'table') w.push(`Every ${r.bk.g} with listening, newest first.`);
  if (q.m === 'skiprate') w.push(`Skip rate is skipped streams out of all streams; with fewer than ${MIN_RATE} streams there is no rate.`);
  else if (!r.additive) w.push(`A ${q.m === 'days' ? 'day' : words()[q.m.slice(0, -1)]} counted in one ${q.g ? 'value or ' : ''}period can count again in another, so these don’t add up to the total.`);
  if (q.v === 'share' && q.g && (!r.other || small)) w.push('Shares are of the values drawn, not of all listening.');
  if (q.v === 'bars' && !r.additive && sr.length > 1) w.push('Bars stand side by side, since this measure doesn’t stack.');
  if (OVER_TIME.has(q.v) || q.v === 'top') w.push(drillHint().replace('Click', 'Click a mark') + '.');
  // last, so "Show it" follows it
  if (small && OVER_TIME.has(q.v)) w.push(`${on} is left out: the ${nounOf(q.g, r.drawn.length)} drawn are ${pct(r.drawnShare)} of your listening time, so it would flatten them.`);
  return w;
}

function renderResult() {
  const q = Q(), r = compute(q), host = document.getElementById('qChart'), gh = document.getElementById('qGrid');
  const sr = seriesOf(r), why = emptyWhy(r, sr);
  document.getElementById('qTitle').textContent = titleOf(r);
  const w = hintOf(r, sr), hint = document.getElementById('qHint');
  hint.replaceChildren(why ? w[0] : w.join(' ')); // the empty state says the rest
  if (otherSmall(r) && OVER_TIME.has(q.v) && !why) {
    const b = el('button', { type: 'button', class: 'link sm', 'data-fk': 'qOShow' }, 'Show it');
    b.onclick = () => setQ({ o: 'show' }, 'qO');
    hint.append(' ', b);
  }
  const isTable = q.v === 'table';
  host.classList.toggle('hide', isTable || !!why); gh.classList.toggle('hide', !isTable);
  document.getElementById('qNone').classList.toggle('hide', !why);
  document.getElementById('qFoot').classList.add('hide');
  document.querySelector('details.tbl[data-for="q-data"]').classList.toggle('hide', isTable || !!why);
  if (why) renderEmpty(r, why);
  else if (isTable) { gh.replaceChildren(); renderTable(r, gh); }
  else if (q.v === 'top') renderTop(r, host, sr);
  else if (q.v === 'heat') renderHeat(r, host, sr);
  else renderTime(r, host, sr);
  // announce a changed result (filters are announced by the shell)
  const key = JSON.stringify(q);
  if (ui.said && ui.said !== key) act.say(`${titleOf(r)}. ${why ? document.querySelector('#qNone h2')?.textContent || '' : w.slice(1, 2).join(' ')}`.trim());
  ui.said = key;
  queryPage.last = { title: titleOf(r), series: why ? [] : sr.map(s => ({ key: s.key, name: s.name, slot: s.slot, total: s.vals.reduce((t, x) => t + (x || 0), 0) })), ms: r.ms, viz: q.v, empty: why, otherLeftOut: otherSmall(r) };
}

// Nothing to draw: say why in plain words, with the way out.
function renderEmpty(r, why) {
  const q = r.q, box = el('div', { class: 'empty-state', role: 'status' }), btns = el('div', { class: 'pactions' });
  const btn = (label, fk, fn, cls = 'btn') => { const b = el('button', { type: 'button', class: cls, 'data-fk': fk }, label); b.onclick = fn; btns.append(b); };
  const g = r.bk.g, [a, b] = S.span;
  if (why === 'none') {
    box.append(el('h2', {}, `No ${nounOf(q.g)} chosen yet`), el('p', {}, `Pick the ${nounOf(q.g)} to show, up to ${MAX_CHOSEN}.`));
    btn('Choose values', 'qNonePick', () => openPanel('pick', 'qPS'));
    btn(`Use the top ${MAX_COLOURED}`, 'qNoneTop', () => setQ({ k: null, n: MAX_COLOURED }, 'qN'), 'btn quiet');
  } else if (why === 'rate') {
    box.append(el('h2', {}, 'Too few streams for a skip rate'), el('p', {}, `A skip rate needs at least ${MIN_RATE} streams${q.g ? ` of one ${nounOf(q.g, 1)}` : ''} in one ${g}. ${q.g ? 'These have' : 'There are'} fewer in every ${g}${a === b ? '' : ` of ${rangeName(a, b)}`}.`));
    if (q.t !== 'year' && g !== 'year') btn('Show by year', 'qNoneYear', () => setQ({ t: 'year' }, 'qT'));
    btn('Show skips instead', 'qNoneSkips', () => setQ({ m: 'skips' }, 'qM'), q.t !== 'year' && g !== 'year' ? 'btn quiet' : 'btn');
  } else {
    box.append(el('h2', {}, q.k ? `The chosen ${nounOf(q.g)} have nothing here` : 'Nothing to show here'), el('p', {}, `No ${measureLabel(q.m).toLowerCase()} in ${rangeName(a, b)} with these filters.`));
    if (q.k) btn(`Use the top ${MAX_COLOURED}`, 'qNoneTop', () => setQ({ k: null, n: MAX_COLOURED }, 'qN'));
    if (S.f.from != null || S.f.to != null) btn('Show all time', 'qNoneAll', () => act.setRange(null, null), q.k ? 'btn quiet' : 'btn');
  }
  if (btns.childNodes.length) box.append(btns);
  document.getElementById('qNone').replaceChildren(box);
  act.setTable('q-data', () => ({ columns: [], rows: [], text: [] }));
}

// tooltip rows: value then name, with the series' swatch
const tipRow = (cls, value, name) => `<div class="tt-r"><span class="tt-k ${cls}"></span><b>${esc(value)}</b> <span>${esc(name)}</span></div>`;

// How many lines a wrapping legend takes at this width (the legend's items: swatch, gap, name, item gap).
let mctx = null;
function legendLines(names, width, maxText) {
  if (!names.length) return 0;
  mctx ||= document.createElement('canvas').getContext('2d');
  mctx.font = `12px ${cssVar('--font-num') || 'sans-serif'}`;
  let lines = 1, x = 0;
  for (const n of names) { const iw = 12 + 5 + Math.min(maxText, Math.ceil(mctx.measureText(n).width)) + 12; if (x && x + iw > width) { lines++; x = 0; } x += iw; }
  return lines;
}
const LEGEND_LINE = 22;

function renderTime(r, host, sr) {
  const q = r.q, { bk } = r, nB = bk.list.length, share = q.v === 'share', stack = (q.v === 'bars' || q.v === 'area' || share) && r.additive;
  let data = sr.map(s => s.vals.slice());
  if (share) for (let x = 0; x < nB; x++) { let t = 0; for (const d of data) t += d[x] || 0; for (const d of data) d[x] = t ? (d[x] || 0) / t : 0; }
  let max = 0;
  if (stack && !share) for (let x = 0; x < nB; x++) { let t = 0; for (const d of data) t += d[x] || 0; if (t > max) max = t; }
  else for (const d of data) for (const x of d) if (x > max) max = x;
  const u = unitOf(q.m, max, share), lab = timeLabels(bk.list, bk.g);
  const surf = cssVar('--surface');
  // the legend wraps (every series named, nothing scrolls); the plot keeps its height below it
  const W = host.clientWidth || 600, narrow = W < 600, maxText = narrow ? 120 : 150;
  const names = sr.length > 1 ? sr.map(s => s.name) : [], legH = legendLines(names, W - 8, maxText) * LEGEND_LINE, nameH = u.name ? 22 : 0;
  host.style.height = `${(narrow ? 300 : 360) + legH}px`;
  // stacked in slot order (the palette's validated neighbour order), Everything else on top; the legend keeps rank order
  const order = sr.map((s, i) => i);
  if (stack) order.sort((i, j) => (sr[i].other ? 99 : sr[i].slot || 50) - (sr[j].other ? 99 : sr[j].slot || 50) || i - j);
  const raw = sr.map(s => s.vals);
  const series = order.map((i) => {
    const s = sr[i], c = colorOfSlot(s.slot, s.other), d = data[i].map(x => (x == null ? null : x / u.div));
    const base = { name: s.name, data: d, itemStyle: { color: c }, emphasis: { focus: 'series' }, cursor: 'pointer' };
    if (q.v === 'lines' || (q.v === 'area' && !stack)) return { ...base, type: 'line', symbol: nB > 40 ? 'none' : 'circle', symbolSize: 8, showSymbol: nB <= 40, lineStyle: { width: 2, color: c }, connectNulls: false };
    if (q.v === 'area') return { ...base, type: 'line', stack: 'a', symbol: 'none', lineStyle: { width: 1, color: surf }, areaStyle: { color: c, opacity: 1 } };
    return { ...base, type: 'bar', stack: stack ? 'a' : undefined, barCategoryGap: nB > 60 ? 1 : '20%', barMaxWidth: 48, itemStyle: { color: c, borderColor: surf, borderWidth: stack && nB <= 120 ? 1 : 0, borderRadius: !stack && sr.length === 1 ? [3, 3, 0, 0] : 0 } };
  });
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', `${titleOf(r)}: ${sr.length} series over ${nB} ${bk.g}s. The table below has the numbers.`);
  chart(host, {
    aria: { enabled: false },
    grid: { top: legH + nameH + 12, left: 8, right: 16, bottom: 8, containLabel: true },
    legend: names.length ? { type: 'plain', top: 0, left: 0, right: 0, itemGap: 12, data: names, textStyle: { width: maxText, overflow: 'truncate' } } : undefined,
    tooltip: { trigger: 'axis', axisPointer: { type: q.v === 'lines' ? 'line' : 'shadow' }, formatter: (ps) => {
      const x = ps[0].dataIndex, rows = sr.map((s, i) => ({ s, v: raw[i][x], sh: share ? data[i][x] : null })).filter(o => o.v != null && (o.v > 0 || !r.additive));
      rows.sort((p1, p2) => (p1.s.other ? 1 : 0) - (p2.s.other ? 1 : 0) || (p2.v - p1.v));
      let h = `<div class="tt-h">${esc(bk.list[x].label)}</div>`;
      for (const o of rows.slice(0, 12)) h += tipRow(swCls(o.s.slot, o.s.other), share ? `${pct(o.sh)} · ${unitOf(q.m, 0).full(o.v)}` : unitOf(q.m, 0).full(o.v), o.s.full);
      if (rows.length > 12) h += `<div class="tt-r"><span>and ${rows.length - 12} more</span></div>`;
      if (r.additive && sr.length > 1) { let t = 0; for (const o of rows) t += o.v; h += `<div class="tt-r"><b>${esc(unitOf(q.m, 0).full(t))}</b> <span>in all${q.g && !sr.some(s => s.other) ? ' shown' : ''}</span></div>`; }
      return h + `<div class="tt-r"><span>${esc(drillHint())}</span></div>`;
    } },
    xAxis: { type: 'category', data: bk.list.map(x => x.label), triggerEvent: true, axisTick: { show: false }, axisLabel: { interval: lab.interval, formatter: lab.formatter, hideOverlap: true } },
    yAxis: { type: 'value', name: u.name, nameGap: 12, nameTextStyle: { color: cssVar('--ink-2'), align: 'left' }, max: share ? 1 : undefined, axisLabel: { formatter: u.ax } },
    series,
  }, { click: (p) => {
    if (p.componentType === 'xAxis') { const i = bk.list.findIndex(x => x.label === p.value); if (i >= 0) zoomTo(bk, i); return; }
    const s = sr[order[p.seriesIndex]];
    tapGate(`q:${p.seriesIndex}:${p.dataIndex}`, p, () => { if (s.key == null || s.other) zoomTo(bk, p.dataIndex); else drill(s.key); });
  } });
  // table view: one row per period, a column per series
  act.setTable('q-data', () => ({
    columns: ['Period', ...sr.map(s => s.name)], text: [],
    rows: bk.list.map((x, i) => [{ text: x.label, onClick: () => zoomTo(bk, i), title: 'Show this period' }, ...sr.map(s => (s.vals[i] == null ? '–' : unitOf(q.m, 0).full(s.vals[i])))]).reverse(),
  }));
}
function zoomTo(bk, i) { const [a, b] = S.span, x = bk.list[i]; act.setRange(Math.max(a, x.a), Math.min(b, x.b)); }

// Ranked horizontal bars: the shown values (or, ungrouped, the busiest periods). Everything else is a line of text
// under the chart, not a bar: as a bar it would dwarf the values you asked about.
function renderTop(r, host, sr) {
  const q = r.q, { bk, m } = r, rate = m === 'skiprate';
  let rows;
  if (q.g) {
    const keys = r.shown.slice();
    keys.sort((x, y) => (r.totVal(y) ?? -1) - (r.totVal(x) ?? -1));
    const slots = r.slots;
    rows = keys.map(k => ({ key: k, name: nameOf(q.g, k), full: fullOf(q.g, k), v: r.totVal(k), slot: slots.get(k) || 0 }));
  } else {
    const s = sr[0];
    rows = bk.list.map((x, i) => ({ bucket: i, name: x.label, full: x.label, v: s.vals[i], slot: -1 })).filter(x => (rate ? x.v != null : x.v > 0)).sort((x, y) => y.v - x.v).slice(0, q.n);
  }
  const max = Math.max(0, ...rows.map(x => x.v || 0)), u = unitOf(m, max), all = valAt(r.all, m, 0) || 0;
  const foot = document.getElementById('qFoot');
  if (q.g && r.other && r.otherTot && r.otherTot.rows[0]) {
    const ov = valAt(r.otherTot, m, 0);
    foot.textContent = `${otherName(q.g)}: ${u.full(ov)}${r.additive && all ? `, ${pct(ov / all)} of the total` : ''}.`;
    foot.classList.remove('hide');
  }
  const neutral = cssVar('--bar');
  host.style.height = `${Math.max(160, rows.length * 30 + 48 + (u.name ? 24 : 0))}px`;
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', `${titleOf(r)}, ranked: ${rows.slice(0, 3).map(x => `${x.full} ${u.full(x.v)}`).join(', ')}. The table below has the numbers.`);
  const L = host.clientWidth < 520 ? 16 : 28, short = (s) => (s.length > L ? `${s.slice(0, L - 1)}…` : s);
  chart(host, {
    aria: { enabled: false },
    grid: { top: 8, left: 8, right: 64, bottom: u.name ? 28 : 8, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => { const x = rows[p.dataIndex]; return `<div class="tt-h">${esc(x.full)}</div>` + tipRow(swCls(x.slot), u.full(x.v), measureLabel(m).toLowerCase()) + (r.additive ? `<div class="tt-r"><b>${esc(pct((x.v || 0) / (all || 1)))}</b> <span>of the whole selection</span></div>` : '') + `<div class="tt-r"><span>${esc(drillHint())}</span></div>`; } },
    yAxis: { type: 'category', inverse: true, data: rows.map(x => short(x.name)), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: cssVar('--ink') }, triggerEvent: true },
    xAxis: { type: 'value', name: u.name, nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: cssVar('--ink-2') }, axisLabel: { formatter: u.ax, hideOverlap: true } },
    series: [{ type: 'bar', barMaxWidth: 18, cursor: 'pointer', data: rows.map(x => ({ value: (x.v || 0) / u.div, itemStyle: { color: x.slot === -1 ? cssVar('--series') : x.slot ? colorOfSlot(x.slot) : neutral, borderRadius: [0, 3, 3, 0] } })),
      label: { show: true, position: 'right', color: cssVar('--ink-2'), fontSize: 12, formatter: (p) => u.full(rows[p.dataIndex].v) } }],
  }, { click: (p) => {
    const i = p.componentType === 'yAxis' ? rows.findIndex(x => short(x.name) === p.value) : p.dataIndex, x = rows[i]; if (!x) return;
    tapGate(`qt:${i}`, p, () => { if (x.bucket != null) zoomTo(bk, x.bucket); else drill(x.key); });
  } });
  act.setTable('q-data', () => ({ columns: [q.g ? fieldLabel(q.g) : 'Period', measureLabel(m)], text: [],
    rows: [...rows.map(x => [{ text: x.full, onClick: () => (x.bucket != null ? zoomTo(bk, x.bucket) : drill(x.key)), title: x.bucket != null ? 'Show this period' : drillHint().replace('Click to ', '') }, u.full(x.v)]),
      ...(foot.classList.contains('hide') ? [] : [[otherName(q.g), u.full(valAt(r.otherTot, m, 0))]])] }));
}

// Group value × time bucket on one sequential scale. Everything else is a grey row on its own scale, so it never
// sets the colours of the rest; a rate's scale stops at the 95th percentile of cells, so a few extreme cells (a
// rate from five streams) don't wash out the others. Empty cells have no data; a real 0 is drawn.
function renderHeat(r, host, sr) {
  const q = r.q, { bk } = r, nB = bk.list.length, rate = q.m === 'skiprate';
  const rows = sr; // ungrouped: one row
  const has = (x) => x != null && (rate || x > 0);
  const cells = []; let max = 0, omax = 0;
  for (const s of rows) for (const x of s.vals) if (has(x)) { if (s.other) { if (x > omax) omax = x; } else { cells.push(x); if (x > max) max = x; } }
  cells.sort((a, b) => a - b);
  const p95 = cells.length ? cells[Math.floor(0.95 * (cells.length - 1))] : 0, capped = rate && p95 > 0 && p95 < max, top = capped ? p95 : max;
  const u = unitOf(q.m, max), data = [], odata = [];
  rows.forEach((s, y) => s.vals.forEach((x, i) => { if (has(x)) (s.other ? odata : data).push([i, y, (s.other ? x : Math.min(x, top)) / u.div]); }));
  host.style.height = `${Math.max(200, rows.length * 26 + 110)}px`;
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', `Heatmap of ${titleOf(r).toLowerCase()}: ${rows.length} rows by ${nB} ${bk.g}s; brighter is more. The table below has the numbers.`);
  if (capped) document.getElementById('qHint').append(` The brightest colour means ${u.ax(top)} or more, so a few extreme cells don’t wash out the rest.`);
  const lab = timeLabels(bk.list, bk.g), L = host.clientWidth < 520 ? 14 : 24, short = (s) => (s.length > L ? `${s.slice(0, L - 1)}…` : s);
  const cellStyle = { borderColor: cssVar('--surface'), borderWidth: nB > 80 ? 0 : 1 }, emph = { itemStyle: { borderColor: cssVar('--ink'), borderWidth: 1 } };
  chart(host, {
    aria: { enabled: false },
    grid: { top: 16, left: 8, right: 16, bottom: 56, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => { const [i, y] = p.data, s = rows[y]; return `<div class="tt-h">${esc(s.full)}</div><div class="tt-r"><span>${esc(bk.list[i].label)}</span></div>` + tipRow(s.other ? 'ctot' : 'cx', u.full(s.vals[i]), measureLabel(q.m).toLowerCase()) + `<div class="tt-r"><span>${esc(s.other || s.key == null ? 'Click to show this period' : drillHint())}</span></div>`; } },
    xAxis: { type: 'category', data: bk.list.map(x => x.label), splitArea: { show: false }, axisTick: { show: false }, axisLabel: { interval: lab.interval, formatter: lab.formatter, hideOverlap: true } },
    yAxis: { type: 'category', inverse: true, data: rows.map(s => short(s.name)), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: cssVar('--ink') } },
    visualMap: [
      heatScale(top / u.div, (x) => u.ax(x), { bottom: 0, left: 'center', seriesIndex: 0, text: [`${u.ax(top / u.div)}${capped ? '+' : ''}`, u.ax(0)] }),
      ...(odata.length ? [{ type: 'continuous', show: false, seriesIndex: 1, min: 0, max: Math.max(1e-9, omax / u.div), inRange: { color: [cssVar('--tl-total'), cssVar('--bar')] } }] : []),
    ],
    series: [{ type: 'heatmap', data, cursor: 'pointer', itemStyle: cellStyle, emphasis: emph },
      ...(odata.length ? [{ type: 'heatmap', data: odata, cursor: 'pointer', itemStyle: cellStyle, emphasis: emph }] : [])],
  }, { click: (p) => { const [i, y] = p.data, s = rows[y]; tapGate(`qh:${i}:${y}`, p, () => { if (s.key == null || s.other) zoomTo(bk, i); else drill(s.key); }); } });
  act.setTable('q-data', () => ({
    columns: ['Period', ...rows.map(s => s.name)], text: [],
    rows: bk.list.map((x, i) => [{ text: x.label, onClick: () => zoomTo(bk, i), title: 'Show this period' }, ...rows.map(s => (s.vals[i] == null ? '–' : u.full(s.vals[i])))]).reverse(),
  }));
}

// Every value of the group (or every period), ranked, with CSV. The values the charts draw keep their swatches.
function renderTable(r, host) {
  const q = r.q, { bk, m } = r, w = words(), all = valAt(r.all, m, 0) || 0, rate = m === 'skiprate';
  const share = r.additive;
  const rateCsv = (x) => (x == null ? '' : x.toFixed(4));
  if (q.g) {
    const keys = r.ranked, d = r.d, u = unitOf(m, Math.max(0, ...keys.slice(0, 1).map(k => r.totVal(k) || 0)));
    const shownSet = new Set(r.drawn.slice(0, MAX_COLOURED));
    grid(host, {
      id: 'q-table', label: titleOf(r), pageSize: 25, noun: [nounOf(q.g, 1), nounOf(q.g)], keys, tie: (x, y) => r.tot.ms[y] - r.tot.ms[x] || x - y,
      sort: ui.tsort, onSort: (col, dir) => { ui.tsort = { col, dir }; renderTable(r, host); host.querySelector(`[data-fk="q-table:sort:${col}"]`)?.focus(); },
      columns: [
        // the rank by the measure, so only while the table is sorted by it
        { id: 'rank', kind: 'rank', label: '#', hidden: !!ui.tsort && !(ui.tsort.col === 'val' && ui.tsort.dir === 'desc') },
        { id: 'name', kind: 'text', primary: true, label: fieldLabel(q.g), get: (k) => fullOf(q.g, k), fmt: (k) => nameOf(q.g, k), sub: d.sub ? (k) => d.sub(k) : null, swatch: (k) => (shownSet.has(k) ? r.slots.get(k) || 0 : undefined), csv: (k) => fullOf(q.g, k) },
        { id: 'val', kind: 'bar', label: measureLabel(m), unit: m === 'ms' ? u.name || (u.div === 3.6e6 ? 'hours' : 'minutes') : null, get: (k) => r.totVal(k) ?? null, fmt: (k) => (m === 'ms' ? fmtMs(r.totVal(k), u) : u.full(r.totVal(k))), csv: (k) => (m === 'ms' ? Math.round(r.totVal(k) / 1000) : rate ? rateCsv(r.totVal(k)) : r.totVal(k)), csvLabel: m === 'ms' ? 'Time listened (seconds)' : measureLabel(m) },
        ...(share ? [{ id: 'share', kind: 'num', label: 'Share', cls: 'in-opt', get: (k) => (r.totVal(k) || 0) / (all || 1), fmt: (k) => pct((r.totVal(k) || 0) / (all || 1)), csv: (k) => ((r.totVal(k) || 0) / (all || 1)).toFixed(4) }] : []),
        ...(m !== 'ms' ? [{ id: 'ms', kind: 'num', label: 'Time', cls: 'in-opt', get: (k) => r.tot.ms[k], fmt: (k) => fmtDuration(r.tot.ms[k]), csv: (k) => Math.round(r.tot.ms[k] / 1000), csvLabel: 'Time (seconds)' }] : []),
        ...(m !== 'plays' ? [{ id: 'plays', kind: 'num', label: 'Plays', cls: 'in-opt', get: (k) => r.tot.pl[k], fmt: (k) => fmtInt(r.tot.pl[k]), csv: (k) => r.tot.pl[k] }] : []),
      ],
      search: (k) => fullOf(q.g, k), filterLabel: `Filter ${nounOf(q.g)}`, csv: 'query',
      onOpen: (k, o) => (ENTITY.has(q.g) && o?.page ? act.go(q.g, k) : drill(k)), openHint: drillHint().replace('Click to ', '').replace(/^./, c => c.toUpperCase()),
      onFilter: q.g === 'kind' ? null : (k) => act.toggle(q.g, k), onExclude: q.g === 'kind' ? null : (k) => act.exclude(q.g, k),
      selected: S.route.sel?.[0]?.dk === q.g ? S.route.sel[0].key : null,
      empty: `No ${w.artists === 'artists' ? 'plays' : 'streams'} here.`,
    });
  } else {
    const s = seriesOf(r)[0], keys = bk.list.map((_, i) => i).filter(i => (rate ? s.vals[i] != null : s.vals[i] > 0));
    const u = unitOf(m, Math.max(0, ...keys.map(i => s.vals[i] || 0)));
    grid(host, {
      id: 'q-table-t', label: titleOf(r), pageSize: 25, noun: [bk.g, `${bk.g}s`], keys: keys.slice().reverse(),
      sort: ui.tsort, onSort: (col, dir) => { ui.tsort = { col, dir }; renderTable(r, host); },
      columns: [
        { id: 'name', kind: 'text', primary: true, label: cap(bk.g), get: (i) => bk.list[i].a, fmt: (i) => bk.list[i].label, csv: (i) => bk.list[i].label },
        { id: 'val', kind: 'bar', label: measureLabel(m), unit: m === 'ms' ? (u.div === 3.6e6 ? 'hours' : 'minutes') : null, get: (i) => s.vals[i] ?? 0, fmt: (i) => (m === 'ms' ? fmtMs(s.vals[i], u) : u.full(s.vals[i])), csv: (i) => (m === 'ms' ? Math.round(s.vals[i] / 1000) : rate ? rateCsv(s.vals[i]) : s.vals[i]), csvLabel: m === 'ms' ? 'Time listened (seconds)' : measureLabel(m) },
      ],
      csv: 'query', onOpen: (i) => zoomTo(bk, i), openHint: 'Show this period',
    });
  }
}
const fmtMs = (ms, u) => { const x = (ms || 0) / u.div; return x <= 0 ? '0' : x < 0.1 ? '<0.1' : x >= 100 ? fmtInt(x) : x.toFixed(1); };

// for tests
export const _query = { compute: () => compute(Q()), agg, Q, slotsFor, valuesOf, fcache: () => fcache };
