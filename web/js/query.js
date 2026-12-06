// Query: build your own chart. One row reads like a sentence (what to measure, from which plays, grouped by what,
// which values to show, over what time step), then pick how to see it: bars, lines, area, share, a ranked top list,
// a table or a heatmap. Modelled on the DRUIDS metric query editor and its widget types (behaviour, not looks).
// The "from" part is the app's own filters (the same chips and facets), so there is one source of truth for which
// plays count; "Show" only decides which series are drawn. Every part of the query lives in the URL.
import { S, act, cssVar, buckets, timeLabels, colorSlot, rangeName, cap, words, heatScale, pct, fromTo } from './core.js';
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
const TOPS = [5, 10, 20, 50];
const STEPS = [['auto', 'Auto'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']];
const VIZ = [['bars', 'Bars'], ['lines', 'Lines'], ['area', 'Area'], ['share', 'Share'], ['top', 'Top list'], ['table', 'Table'], ['heat', 'Heatmap']];
const OVER_TIME = new Set(['bars', 'lines', 'area', 'share', 'heat']);
const MAX_COLOURED = 8; // the palette has eight validated hues; a ninth is never made up
const MAX_CHOSEN = 20;

export const qDefault = () => ({ m: 'ms', g: 'artist', n: 10, k: null, o: false, t: 'auto', v: 'bars' });
const Q = () => S.q || (S.q = qDefault());

// URL: qm measure, qg group (none for no grouping), qn top N, qk chosen values (dot-separated ids; present means
// "Chosen values"), qo=1 adds Everything else, qt time step, qv visualization. Defaults are left out.
export function qParams(q = Q()) {
  const o = {};
  if (q.m !== 'ms') o.qm = q.m;
  if (q.g !== 'artist') o.qg = q.g || 'none';
  if (q.g && q.k) o.qk = q.k.join('.');
  else if (q.n !== 10) o.qn = String(q.n);
  if (q.o) o.qo = '1';
  if (q.t !== 'auto') o.qt = q.t;
  if (q.v !== 'bars') o.qv = q.v;
  return o;
}
export function qRead(p, sameData) {
  const q = qDefault(), v = S.v;
  if (MEASURES.includes(p.get('qm'))) q.m = p.get('qm');
  const g = p.get('qg'); if (g === 'none') q.g = null; else if (FIELDS.includes(g)) q.g = g;
  if (TOPS.includes(+p.get('qn'))) q.n = +p.get('qn');
  if (q.g && sameData && p.has('qk')) q.k = [...new Set(p.get('qk').split('.').filter(x => /^\d+$/.test(x)).map(Number).filter(x => x < v.dims[q.g].size))].slice(0, MAX_CHOSEN);
  q.o = p.get('qo') === '1';
  if (STEPS.some(s => s[0] === p.get('qt'))) q.t = p.get('qt');
  if (VIZ.some(s => s[0] === p.get('qv'))) q.v = p.get('qv');
  return q;
}

// ---------------------------------------------------------------- names and units

const fieldLabel = (f) => { const w = words(); return ENTITY.has(f) ? cap(w[f]) : f === 'kind' ? 'Type' : S.v.dims[f].label; };
function measureLabel(m) {
  const w = words();
  return { ms: 'Time listened', plays: 'Plays', skips: 'Skips', skiprate: 'Skip rate', artists: `Different ${w.artists}`, albums: `Different ${w.albums}`, songs: `Different ${w.songs}`, days: 'Days with listening' }[m];
}
const nameOf = (f, k) => S.v.dims[f].name(k);
const fullOf = (f, k) => { const d = S.v.dims[f]; return d.full ? d.full(k) : d.name(k); };
// One unit for an axis, from its largest value: hours or minutes, a count, or a percentage.
function unitOf(m, max, share) {
  if (share) return { div: 1, name: 'share', ax: (x) => `${Math.round(x * 100)}%`, full: (x) => pct(x) };
  if (m === 'ms') return max >= 3.6e6
    ? { div: 3.6e6, name: 'hours', ax: (x) => `${x < 10 ? +x.toFixed(1) : compact(x)} h`, full: fmtDuration }
    : { div: 60000, name: 'minutes', ax: (x) => `${compact(x)} min`, full: fmtDuration };
  if (m === 'skiprate') return { div: 1, name: 'skip rate', ax: (x) => `${Math.round(x * 100)}%`, full: (x) => (x == null ? '–' : pct(x)) };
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

// Colour slots for the listed series, in listing order: a value keeps the colour it has elsewhere in the app when
// that colour is still free, then the free slots go out in order. Past eight there is no colour (0).
function slotsFor(dim, keys) {
  const out = new Map(), used = new Set();
  for (const k of keys.slice(0, MAX_COLOURED)) { const s = dim ? colorSlot(dim, k) : 0; if (s && !used.has(s)) { out.set(k, s); used.add(s); } }
  for (const k of keys.slice(0, MAX_COLOURED)) if (!out.has(k)) for (let s = 1; s <= 8; s++) if (!used.has(s)) { out.set(k, s); used.add(s); break; }
  return out;
}

let memo = { key: '', r: null };
function compute(q) {
  const key = JSON.stringify([S.v.tz, S.thr, S.f.from, S.f.to, [...S.f.kinds], Object.entries(S.f.sets).map(([k, x]) => [k, [...x]]), Object.entries(S.f.not).map(([k, x]) => [k, [...x]]), q, S.span, S.colorOf.size && [...S.colorOf]]);
  if (memo.key === key && memo.v === S.v) return memo.r;
  const t0 = performance.now();
  const v = S.v, idx = S.idx, m = q.m, d = q.g ? v.dims[q.g] : null;
  const [a, b] = S.span, bk = buckets(a, b, q.t === 'auto' ? undefined : q.t), nB = bk.list.length;
  const r = { q, bk, d, m, additive: ADDITIVE.has(m) };
  // every value of the group over the whole range: the ranking, the top list and the table
  if (d) {
    const tot = agg(idx, d.col, null, d.size, null, 1, m);
    const keys = []; for (let k = 0; k < d.size; k++) if (tot.rows[k]) keys.push(k);
    const val = (k) => valAt(tot, m, k) ?? -1;
    keys.sort((x, y) => val(y) - val(x) || tot.ms[y] - tot.ms[x] || x - y);
    r.tot = tot; r.ranked = keys; r.totVal = (k) => valAt(tot, m, k);
    let shown = q.k ? q.k.slice() : keys.slice(0, q.n);
    // ordered fields (hours, weekdays, years) read best in their own order
    if (!q.k && d.ordered) shown.sort((x, y) => x - y);
    r.shown = shown;
    r.slots = slotsFor(q.g, shown);
  } else { r.shown = []; r.slots = new Map(); }
  // series over time: at most eight coloured series; the rest of the values go into Everything else
  const drawn = r.shown.slice(0, q.v === 'heat' ? MAX_CHOSEN * 3 : MAX_COLOURED);
  r.drawn = drawn;
  r.folded = r.shown.length - drawn.length;
  r.other = !!d && q.o;
  if (d) {
    const lut = new Int32Array(d.size).fill(r.other ? drawn.length : -1);
    drawn.forEach((k, i) => { lut[k] = i; });
    r.cells = agg(idx, d.col, lut, drawn.length + (r.other ? 1 : 0), bk.keyOf, nB, m);
    // Everything else as one value, for the top list
    if (r.other) { const lo = new Int32Array(d.size).fill(0); for (const k of r.shown) lo[k] = -1; r.otherTot = agg(idx, d.col, lo, 1, null, 1, m); }
    // does Everything else hold anything?
    if (r.other) { let any = 0; for (let x = 0; x < nB; x++) any += r.cells.rows[drawn.length * nB + x]; if (!any) { r.other = false; r.cells = agg(idx, d.col, lut.map(x => (x === drawn.length ? -1 : x)), drawn.length, bk.keyOf, nB, m); } }
  } else r.cells = agg(idx, null, null, 1, bk.keyOf, nB, m);
  r.all = agg(idx, null, null, 1, null, 1, m); // the whole selection, one number
  r.ms = performance.now() - t0;
  memo = { key, r, v: S.v };
  return r;
}

// The series to draw: [{ key, name, full, slot, cls, vals }], Everything else last.
function seriesOf(r) {
  const { bk, m, cells } = r, nB = bk.list.length, out = [], seenNames = new Map();
  const vals = (s) => Array.from({ length: nB }, (_, x) => valAt(cells, m, s * nB + x));
  const uniq = (nm) => { const c = (seenNames.get(nm) || 0) + 1; seenNames.set(nm, c); return c > 1 ? `${nm} (${c})` : nm; };
  if (!r.d) out.push({ key: null, name: measureLabel(m), full: measureLabel(m), slot: -1, vals: vals(0) });
  else {
    r.drawn.forEach((k, s) => out.push({ key: k, name: uniq(nameOf(r.q.g, k)), full: fullOf(r.q.g, k), slot: r.slots.get(k) || 0, vals: vals(s) }));
    if (r.other) out.push({ key: -1, name: 'Everything else', full: 'Everything else', slot: 0, other: true, vals: vals(r.drawn.length) });
  }
  return out;
}
const colorOfSlot = (s) => (s === -1 ? cssVar('--series') : s ? palette()[s - 1] : cssVar('--tl-total'));
const swCls = (s) => (s === -1 ? 'cs' : s ? `c${s}` : 'ctot');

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

let ui = { panel: null, field: 'artist', addQ: '', pickQ: '', tsort: null, said: '' };
const setQ = (patch, fk) => { Object.assign(Q(), patch); act.render({ fk, keepPanel: true }); };

export const queryPage = {
  mount(root) {
    const qb = el('section', { class: 'card qb', 'aria-labelledby': 'qbH' });
    qb.append(el('h2', { id: 'qbH', class: 'sr' }, 'Build a query'),
      el('div', { id: 'qRow', class: 'qrow' }), el('div', { id: 'qPanel', class: 'qpanel hide' }), el('div', { id: 'qPresets', class: 'qpresets' }));
    const res = el('section', { class: 'card qres-card', 'aria-labelledby': 'qTitle', id: 'qResult' });
    const head = el('div', { class: 'chead qhead' });
    head.append(el('h2', { id: 'qTitle' }), el('div', { id: 'qViz', class: 'seg sm qviz scrollx', role: 'group', 'aria-label': 'Show it as' }));
    res.append(head, el('p', { class: 'hint', id: 'qHint' }), el('div', { id: 'qChart', class: 'chart-host qchart' }), el('div', { id: 'qGrid', class: 'gtable' }), tableView('q-data', 'Query result as a table'));
    root.replaceChildren(el('div', { id: 'qEmpty', class: 'hide' }), qb, res);
  },
  update() {
    const none = !S.idx.length;
    renderRow(); renderPanel(); renderPresets();
    document.getElementById('qResult').classList.toggle('hide', none);
    document.getElementById('qEmpty').classList.toggle('hide', !none);
    if (none) { document.getElementById('qEmpty').replaceChildren(act.emptyState('plays')); return; }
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

function renderRow() {
  const q = Q(), row = document.getElementById('qRow');
  const measure = select('qM', MEASURES.map(m => [m, measureLabel(m)]), q.m, (m) => {
    // a measure that doesn't add up can't be stacked into area or share
    const patch = { m }; if (!ADDITIVE.has(m) && (q.v === 'area' || q.v === 'share')) patch.v = 'lines';
    setQ(patch, 'qM');
  });
  // from: the time range and the filters, as tokens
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
  add.onclick = () => { ui.panel = ui.panel === 'filter' ? null : 'filter'; renderRow(); renderPanel(); (ui.panel ? document.getElementById('qFF') : document.getElementById('qAdd'))?.focus(); };
  from.append(add);
  const group = select('qG', [['none', 'Nothing'], ...FIELDS.map(f => [f, fieldLabel(f)])], q.g || 'none', (g) => {
    if (g === 'kind' && S.f.kinds.size === 1) act.say('Only one type is in the filters, so grouping by type shows one series. Add podcasts or audiobooks in the Type filter.');
    if (ui.panel === 'pick') ui.panel = null;
    setQ({ g: g === 'none' ? null : g, k: null }, 'qG');
  });
  const parts = [seg('Measure', 'qM', measure), seg('From', null, from), seg('Group by', 'qG', group)];
  if (q.g) {
    const show = select('qN', [...TOPS.map(n => [String(n), `Top ${n}`]), ['pick', 'Chosen values']], q.k ? 'pick' : String(q.n), (x) => {
      if (x === 'pick') { ui.panel = 'pick'; ui.pickQ = ''; const r = compute(q); setQ({ k: r.shown.slice(0, MAX_COLOURED) }, 'qN'); }
      else { if (ui.panel === 'pick') ui.panel = null; setQ({ n: +x, k: null }, 'qN'); }
    });
    const ctl = [show];
    if (q.k) {
      const eb = el('button', { type: 'button', class: 'btn sm', id: 'qPickBtn', 'data-fk': 'qPickBtn', 'aria-expanded': String(ui.panel === 'pick'), 'aria-controls': 'qPanel' }, `Choose values (${q.k.length})`);
      eb.onclick = () => { ui.panel = ui.panel === 'pick' ? null : 'pick'; renderRow(); renderPanel(); (ui.panel ? document.getElementById('qPS') : document.getElementById('qPickBtn'))?.focus(); };
      ctl.push(eb);
    }
    const ol = el('label', { class: 'check qother' }), ob = el('input', { type: 'checkbox', id: 'qO', 'data-fk': 'qO' });
    ob.checked = q.o; ob.onchange = () => setQ({ o: ob.checked }, 'qO');
    ol.append(ob, document.createTextNode('Everything else'));
    ctl.push(ol);
    parts.push(seg('Show', 'qN', ...ctl));
  }
  const over = select('qT', STEPS, q.t, (t) => setQ({ t }, 'qT'));
  const os = seg('Over', 'qT', over); os.classList.toggle('hide', !OVER_TIME.has(q.v)); parts.push(os);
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
}

// The filters as tokens: [text, remove, negative, focus key]
function tokens() {
  const f = S.f, out = [];
  if (!(f.kinds.size === 1 && f.kinds.has(0))) out.push([`Type is ${[...f.kinds].sort().map(k => KIND_NAMES[k]).join(' or ')}`, () => { f.kinds = new Set([0]); }, false, 'qtok:kind']);
  for (const [d, set] of Object.entries(f.sets)) for (const k of set) out.push([`${fieldLabel(d)} is ${fullOf(d, k)}`, () => set.delete(k), false, `qtok:${d}:${k}`]);
  for (const [d, set] of Object.entries(f.not)) for (const k of set) out.push([`${fieldLabel(d)} is not ${fullOf(d, k)}`, () => set.delete(k), true, `qtok:-${d}:${k}`]);
  return out;
}

// ---------------------------------------------------------------- the panels under the row (add filter, choose values)

function renderPanel() {
  const host = document.getElementById('qPanel'), q = Q();
  if (ui.panel === 'pick' && !q.k) ui.panel = null;
  host.classList.toggle('hide', !ui.panel);
  if (!ui.panel) { host.replaceChildren(); return; }
  host.onkeydown = (e) => { if (e.key === 'Escape' && !(e.target.matches('input[type=search]') && e.target.value)) { e.preventDefault(); e.stopPropagation(); const back = ui.panel === 'filter' ? 'qAdd' : 'qPickBtn'; ui.panel = null; renderRow(); renderPanel(); document.getElementById(back)?.focus(); } };
  if (ui.panel === 'filter') filterPanel(host); else pickPanel(host);
}

// Values of a field with their amounts under every other filter (as the facets count them).
function valuesOf(field, idx) {
  const v = S.v, d = v.dims[field], g = groupBy(v, idx, d.col, d.size, S.thr), keys = [];
  for (let k = 0; k < d.size; k++) if (g.any[k]) keys.push(k);
  if (d.ordered) keys.sort((x, y) => x - y); else keys.sort((x, y) => g.ms[y] - g.ms[x] || x - y);
  return { keys, g };
}
const amount = (g, k) => fmtDuration(g.ms[k]);
const matches = (field, keys, text, limit) => {
  const s = text.trim().toLowerCase(), out = [];
  let n = 0;
  for (const k of keys) { if (s && !fullOf(field, k).toLowerCase().includes(s)) continue; n++; if (out.length < limit) out.push(k); }
  return { list: out, n };
};

function filterPanel(host) {
  const v = S.v, f = ui.field;
  const head = el('div', { class: 'qph' });
  const lab = el('label', { class: 'field sm' }, 'Field ');
  const fs = select('qFF', FIELDS.map(x => [x, fieldLabel(x)]), f, (x) => { ui.field = x; ui.addQ = ''; filterPanel(host); document.getElementById('qFF').focus(); });
  lab.append(fs);
  const search = el('input', { type: 'search', id: 'qFS', class: 'qsearch', 'data-fk': 'qFS', placeholder: `Search ${fieldLabel(f).toLowerCase()} values`, 'aria-label': `Search ${fieldLabel(f).toLowerCase()} values`, autocomplete: 'off', spellcheck: 'false' });
  search.value = ui.addQ;
  const done = el('button', { type: 'button', class: 'btn sm', 'data-fk': 'qFDone' }, 'Done');
  done.onclick = () => { ui.panel = null; renderRow(); renderPanel(); document.getElementById('qAdd')?.focus(); };
  head.append(lab, search, done);
  const note = el('p', { class: 'hint qpnote', id: 'qFNote', 'aria-live': 'polite' });
  const list = el('ul', { class: 'qvals', role: 'list', 'aria-label': `${fieldLabel(f)} values` });
  // Counted under every other filter, so values this field already rules out still show (as the facets do).
  const idx = f === 'kind' ? mask(v, { ...S.f, kinds: new Set([0, 1, 2]) }) : mask(v, without(S.f, f));
  const { keys, g } = valuesOf(f, idx);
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
    note.textContent = !n ? `No ${fieldLabel(f).toLowerCase()} value matches.` : n > shown.length ? `Showing ${shown.length} of ${fmtInt(n)}. Search to find others.` : `${fmtInt(n)} ${n === 1 ? 'value' : 'values'}. “Is” keeps only plays with the values you pick; “Is not” leaves a value out.`;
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
  const search = el('input', { type: 'search', id: 'qPS', class: 'qsearch', 'data-fk': 'qPS', placeholder: `Search ${fieldLabel(f).toLowerCase()} values`, 'aria-label': `Search ${fieldLabel(f).toLowerCase()} values to show`, autocomplete: 'off', spellcheck: 'false' });
  search.value = ui.pickQ;
  const clear = el('button', { type: 'button', class: 'btn sm quiet', 'data-fk': 'qPClear' }, 'Clear all');
  clear.onclick = () => setQ({ k: [] }, 'qPS');
  const top = el('button', { type: 'button', class: 'btn sm quiet', 'data-fk': 'qPTop' }, `Use the top ${MAX_COLOURED}`);
  top.onclick = () => setQ({ k: r.ranked.slice(0, MAX_COLOURED) }, 'qPTop');
  const done = el('button', { type: 'button', class: 'btn sm', 'data-fk': 'qPDone' }, 'Done');
  done.onclick = () => { ui.panel = null; renderRow(); renderPanel(); document.getElementById('qPickBtn')?.focus(); };
  head.append(search, top, clear, done);
  const note = el('p', { class: 'hint qpnote', 'aria-live': 'polite' });
  const list = el('ul', { class: 'qvals', role: 'list', 'aria-label': `${fieldLabel(f)} values to show` });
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
      lab.append(cb); if (on) lab.append(el('span', { class: `sw${slot ? ` c${slot}` : ''}`, 'aria-hidden': 'true' })); lab.append(el('span', { class: 'qvn', title: name }, name));
      const tv = r.totVal(k);
      li.append(lab, el('span', { class: 'qva' }, tv == null ? '–' : unitOf(q.m, 0).full(tv)));
      return li;
    }));
    note.textContent = `${q.k.length} chosen${q.k.length > MAX_COLOURED ? `; charts over time colour the first ${MAX_COLOURED} and put the rest in Everything else` : ''}. ${n > shown.length ? `Showing ${shown.length} of ${fmtInt(n)}; search to find others.` : ''}`;
  };
  let t; search.oninput = () => { clearTimeout(t); t = setTimeout(() => { ui.pickQ = search.value; fill(); }, 80); };
  fill();
  host.replaceChildren(head, note, list);
}

// ---------------------------------------------------------------- examples

const PRESETS = [
  ['Top artists by month', { m: 'ms', g: 'artist', n: 10, k: null, o: false, t: 'month', v: 'bars' }],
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
    b.onclick = () => { ui.panel = null; S.q = { ...p }; act.render({ fk: `qpre:${i}`, keepPanel: true }); };
    box.append(b);
  });
  host.replaceChildren(box);
}

// ---------------------------------------------------------------- the result

function titleOf(r) {
  const q = r.q, ml = measureLabel(q.m), step = { day: 'per day', week: 'per week', month: 'per month', year: 'per year' }[r.bk.g];
  const by = q.g ? ` by ${fieldLabel(q.g).toLowerCase()}` : '';
  return `${ml}${by}${OVER_TIME.has(q.v) ? `, ${step}` : ''}`;
}

function renderResult() {
  const q = Q(), r = compute(q), host = document.getElementById('qChart'), gh = document.getElementById('qGrid');
  const sr = seriesOf(r);
  document.getElementById('qTitle').textContent = titleOf(r);
  // what is drawn, in words
  const w = [], [a, b] = S.span;
  w.push(`${rangeName(a, b)}, with the filters above.`);
  if (q.g) {
    if (q.k) w.push(q.k.length ? `${q.k.length} chosen ${q.k.length === 1 ? 'value' : 'values'}${r.other ? ', and everything else in grey' : ''}.` : 'No values chosen yet. Choose some under Show.');
    else w.push(q.n >= r.ranked.length ? `All ${fmtInt(r.ranked.length)} ${r.ranked.length === 1 ? 'value' : 'values'}.` : `Top ${q.n} of ${fmtInt(r.ranked.length)} by ${measureLabel(q.m).toLowerCase()}${r.other ? ', and everything else in grey' : ''}.`);
    if (OVER_TIME.has(q.v) && q.v !== 'heat' && r.folded > 0) w.push(`Charts over time draw ${MAX_COLOURED} at most; the other ${r.folded} are ${r.other ? 'in Everything else' : 'left out'}.`);
  }
  if (q.m === 'skiprate') w.push(`Skip rate is skipped streams out of all streams; with fewer than ${MIN_RATE} streams there is no rate.`);
  else if (!r.additive) w.push(`A ${q.m === 'days' ? 'day' : words()[q.m.slice(0, -1)]} counted in one ${q.g ? 'value or ' : ''}period can count again in another, so these don’t add up to the total.`);
  if (q.v === 'share' && q.g && !r.other) w.push('Shares are of the values shown, not of all listening.');
  if (q.v === 'bars' && !r.additive && sr.length > 1) w.push('Bars stand side by side, since this measure doesn’t stack.');
  if (OVER_TIME.has(q.v) || q.v === 'top') w.push(drillHint().replace('Click', 'Click a mark') + '.');
  document.getElementById('qHint').textContent = w.join(' ');
  const isTable = q.v === 'table';
  host.classList.toggle('hide', isTable); gh.classList.toggle('hide', !isTable);
  document.querySelector('details.tbl[data-for="q-data"]').classList.toggle('hide', isTable);
  if (isTable) { gh.replaceChildren(); renderTable(r, gh); }
  else if (q.v === 'top') renderTop(r, host, sr);
  else if (q.v === 'heat') renderHeat(r, host, sr);
  else renderTime(r, host, sr);
  // announce a changed result (filters are announced by the shell)
  const key = JSON.stringify(q);
  if (ui.said && ui.said !== key) act.say(`${titleOf(r)}. ${w.slice(1, 2).join(' ')}`.trim());
  ui.said = key;
  queryPage.last = { title: titleOf(r), series: sr.map(s => ({ key: s.key, name: s.name, slot: s.slot, total: s.vals.reduce((t, x) => t + (x || 0), 0) })), ms: r.ms, viz: q.v };
}

// tooltip rows: value then name, with the series' swatch
const tipRow = (cls, value, name) => `<div class="tt-r"><span class="tt-k ${cls}"></span><b>${esc(value)}</b> <span>${esc(name)}</span></div>`;

function renderTime(r, host, sr) {
  const q = r.q, { bk } = r, nB = bk.list.length, share = q.v === 'share', stack = (q.v === 'bars' || q.v === 'area' || share) && r.additive;
  host.style.height = '';
  let data = sr.map(s => s.vals.slice());
  if (share) for (let x = 0; x < nB; x++) { let t = 0; for (const d of data) t += d[x] || 0; for (const d of data) d[x] = t ? (d[x] || 0) / t : 0; }
  let max = 0;
  if (stack && !share) for (let x = 0; x < nB; x++) { let t = 0; for (const d of data) t += d[x] || 0; if (t > max) max = t; }
  else for (const d of data) for (const x of d) if (x > max) max = x;
  const u = unitOf(q.m, max, share), lab = timeLabels(bk.list, bk.g);
  const surf = cssVar('--surface');
  // stacked in slot order (the palette's validated neighbour order), Everything else on top; the legend keeps rank order
  const order = sr.map((s, i) => i);
  if (stack) order.sort((i, j) => (sr[i].other ? 99 : sr[i].slot) - (sr[j].other ? 99 : sr[j].slot) || i - j);
  const raw = sr.map(s => s.vals);
  const series = order.map((i) => {
    const s = sr[i], c = colorOfSlot(s.slot), d = data[i].map(x => (x == null ? null : x / u.div));
    const base = { name: s.name, data: d, itemStyle: { color: c }, emphasis: { focus: 'series' }, cursor: 'pointer' };
    if (q.v === 'lines' || (q.v === 'area' && !stack)) return { ...base, type: 'line', symbol: nB > 40 ? 'none' : 'circle', symbolSize: 8, showSymbol: nB <= 40, lineStyle: { width: 2, color: c }, connectNulls: false };
    if (q.v === 'area') return { ...base, type: 'line', stack: 'a', symbol: 'none', lineStyle: { width: 1, color: surf }, areaStyle: { color: c, opacity: 1 } };
    return { ...base, type: 'bar', stack: stack ? 'a' : undefined, barCategoryGap: nB > 60 ? 1 : '20%', barMaxWidth: 48, itemStyle: { color: c, borderColor: surf, borderWidth: stack && nB <= 120 ? 1 : 0, borderRadius: !stack && sr.length === 1 ? [3, 3, 0, 0] : 0 } };
  });
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', `${titleOf(r)}: ${sr.length} ${sr.length === 1 ? 'series' : 'series'} over ${nB} ${bk.g}s. The table below has the numbers.`);
  chart(host, {
    aria: { enabled: false },
    grid: { top: sr.length > 1 ? 64 : 32, left: 8, right: 16, bottom: 8, containLabel: true },
    legend: sr.length > 1 ? { type: 'scroll', top: 0, left: 0, right: 0, data: sr.map(s => s.name), textStyle: { width: 150, overflow: 'truncate' }, pageTextStyle: { color: cssVar('--ink-2') }, pageIconColor: cssVar('--ink-2'), pageIconInactiveColor: cssVar('--ink-3') } : undefined,
    tooltip: { trigger: 'axis', axisPointer: { type: q.v === 'lines' ? 'line' : 'shadow' }, formatter: (ps) => {
      const x = ps[0].dataIndex, rows = sr.map((s, i) => ({ s, v: raw[i][x], sh: share ? data[i][x] : null })).filter(o => o.v != null && (o.v > 0 || !r.additive));
      rows.sort((p1, p2) => (p1.s.other ? 1 : 0) - (p2.s.other ? 1 : 0) || (p2.v - p1.v));
      let h = `<div class="tt-h">${esc(bk.list[x].label)}</div>`;
      for (const o of rows.slice(0, 12)) h += tipRow(swCls(o.s.slot), share ? `${pct(o.sh)} · ${unitOf(q.m, 0).full(o.v)}` : unitOf(q.m, 0).full(o.v), o.s.full);
      if (rows.length > 12) h += `<div class="tt-r"><span>and ${rows.length - 12} more</span></div>`;
      if (r.additive && sr.length > 1) { let t = 0; for (const o of rows) t += o.v; h += `<div class="tt-r"><b>${esc(unitOf(q.m, 0).full(t))}</b> <span>in all${q.g && !r.other ? ' shown' : ''}</span></div>`; }
      return h + `<div class="tt-r"><span>${esc(drillHint())}</span></div>`;
    } },
    xAxis: { type: 'category', data: bk.list.map(x => x.label), triggerEvent: true, axisTick: { show: false }, axisLabel: { interval: lab.interval, formatter: lab.formatter, hideOverlap: true } },
    yAxis: { type: 'value', name: u.name, nameTextStyle: { color: cssVar('--ink-2'), align: 'left' }, max: share ? 1 : undefined, axisLabel: { formatter: u.ax } },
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

// Ranked horizontal bars: the shown values (or, ungrouped, the busiest periods), Everything else last.
function renderTop(r, host, sr) {
  const q = r.q, { bk, m } = r;
  let rows;
  if (q.g) {
    const keys = q.k ? q.k.slice() : r.ranked.slice(0, q.n);
    keys.sort((x, y) => (r.totVal(y) ?? -1) - (r.totVal(x) ?? -1));
    const slots = r.slots;
    rows = keys.map(k => ({ key: k, name: nameOf(q.g, k), full: fullOf(q.g, k), v: r.totVal(k), slot: slots.get(k) || 0, cls: slots.get(k) ? `c${slots.get(k)}` : null }));
    if (r.other && r.otherTot && r.otherTot.rows[0]) rows.push({ key: -1, name: 'Everything else', full: 'Everything else', v: valAt(r.otherTot, m, 0), slot: 0, other: true });
  } else {
    const s = sr[0];
    rows = bk.list.map((x, i) => ({ bucket: i, name: x.label, full: x.label, v: s.vals[i], slot: -1 })).filter(x => x.v).sort((x, y) => y.v - x.v).slice(0, q.n);
  }
  const max = Math.max(0, ...rows.map(x => x.v || 0)), u = unitOf(m, max);
  const neutral = cssVar('--bar');
  host.style.height = `${Math.max(160, rows.length * 30 + 48)}px`;
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', `${titleOf(r)}, ranked: ${rows.slice(0, 3).map(x => `${x.full} ${u.full(x.v)}`).join(', ')}. The table below has the numbers.`);
  const L = host.clientWidth < 520 ? 16 : 28, short = (s) => (s.length > L ? `${s.slice(0, L - 1)}…` : s);
  chart(host, {
    aria: { enabled: false },
    grid: { top: 24, left: 8, right: 56, bottom: 8, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => { const x = rows[p.dataIndex]; return `<div class="tt-h">${esc(x.full)}</div>` + tipRow(x.other ? 'ctot' : x.slot === -1 ? 'cs' : x.slot ? `c${x.slot}` : 'cx', u.full(x.v), measureLabel(m).toLowerCase()) + (r.additive ? `<div class="tt-r"><b>${esc(pct((x.v || 0) / (valAt(r.all, m, 0) || 1)))}</b> <span>of the whole selection</span></div>` : '') + (x.other ? '' : `<div class="tt-r"><span>${esc(drillHint())}</span></div>`); } },
    yAxis: { type: 'category', inverse: true, data: rows.map(x => short(x.name)), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: cssVar('--ink') }, triggerEvent: true },
    xAxis: { type: 'value', name: u.name, nameTextStyle: { color: cssVar('--ink-2') }, axisLabel: { formatter: u.ax, hideOverlap: true } },
    series: [{ type: 'bar', barMaxWidth: 18, cursor: 'pointer', data: rows.map(x => ({ value: (x.v || 0) / u.div, itemStyle: { color: x.other ? cssVar('--tl-total') : x.slot === -1 ? cssVar('--series') : x.slot ? colorOfSlot(x.slot) : neutral, borderRadius: [0, 3, 3, 0] } })),
      label: { show: true, position: 'right', color: cssVar('--ink-2'), fontSize: 12, formatter: (p) => u.full(rows[p.dataIndex].v) } }],
  }, { click: (p) => {
    const i = p.componentType === 'yAxis' ? rows.findIndex(x => short(x.name) === p.value) : p.dataIndex, x = rows[i]; if (!x) return;
    tapGate(`qt:${i}`, p, () => { if (x.bucket != null) zoomTo(bk, x.bucket); else drill(x.key); });
  } });
  act.setTable('q-data', () => ({ columns: [q.g ? fieldLabel(q.g) : 'Period', measureLabel(m)], text: [],
    rows: rows.map(x => [x.other ? x.name : { text: x.full, onClick: () => (x.bucket != null ? zoomTo(bk, x.bucket) : drill(x.key)), title: x.bucket != null ? 'Show this period' : drillHint().replace('Click to ', '') }, u.full(x.v)]) }));
}

// Group value × time bucket on one sequential scale.
function renderHeat(r, host, sr) {
  const q = r.q, { bk } = r, nB = bk.list.length;
  const rows = sr; // ungrouped: one row
  let max = 0; for (const s of rows) for (const x of s.vals) if (x > max) max = x;
  const u = unitOf(q.m, max), data = [];
  rows.forEach((s, y) => s.vals.forEach((x, i) => { if (x) data.push([i, y, x / u.div]); }));
  host.style.height = `${Math.max(200, rows.length * 26 + 110)}px`;
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', `Heatmap of ${titleOf(r).toLowerCase()}: ${rows.length} rows by ${nB} ${bk.g}s; darker is more. The table below has the numbers.`);
  const lab = timeLabels(bk.list, bk.g), L = host.clientWidth < 520 ? 14 : 24, short = (s) => (s.length > L ? `${s.slice(0, L - 1)}…` : s);
  chart(host, {
    aria: { enabled: false },
    grid: { top: 16, left: 8, right: 16, bottom: 56, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => { const [i, y] = p.data, s = rows[y]; return `<div class="tt-h">${esc(s.full)}</div><div class="tt-r"><span>${esc(bk.list[i].label)}</span></div>` + tipRow(s.key == null ? 'cx' : s.other ? 'ctot' : 'cx', u.full(s.vals[i]), measureLabel(q.m).toLowerCase()) + `<div class="tt-r"><span>${esc(s.other || s.key == null ? 'Click to show this period' : drillHint())}</span></div>`; } },
    xAxis: { type: 'category', data: bk.list.map(x => x.label), splitArea: { show: false }, axisTick: { show: false }, axisLabel: { interval: lab.interval, formatter: lab.formatter, hideOverlap: true } },
    yAxis: { type: 'category', inverse: true, data: rows.map(s => short(s.name)), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: cssVar('--ink') } },
    visualMap: heatScale(max / u.div, (x) => u.ax(x), { bottom: 0, left: 'center' }),
    series: [{ type: 'heatmap', data, cursor: 'pointer', itemStyle: { borderColor: cssVar('--surface'), borderWidth: nB > 80 ? 0 : 1 }, emphasis: { itemStyle: { borderColor: cssVar('--ink'), borderWidth: 1 } } }],
  }, { click: (p) => { const [i, y] = p.data, s = rows[y]; tapGate(`qh:${i}:${y}`, p, () => { if (s.key == null || s.other) zoomTo(bk, i); else drill(s.key); }); } });
  act.setTable('q-data', () => ({
    columns: ['Period', ...rows.map(s => s.name)], text: [],
    rows: bk.list.map((x, i) => [{ text: x.label, onClick: () => zoomTo(bk, i), title: 'Show this period' }, ...rows.map(s => (s.vals[i] == null ? '–' : u.full(s.vals[i])))]).reverse(),
  }));
}

// Every value of the group (or every period), ranked, with CSV. The shown values keep their colour swatches.
function renderTable(r, host) {
  const q = r.q, { bk, m } = r, w = words(), all = valAt(r.all, m, 0) || 0;
  const share = r.additive;
  if (q.g) {
    const keys = r.ranked, d = r.d, u = unitOf(m, Math.max(0, ...keys.slice(0, 1).map(k => r.totVal(k) || 0)));
    const shownSet = new Set(r.shown.slice(0, MAX_COLOURED));
    grid(host, {
      id: 'q-table', label: titleOf(r), pageSize: 25, noun: [fieldLabel(q.g).toLowerCase(), `${fieldLabel(q.g).toLowerCase()} values`], keys,
      sort: ui.tsort, onSort: (col, dir) => { ui.tsort = { col, dir }; renderTable(r, host); host.querySelector(`[data-fk="q-table:sort:${col}"]`)?.focus(); },
      columns: [
        { id: 'rank', kind: 'rank', label: '#' },
        { id: 'name', kind: 'text', primary: true, label: fieldLabel(q.g), get: (k) => fullOf(q.g, k), fmt: (k) => nameOf(q.g, k), sub: d.sub ? (k) => d.sub(k) : null, swatch: (k) => (shownSet.has(k) ? r.slots.get(k) || 0 : undefined), csv: (k) => fullOf(q.g, k) },
        { id: 'val', kind: 'bar', label: measureLabel(m), unit: m === 'ms' ? u.name : null, get: (k) => r.totVal(k) ?? 0, fmt: (k) => (m === 'ms' ? fmtMs(r.totVal(k), u) : u.full(r.totVal(k))), csv: (k) => (m === 'ms' ? Math.round(r.totVal(k) / 1000) : m === 'skiprate' ? (r.totVal(k) ?? 0).toFixed(4) : r.totVal(k)), csvLabel: m === 'ms' ? 'Time listened (seconds)' : measureLabel(m) },
        ...(share ? [{ id: 'share', kind: 'num', label: 'Share', cls: 'in-opt', get: (k) => (r.totVal(k) || 0) / (all || 1), fmt: (k) => pct((r.totVal(k) || 0) / (all || 1)), csv: (k) => ((r.totVal(k) || 0) / (all || 1)).toFixed(4) }] : []),
        ...(m !== 'ms' ? [{ id: 'ms', kind: 'num', label: 'Time', cls: 'in-opt', get: (k) => r.tot.ms[k], fmt: (k) => fmtDuration(r.tot.ms[k]), csv: (k) => Math.round(r.tot.ms[k] / 1000), csvLabel: 'Time (seconds)' }] : []),
        ...(m !== 'plays' ? [{ id: 'plays', kind: 'num', label: 'Plays', cls: 'in-opt', get: (k) => r.tot.pl[k], fmt: (k) => fmtInt(r.tot.pl[k]), csv: (k) => r.tot.pl[k] }] : []),
      ],
      search: (k) => fullOf(q.g, k), filterLabel: `Filter ${fieldLabel(q.g).toLowerCase()} values`, csv: 'query',
      onOpen: (k, o) => (ENTITY.has(q.g) && o?.page ? act.go(q.g, k) : drill(k)), openHint: drillHint().replace('Click to ', '').replace(/^./, c => c.toUpperCase()),
      onFilter: q.g === 'kind' ? null : (k) => act.toggle(q.g, k), onExclude: q.g === 'kind' ? null : (k) => act.exclude(q.g, k),
      selected: S.route.sel?.[0]?.dk === q.g ? S.route.sel[0].key : null,
      empty: `No ${w.artists === 'artists' ? 'plays' : 'streams'} here.`,
    });
  } else {
    const s = seriesOf(r)[0], keys = bk.list.map((_, i) => i).filter(i => s.vals[i]);
    const u = unitOf(m, Math.max(0, ...keys.map(i => s.vals[i] || 0)));
    grid(host, {
      id: 'q-table-t', label: titleOf(r), pageSize: 25, noun: ['period', 'periods'], keys: keys.slice().reverse(),
      sort: ui.tsort, onSort: (col, dir) => { ui.tsort = { col, dir }; renderTable(r, host); },
      columns: [
        { id: 'name', kind: 'text', primary: true, label: 'Period', get: (i) => bk.list[i].a, fmt: (i) => bk.list[i].label, csv: (i) => bk.list[i].label },
        { id: 'val', kind: 'bar', label: measureLabel(m), unit: m === 'ms' ? u.name : null, get: (i) => s.vals[i] ?? 0, fmt: (i) => (m === 'ms' ? fmtMs(s.vals[i], u) : u.full(s.vals[i])), csv: (i) => (m === 'ms' ? Math.round(s.vals[i] / 1000) : s.vals[i]), csvLabel: m === 'ms' ? 'Time listened (seconds)' : measureLabel(m) },
      ],
      csv: 'query', onOpen: (i) => zoomTo(bk, i), openHint: 'Show this period',
    });
  }
}
const fmtMs = (ms, u) => { const x = (ms || 0) / u.div; return x <= 0 ? '0' : x < 0.1 ? '<0.1' : x >= 100 ? fmtInt(x) : x.toFixed(1); };

// for tests
export const _query = { compute: () => compute(Q()), agg };
