// Shared state and helpers for every page. app.js owns the shell and fills in `act` (navigation and filtering),
// so pages can call it without importing app.js.
import { mask, groupBy, ranked, civil, daysFrom, fmtDay, MONTHS, emptyFilters } from './data.js';
import { fmtInt, compact, fmtDuration } from './charts.js';
import { ramp } from './viz.js';

export const $ = (id) => document.getElementById(id);
export const FALLBACK_TZ = 'America/New_York';
export const DEFAULT_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || FALLBACK_TZ; } catch { return FALLBACK_TZ; } })();
export const store = {
  get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage off */ } },
};

// What the timeline bars can be split by ("Colour by"). Kept short: fields with a handful of values that matter.
export const COLOR_FIELDS = [
  ['none', 'None'], ['artist', 'Artist'], ['album', 'Album'], ['song', 'Song'], ['platform', 'Platform'], ['device', 'Device'],
  ['country', 'Country'], ['shuffle', 'Shuffle'], ['skipped', 'Skipped'], ['rstart', 'How it started'], ['rend', 'How it ended'],
];
export const S = {
  ds: null, v: null, f: emptyFilters(), idx: null, saved: false, id: '',
  metric: store.get('metric', 'ms') === 'plays' ? 'plays' : 'ms',
  thr: [0, 30000, 60000, 120000].includes(+store.get('thr', 30000)) ? +store.get('thr', 30000) : 30000,
  tz: store.get('tz', DEFAULT_TZ),
  route: { page: 'overview', id: null, sel: null, sort: null },
  // Timeline view settings, shared by every page: what the bars are coloured by when no row is highlighted, and
  // whether a highlighted row is drawn as its part of all listening or on its own scale.
  tlBy: COLOR_FIELDS.some(x => x[0] === store.get('tlBy')) ? store.get('tlBy') : 'none',
  // "Everyone else" on a split timeline: 'auto' (follows the scale, and hides when the coloured values are a small
  // part of listening), 'show' or 'hide'. tlHide: coloured values hidden from the bars by clicking them in the key.
  tlOther: ['show', 'hide'].includes(store.get('tlOther')) ? store.get('tlOther') : 'auto', tlHide: new Set(), ckv: 0,
  tlScale: store.get('tlScale') === 'share' ? 'share' : 'own',
  colorOf: new Map(), tables: {}, w: null, span: [0, 0],
};
try { S.tz = new Intl.DateTimeFormat('en-US', { timeZone: S.tz }).resolvedOptions().timeZone; } catch { S.tz = DEFAULT_TZ; }

// Filled in by app.js.
export const act = {
  render: () => {}, go: () => {}, toggle: () => {}, exclude: () => {}, setRange: () => {}, open: () => {}, say: () => {}, clearFilters: () => {}, emptyState: () => document.createElement('div'),
};

// ---- entities ----
export const ENT = {
  artist: { page: 'artists', one: 'artist', many: 'artists', Title: 'Artists' },
  album: { page: 'albums', one: 'album', many: 'albums', Title: 'Albums' },
  song: { page: 'songs', one: 'song', many: 'songs', Title: 'Songs' },
};
// Podcasts and audiobooks have shows and episodes, not artists and songs.
export function words() {
  const k = S.f.kinds, only = k.size === 1 ? [...k][0] : 0;
  return only === 1 ? { artist: 'show', artists: 'shows', album: 'show', albums: 'shows', song: 'episode', songs: 'episodes' }
    : only === 2 ? { artist: 'author', artists: 'authors', album: 'book', albums: 'books', song: 'chapter', songs: 'chapters' }
    : { artist: 'artist', artists: 'artists', album: 'album', albums: 'albums', song: 'song', songs: 'songs' };
}
export const cap = (s) => s[0].toUpperCase() + s.slice(1);

// ---- colour ----
// The grey band's name for each field.
export const OTHER_NAME = { artist: 'Everyone else', album: 'Other albums', song: 'Other songs', platform: 'Other platforms', device: 'Other devices', country: 'Other countries' };
export const otherName = (f) => OTHER_NAME[f] || 'Everything else';
// Artists, albums and songs are ranked on music only, so podcasts never take a colour.
const MUSIC = new Set(['artist', 'album', 'song']);

// Colour follows the value. Eight colours, for the eight biggest values of the field in what you are looking at
// (ranked by time whatever the metric, so Time/Plays never recolours), unless you picked them yourself:
// - the eight biggest values of all time each own a "home" colour and always show in it when they are coloured;
// - another value in the current top eight takes the colour it had last time if that is free, else a colour picked
//   from its id (so it tends to get the same one in every period), else the first free one;
// - everything else is grey.
// Picked colours ("Choose colours") replace all of that for their field: exactly the picked values are coloured, in
// the colour each was given, whatever their rank, and everything else is grey. Albums and songs take their artist's
// colour, unless the timeline is coloured by album or song, when they carry their own.
const fstate = new Map(); // field -> { home, last, map, gen }
let picks = new Map(), cgen = 0; // field -> [[key, slot], ...]
const state = (f) => { let st = fstate.get(f); if (!st) fstate.set(f, st = { home: null, last: new Map(), map: new Map(), gen: -1 }); return st; };
// The n biggest values of a field by time over idx (all rows when idx is null).
export function topKeys(f, idx = S.idx, n = 8) {
  const v = S.v, d = v.dims[f], col = d.col, kc = v.dims.kind.col, music = MUSIC.has(f), ms = new Float64Array(d.size), N = idx ? idx.length : v.n;
  for (let j = 0; j < N; j++) { const i = idx ? idx[j] : j; if (!music || kc[i] === 0) ms[col[i]] += v.ms[i]; }
  const top = [];
  for (let k = 0; k < ms.length; k++) {
    if (!(ms[k] > 0)) continue;
    if (top.length < n) { top.push(k); top.sort((a, b) => ms[b] - ms[a] || a - b); }
    else if (ms[k] > ms[top[n - 1]]) { top[n - 1] = k; top.sort((a, b) => ms[b] - ms[a] || a - b); }
  }
  return top;
}
function autoColors(f, st) {
  if (!st.home) { st.home = new Map(topKeys(f, null).map((k, i) => [k, i + 1])); for (const [k, s] of st.home) st.last.set(k, s); }
  const top = topKeys(f), out = new Map(), used = new Set();
  for (const k of top) if (st.home.has(k)) { out.set(k, st.home.get(k)); used.add(st.home.get(k)); }
  const take = (k, s) => { if (s && !used.has(s)) { out.set(k, s); used.add(s); return true; } return false; };
  for (const k of top) if (!out.has(k) && !take(k, st.last.get(k)) && !take(k, 1 + ((k * 2654435761) >>> 0) % 8)) for (let s = 1; s <= 8; s++) if (take(k, s)) break;
  for (const [k, s] of out) st.last.set(k, s);
  return out;
}
// The coloured values of a field (key -> slot 1-8) for what you are looking at. Cached until the scope or picks change.
export function fieldColors(f) {
  if (!S.v?.dims[f]) return new Map();
  const st = state(f);
  if (st.gen !== cgen) { const p = picks.get(f); st.map = p ? new Map(p) : autoColors(f, st); st.gen = cgen; }
  return st.map;
}
export const isPicked = (f) => picks.has(f);
export const getPicks = (f) => picks.get(f) || null;
// The field whose picks the URL and the "Choose colours" button are about: the colour-by field, or artists.
export const colorField = () => (S.tlBy === 'none' ? 'artist' : S.tlBy);
// Picks as text: "key-slot.key-slot", "none" when every value was unticked, empty for automatic.
const picksText = (p) => (p.length ? p.map(([k, s]) => `${k}-${s}`).join('.') : 'none');
function savePicks(f) { const p = picks.get(f); store.set(`ck:${S.id}:${f}`, p ? picksText(p) : ''); }
function parsePicks(f, txt) {
  const d = S.v?.dims[f]; if (!d || !txt) return null;
  if (txt === 'none') return [];
  const out = [], slots = new Set(), keys = new Set();
  for (const x of txt.split('.')) {
    const m = /^(\d+)-([1-8])$/.exec(x); if (!m) continue;
    const k = +m[1], s = +m[2];
    if (k >= d.size || slots.has(s) || keys.has(k) || out.length >= 8) continue; // a key the export doesn't have is dropped
    slots.add(s); keys.add(k); out.push([k, s]);
  }
  return out;
}
function changed(f) { cgen++; S.ckv = (S.ckv || 0) + 1; if (f === 'artist') S.colorOf = fieldColors('artist'); }
// Set a field's picks (an array of [key, slot]); null goes back to automatic.
export function setPicks(f, p) { if (p) picks.set(f, p); else picks.delete(f); savePicks(f); changed(f); }
// Tick or untick one value. The first change starts from the colours on show, so nothing else changes colour. Ticking
// a ninth value while all eight automatic colours are taken keeps the automatic eight and swaps out the smallest of
// them (by time in scope, the one the automatic rule would drop first) for the new value; "Untick all" is there for
// starting from none. A newly ticked value keeps the colour it has if that is free, else takes the first free one, so
// a few picks sit next to each other in the palette's validated order (a swapped-in value takes the freed colour).
// Returns { on: true (coloured), false (back to grey) or null (refused: eight picked already), out: the key that lost
// its colour to make room, or null }.
export function togglePick(f, k) {
  let cur = picks.get(f), out = null;
  if (!cur) {
    cur = [...fieldColors(f)].sort((a, b) => a[1] - b[1]);
    if (cur.length >= 8 && !cur.some(x => x[0] === k)) {
      const ranked = colouredKeys(f), drop = ranked.length ? ranked[ranked.length - 1] : cur[cur.length - 1][0];
      cur = cur.filter(x => x[0] !== drop); out = drop;
    }
  }
  const i = cur.findIndex(x => x[0] === k);
  if (i >= 0) { setPicks(f, cur.filter((_, j) => j !== i)); return { on: false, out }; }
  if (cur.length >= 8) return { on: null, out };
  const used = new Set(cur.map(x => x[1])), want = [fieldColors(f).get(k), 1, 2, 3, 4, 5, 6, 7, 8];
  const s = want.find(x => x && !used.has(x));
  setPicks(f, [...cur, [k, s]]);
  return { on: true, out };
}
// For the URL: "field.key-slot.key-slot" (or "field.none") for the colour-by field's picks, or null when they are automatic.
export function ckParam() { const f = colorField(), p = picks.get(f); return p ? `${f}.${picksText(p)}` : null; }
// Only when the export opens (a link): Back and Forward never change your picks.
let linkOpen = false;
export function applyCk(txt) {
  if (!linkOpen) return;
  const i = (txt || '').indexOf('.'); if (i < 0) return;
  const f = txt.slice(0, i);
  if (!COLOR_FIELDS.some(x => x[0] === f && f !== 'none')) return;
  const p = parsePicks(f, txt.slice(i + 1)); if (!p) return;
  if (JSON.stringify(p) !== JSON.stringify(picks.get(f) || null)) { picks.set(f, p); savePicks(f); changed(f); }
  // Colour by follows the link's field, so the URL keeps its colours (artist picks show with None or Artist).
  if (S.tlBy !== f && !(f === 'artist' && S.tlBy === 'none')) { S.tlBy = f; store.set('tlBy', f); S.tlHide = new Set(); }
}

// A new export (or the first load): home colours from all of it, and the picks saved for this export.
export function assignColors() {
  fstate.clear(); picks = new Map();
  for (const [f] of COLOR_FIELDS) { if (f === 'none') continue; const p = parsePicks(f, store.get(`ck:${S.id}:${f}`, '')); if (p) picks.set(f, p); }
  cgen++; S.tlHide = new Set(); linkOpen = true;
  S.colorOf = fieldColors('artist');
}
// The top eight music artists by time in the current scope.
export const topArtists = (idx = S.idx, n = 8) => topKeys('artist', idx, n);
export function scopeColors() { linkOpen = false; cgen++; S.colorOf = fieldColors('artist'); }
// The coloured values of a field that have listening in scope, biggest first.
export function colouredKeys(f) {
  const cm = fieldColors(f); if (!cm.size) return [];
  const v = S.v, col = v.dims[f].col, idx = S.idx, ms = new Map([...cm.keys()].map(k => [k, 0]));
  for (let j = 0; j < idx.length; j++) { const k = col[idx[j]]; const x = ms.get(k); if (x !== undefined) ms.set(k, x + v.ms[idx[j]]); }
  return [...ms].filter(x => x[1] > 0).sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(x => x[0]);
}

// The colour slot (1-8, 0 for grey) of an artist, or of the artist an album or song is by.
export const artistOf = (dk, k) => (dk === 'artist' ? k : dk === 'album' ? S.ds.trackCols.albumArtist[k] : S.ds.trackCols.songArtist[k]);
// The colour slot (1-8, 0 for none) of any value of any dimension. Shared contract between pages:
// - artist: its colour (automatic or picked);
// - album, song: its own colour when the timeline is coloured by that field, else its artist's;
// - any other dimension: its picked colour if that field has picks, else its automatic one (the top eight in scope).
export function colorSlot(dim, key) {
  if (!S.v) return 0;
  if (dim === 'artist') return S.colorOf.get(key) || 0;
  if ((dim === 'album' || dim === 'song') && S.tlBy !== dim) return S.colorOf.get(artistOf(dim, key)) || 0;
  return fieldColors(dim).get(key) || 0;
}
export const slotFor = colorSlot;
// Row swatches for a table of dk: shown when they mean the colour on the timeline (or the artist colours when the
// timeline is plain or by artist), left out otherwise so a platform's colour is never read as an artist's.
export const swatchFor = (dk) => (S.tlBy === 'none' || S.tlBy === 'artist' || S.tlBy === dk ? (k) => colorSlot(dk, k) : undefined);

// ---- filtering ----
export function refresh() { S.idx = mask(S.v, S.f); gcache.clear(); S.span = span(); scopeColors(); }
const gcache = new Map();
export function totals(dk) {
  const key = `${dk}|${S.thr}`;
  let g = gcache.get(key);
  if (!g) { const d = S.v.dims[dk]; g = groupBy(S.v, S.idx, d.col, d.size, S.thr); gcache.set(key, g); }
  return g;
}
export function cached(key, fn) { const k = `c:${key}|${S.thr}|${S.metric}`; if (!gcache.has(k)) gcache.set(k, fn()); return gcache.get(k); }
// The range actually covered: the explicit dates, or the data under the filters.
export function span() {
  const v = S.v, idx = S.idx;
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < idx.length; j++) { const d = v.day[idx[j]]; if (d < lo) lo = d; if (d > hi) hi = d; }
  if (!idx.length) { lo = v.minDay; hi = v.maxDay; }
  const a = Math.max(v.minDay, S.f.from ?? lo), b = Math.min(v.maxDay, S.f.to ?? hi);
  return a <= b ? [a, b] : [v.minDay, v.maxDay];
}
export const fromTo = () => [S.f.from ?? S.v.minDay, S.f.to ?? S.v.maxDay];

// ---- values and formatting ----
export const isPlays = () => S.metric === 'plays';
export const valOf = (ms, plays) => (isPlays() ? plays : ms);
export const valText = (ms, plays) => (isPlays() ? `${fmtInt(plays)} ${plays === 1 ? 'play' : 'plays'}` : fmtDuration(ms));
export const playsLabel = (n = 2) => (S.thr ? `${n === 1 ? 'play' : 'plays'} of ${S.thr / 1000}s or more` : n === 1 ? 'play' : 'plays');
export const tipFor = (title, ms, plays, extra = []) => [[title], [fmtDuration(ms), 'listened'], [fmtInt(plays), playsLabel()], ...extra];
export const shortVal = (x) => {
  if (isPlays()) return compact(x);
  const h1 = Math.round(x / 3.6e5) / 10;
  return h1 >= 10 ? `${compact(x / 3.6e6)}h` : x >= 3.6e6 || Math.round(x / 60000) >= 60 ? `${h1.toFixed(1)}h` : x >= 30000 ? `${Math.round(x / 60000)}m` : x > 0 ? '<1m' : '0';
};
// A share as a percentage. Rounded first, so 9.96% reads "10%", not "10.0%"; never "100%" unless it is all, and never
// "0%" unless it is none.
export const pct = (x) => {
  if (!(x > 0)) return '0%';
  if (x >= 1) return `${fmtInt(x * 100)}%`;
  if (x < 0.001) return '<0.1%';
  const p1 = Math.round(x * 1000) / 10;
  if (p1 < 10) return `${p1.toFixed(1)}%`;
  const p0 = Math.round(x * 100);
  return p0 >= 100 ? '>99%' : `${p0}%`;
};
export const plural = (n, one, many) => `${fmtInt(n)} ${n === 1 ? one : many}`;

// One unit per column, picked from the column's largest value, so numbers line up (DRUIDS: craft).
export function durUnit(maxMs) {
  if (maxMs >= 10 * 3.6e6) return { name: 'h', fmt: (ms) => (ms <= 0 ? '0' : ms < 1.8e5 ? '<0.1' : Math.round(ms / 3.6e5) >= 1000 ? fmtInt(ms / 3.6e6) : (Math.round(ms / 3.6e5) / 10).toFixed(1)) };
  if (maxMs >= 3.6e6) return { name: 'h', fmt: (ms) => (ms <= 0 ? '0' : ms < 1.8e4 ? '<0.01' : Math.round(ms / 3.6e4) >= 100 ? (Math.round(ms / 3.6e5) / 10).toFixed(1) : (Math.round(ms / 3.6e4) / 100).toFixed(2)) };
  return { name: 'min', fmt: (ms) => (ms <= 0 ? '0' : ms < 30000 ? '<1' : fmtInt(ms / 60000)) };
}
// Values for charts in readable units: hours (or minutes for small totals), or plays.
export function unitFor(maxMs) {
  if (isPlays()) return { div: 1, fmt: (x) => compact(x), name: 'plays' };
  return maxMs >= 3.6e6
    ? { div: 3.6e6, fmt: (x) => (x > 0 && x < 0.1 ? '<0.1 h' : `${x < 10 ? x.toFixed(1).replace(/\.0$/, '') : compact(x)} h`), name: 'hours' }
    : { div: 60000, fmt: (x) => (x > 0 && x < 1 ? '<1 min' : `${compact(x)} min`), name: 'minutes' };
}
export const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
export const monthYear = (d) => { const c = civil(d); return `${MONTHS[c.m - 1]} ${c.y}`; };
export const longDay = (d) => new Date(Date.UTC(1970, 0, 1 + d)).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const shortDay = (d) => { if (!(Math.abs(d) < 1e8)) return '–'; const c = civil(d); return `${MONTHS[c.m - 1]} ${c.d}, ${c.y}`; };

// Names a range as precisely as it was picked: a day, a month, a year, a run of days or months.
export function rangeName(a, b) {
  const v = S.v, ca = civil(a), cb = civil(b);
  if (a <= v.minDay && b >= v.maxDay) return 'All time';
  if (a === b) return shortDay(a);
  const yStart = a === daysFrom(ca.y, 1, 1) || a === v.minDay, yEnd = b === daysFrom(cb.y, 12, 31) || b === v.maxDay;
  if (ca.y === cb.y && yStart && yEnd) return String(ca.y);
  if (yStart && yEnd && a === daysFrom(ca.y, 1, 1) && b === daysFrom(cb.y, 12, 31)) return `${ca.y} to ${cb.y}`;
  const mStart = ca.d === 1 || a === v.minDay, mEnd = b === daysFrom(cb.m === 12 ? cb.y + 1 : cb.y, cb.m === 12 ? 1 : cb.m + 1, 1) - 1 || b === v.maxDay;
  if (mStart && mEnd) return ca.y === cb.y && ca.m === cb.m ? monthYear(a) : `${monthYear(a)} to ${monthYear(b)}`;
  return ca.y === cb.y ? `${MONTHS[ca.m - 1]} ${ca.d} to ${MONTHS[cb.m - 1]} ${cb.d}, ${cb.y}` : `${fmtDay(a)} to ${fmtDay(b)}`;
}

// ---- time buckets shared by charts ----
// Days up to 60 days, weeks (from Monday) up to about 18 months, months beyond.
export function buckets(a, b, force) {
  const v = S.v, days = b - a + 1;
  const g = force || (days <= 60 ? 'day' : days <= 550 ? 'week' : 'month');
  const out = [];
  let keyOf;
  if (g === 'day') { keyOf = (i) => v.day[i] - a; for (let d = a; d <= b; d++) out.push({ a: d, b: d, label: fmtDay(d) }); }
  else if (g === 'week') { const w0 = Math.floor((a - 4) / 7); keyOf = (i) => v.week[i] - w0; for (let w = w0; w <= Math.floor((b - 4) / 7); w++) out.push({ a: w * 7 + 4, b: w * 7 + 10, label: `Week of ${fmtDay(w * 7 + 4)}` }); }
  else if (g === 'year') { const y0 = civil(a).y; keyOf = (i) => v.year[i] - y0; for (let y = y0; y <= civil(b).y; y++) out.push({ a: daysFrom(y, 1, 1), b: daysFrom(y, 12, 31), label: String(y) }); }
  else { const ca = civil(a), m0 = (ca.y - v.y0) * 12 + ca.m - 1, cb = civil(b), m1 = (cb.y - v.y0) * 12 + cb.m - 1; keyOf = (i) => v.ym[i] - m0; for (let m = m0; m <= m1; m++) { const y = v.y0 + Math.floor(m / 12), mo = (m % 12) + 1; out.push({ a: daysFrom(y, mo, 1), b: daysFrom(mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1, 1) - 1, label: `${MONTHS[mo - 1]} ${y}` }); } }
  return { g, list: out, keyOf };
}
// Sums per bucket for the rows in idx (optionally only those passing keep(i)).
export function series(idx, bk, keep) {
  const v = S.v, n = bk.list.length, ms = new Float64Array(n), pl = new Uint32Array(n), plays = isPlays();
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j]; if (keep && !keep(i)) continue;
    const k = bk.keyOf(i); if (k < 0 || k >= n) continue;
    ms[k] += v.ms[i]; if (v.ms[i] >= S.thr) pl[k]++;
  }
  return { ms, pl, val: plays ? pl : ms };
}
// Category-axis labels: years on January when the axis is monthly, months on the 1st when it is daily or weekly
// (January shows its year). Daily or weekly axes longer than about 13 months label only January, April, July and
// October, and past three years only January, so every year is named and labels don't crowd into unnamed months.
export function timeLabels(list, g) {
  const days = list.length ? list[list.length - 1].b - list[0].a : 0;
  const every = g === 'day' || g === 'week' ? (days > 3 * 366 ? 12 : days > 400 ? 3 : 1) : 1;
  const show = list.map((x) => {
    const c = civil(x.a), first = g === 'week' ? c.d <= 7 : c.d === 1;
    return g === 'month' ? c.m === 1 : g === 'year' ? true : first && (c.m - 1) % every === 0;
  });
  if (show.filter(Boolean).length < 2) return { interval: 'auto', formatter: (s) => s.replace('Week of ', '') };
  return {
    interval: (i) => show[i],
    formatter: (_, i) => { const c = civil(list[i].a); return g === 'year' ? String(c.y) : g === 'month' || c.m === 1 ? String(c.y) : MONTHS[c.m - 1]; },
  };
}
// A small two-ended scale for ECharts heatmaps.
export function heatScale(max, fmt, extra = {}) {
  return {
    type: 'continuous', min: 0, max: Math.max(1e-9, max), show: true, orient: 'horizontal', calculable: false, itemWidth: 10, itemHeight: 120,
    text: [fmt(max), 'Less'], textGap: 8, textStyle: { color: cssVar('--ink-2'), fontSize: 12 },
    inRange: { color: ramp().slice(1) }, outOfRange: { color: [cssVar('--cell-empty')] }, ...extra,
  };
}
export const fmtClock = (ms) => { const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`; };

// Any plays between two days, under the current filters other than time?
// Running counts of plays per day, so "any plays from a to b" is two lookups. Kept for the current filters (other
// than time), and for everything; both are redone when the data or time zone changes.
const cums = new Map(); let cumV = null;
function cumFor(filtered) {
  const f = S.f, v = S.v;
  if (cumV !== v) { cums.clear(); cumV = v; }
  const key = filtered ? JSON.stringify([[...f.kinds].sort(), Object.entries(f.sets).map(([k, x]) => [k, [...x].sort()]), Object.entries(f.not).map(([k, x]) => [k, [...x].sort()])]) : '*';
  let c = cums.get(key);
  if (!c) {
    if (cums.size > 8) cums.clear();
    const idx = filtered ? mask(v, { ...copyFilters(), from: null, to: null }) : null, n = filtered ? idx.length : v.n;
    c = new Int32Array(v.maxDay - v.minDay + 2);
    for (let j = 0; j < n; j++) c[v.day[filtered ? idx[j] : j] - v.minDay + 1]++;
    for (let d = 1; d < c.length; d++) c[d] += c[d - 1];
    cums.set(key, c);
  }
  return c;
}
export function hasPlays(a, b, { filtered = true } = {}) {
  const v = S.v; if (!v) return true;
  const c = cumFor(filtered);
  const lo = Math.max(a, v.minDay) - v.minDay, hi = Math.min(b, v.maxDay) - v.minDay;
  return hi >= lo && c[hi + 1] - c[lo] > 0;
}
// Step by the length of the current range: a year to the next year, a run of months by as many months, otherwise by
// days. With skip, periods with no plays at all are passed over, so ‹ and › never land on an empty year.
export function stepPlan(dir, { skip = true } = {}) {
  const v = S.v;
  if (S.f.from == null && S.f.to == null) return null;
  let [a, b] = fromTo();
  for (let n = 0; n < 500; n++) {
    const p = stepOnce(a, b, dir);
    if (!p || p[1] < v.minDay || p[0] > v.maxDay) return null;
    if (!skip || hasPlays(p[0], p[1])) return p;
    [a, b] = p;
  }
  return null;
}
function stepOnce(a, b, dir) {
  const v = S.v, ca = civil(a), cb = civil(b), L = b - a + 1;
  const mEnd = (y, m) => daysFrom(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1;
  const yStart = (ca.m === 1 && ca.d === 1) || a === v.minDay, yEnd = (cb.m === 12 && cb.d === 31) || b === v.maxDay;
  // A month cut short by the start or end of your history is still a month (so ‹ then › comes back to it).
  const clippedMonth = ca.y === cb.y && ca.m === cb.m && (a === v.minDay || b === v.maxDay) && (ca.d === 1 || a === v.minDay) && (b === mEnd(cb.y, cb.m) || b === v.maxDay);
  if (yStart && yEnd && ca.y === cb.y && !(clippedMonth && !(ca.m === 1 && cb.m === 12))) { const y = ca.y + dir; return [daysFrom(y, 1, 1), daysFrom(y, 12, 31)]; }
  if ((ca.d === 1 || a === v.minDay) && (b === mEnd(cb.y, cb.m) || b === v.maxDay) && (L > 26 || clippedMonth)) {
    const months = (cb.y - ca.y) * 12 + cb.m - ca.m + 1;
    const m0 = ca.y * 12 + ca.m - 1 + dir * months, m1 = m0 + months - 1;
    return [daysFrom(Math.floor(m0 / 12), (m0 % 12) + 1, 1), mEnd(Math.floor(m1 / 12), (m1 % 12) + 1)];
  }
  return [a + dir * L, b + dir * L];
}
// The period before the current one, for change columns: the same period ‹ would go to, cut to your history. A
// period your history only partly covers is still compared (changes are per day), as long as it covers 30 days of
// it, or all of it when it is shorter; none when it has no plays at all.
export function prevRange() {
  const p = stepPlan(-1, { skip: false }), v = S.v;
  if (!p || p[1] < v.minDay) return null;
  const a = Math.max(p[0], v.minDay);
  if (a > p[0] && p[1] - a + 1 < Math.min(30, p[1] - p[0] + 1)) return null;
  return hasPlays(a, p[1]) ? [a, p[1]] : null;
}
// Filters with fresh sets, safe to change.
export const copyFilters = (f = S.f) => ({ ...f, kinds: new Set(f.kinds), sets: Object.fromEntries(Object.entries(f.sets).map(([k, x]) => [k, new Set(x)])), not: Object.fromEntries(Object.entries(f.not).map(([k, x]) => [k, new Set(x)])) });
// A change as text: "+12%", "−40%", "×12" for very large rises, "±0%" when it is too small to show.
// A rise is rounded plainly (+99.6% reads +100%); a fall keeps pct's rule, so −100% only when it stopped altogether.
export const fmtChange = (x) => (x === 'new' ? 'new' : x == null || !isFinite(x) ? '–' : Math.abs(x) < 0.001 ? '±0%' : x >= 9 ? `×${fmtInt(Math.round(x + 1))}` : x > 0 ? `+${x < 0.0995 ? (Math.round(x * 1000) / 10).toFixed(1) : fmtInt(x * 100)}%` : `−${pct(-x)}`);
// Change per day between two periods, so a part-year compares fairly with a whole one.
export function perDayChange(val, days, pval, pdays) { return pval > 0 && days > 0 && pdays > 0 ? (val / days) / (pval / pdays) - 1 : null; }
// Days of a year that your history covers.
export function yearDays(y) { const v = S.v; return Math.max(0, Math.min(v.maxDay, daysFrom(y, 12, 31)) - Math.max(v.minDay, daysFrom(y, 1, 1)) + 1); }
// Counts in facets and summaries: "2,005 h", "4.2 h", "35 min", or plays.
export const fmtAmount = (x) => {
  if (isPlays()) return fmtInt(x);
  const h1 = Math.round(x / 3.6e5) / 10, m = Math.round(x / 60000);
  return h1 >= 10 ? `${fmtInt(x / 3.6e6)} h` : m >= 60 ? `${h1.toFixed(1)} h` : x >= 30000 ? `${m} min` : x > 0 ? '<1 min' : '0';
};
