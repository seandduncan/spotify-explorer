// Insights: what a monitoring dashboard would tell you about your listening. Query-value tiles with the change since
// the period before; days that stood out against your usual (a monitor with a rolling baseline); listening sessions;
// the biggest movers between two periods; songs you had on repeat; and depth against breadth for artists.
// Everything follows the page's filters and time range, and every chart has a table view.
import { S, act, cached, totals, isPlays, valOf, pct, durUnit, cssVar, words, cap, buckets, prevRange, rangeName, copyFilters, fmtChange, slotFor, shortDay, fromTo, plural, perDayChange } from './core.js';
import { el, fmtInt, fmtDuration, tapGate, compact } from './charts.js';
import { mask, groupBy, fmtDay, hourName, civil, MONTHS } from './data.js';
import { grid } from './table.js';
import { chart, tipHtml } from './viz.js';
import { tableView } from './overview.js';

const GAP = 30 * 60; // seconds of silence that end a session
const NS = 'http://www.w3.org/2000/svg';
const DAY_FLOOR = { ms: 3.6e6, plays: 20 }; // a day must be this far above usual to count as a spike

// ---------------------------------------------------------------- computations (pure, cached per render)

// Gap-based sessions: streams taken in the order they started; a stream that starts more than GAP after every stream
// so far has ended begins a new session. (Taking them in the order they ended would let two streams that ended in the
// same second land in different sessions depending on which was read first.) ord lists positions in idx in that
// order, and each session is ord[j0] to ord[j1]; its day and hour are those of its first start.
export function sessionsOf(v, idx, thr) {
  const n = idx.length, sOf = new Float64Array(n);
  for (let j = 0; j < n; j++) { const i = idx[j]; sOf[j] = v.end[i] - Math.ceil(v.ms[i] / 1000); }
  const ord = new Uint32Array(n); for (let j = 0; j < n; j++) ord[j] = j;
  ord.sort((x, y) => sOf[x] - sOf[y] || v.end[idx[x]] - v.end[idx[y]] || x - y);
  const st = new Float64Array(n), en = new Float64Array(n), ms = new Float64Array(n), pl = new Uint32Array(n), rows = new Uint32Array(n);
  const j0 = new Int32Array(n), j1 = new Int32Array(n), day = new Int32Array(n), hour = new Uint8Array(n);
  let c = -1, lastEnd = -Infinity;
  for (let o = 0; o < n; o++) {
    const j = ord[o], i = idx[j], m = v.ms[i]; if (!m) continue;
    const e = v.end[i], s = sOf[j];
    if (s - lastEnd > GAP) { c++; st[c] = s; en[c] = e; j0[c] = o; day[c] = v.day[i]; hour[c] = v.hour[i]; }
    ms[c] += m; rows[c]++; if (m >= thr) pl[c]++; if (e > en[c]) en[c] = e; j1[c] = o;
    if (e > lastEnd) lastEnd = e;
  }
  const k = c + 1;
  return { n: k, ord, st: st.subarray(0, k), en: en.subarray(0, k), ms: ms.subarray(0, k), pl: pl.subarray(0, k), rows: rows.subarray(0, k), j0: j0.subarray(0, k), j1: j1.subarray(0, k), day: day.subarray(0, k), hour: hour.subarray(0, k) };
}
const spanOf = (ss, s) => (ss.en[s] - ss.st[s]) * 1000;
// The middle value of sorted numbers (the mean of the two middle ones when there is an even count).
const median = (xs) => { const n = xs.length; return n ? (n % 2 ? xs[(n - 1) / 2] : (xs[n / 2 - 1] + xs[n / 2]) / 2) : 0; };

// Longest run of consecutive days with any listening.
function streakOf(v, idx, a, b) {
  const on = new Uint8Array(b - a + 1); let active = 0;
  for (let j = 0; j < idx.length; j++) { const d = v.day[idx[j]] - a; if (d >= 0 && d < on.length && !on[d]) { on[d] = 1; active++; } }
  let best = 0, end = null, run = 0;
  for (let d = 0; d < on.length; d++) { run = on[d] ? run + 1 : 0; if (run > best) { best = run; end = a + d; } }
  return { active, len: best, from: end == null ? null : end - best + 1, to: end };
}

// Everything the tiles show, for one set of rows over one period.
function periodStats(v, idx, a, b, ss0) {
  const thr = S.thr, A = v.dims.artist.col;
  let ms = 0, plays = 0, skips = 0;
  const seen = new Uint8Array(v.dims.artist.size); let fresh = 0;
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], m = v.ms[i]; ms += m; if (m >= thr) plays++; skips += v.skip[i];
    const ar = A[i]; if (!seen[ar]) { seen[ar] = 1; const f = v.artistFirst[ar]; if (f >= a && f <= b) fresh++; }
  }
  const ss = ss0 || sessionsOf(v, idx, thr), lens = Array.from({ length: ss.n }, (_, s) => spanOf(ss, s)).sort((x, y) => x - y);
  const st = streakOf(v, idx, a, b);
  return { ms, plays, rows: idx.length, skips, fresh, sessions: ss.n, median: median(lens), streak: st, active: st.active, days: b - a + 1 };
}

// Per-day values over [a, b] for the tile sparklines.
function perDay(v, idx, a, b, ss0) {
  const L = b - a + 1, ms = new Float64Array(L), pl = new Float64Array(L), rows = new Float64Array(L), sk = new Float64Array(L), fresh = new Float64Array(L), sess = new Float64Array(L);
  const A = v.dims.artist.col, seen = new Uint8Array(v.dims.artist.size);
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], d = v.day[i] - a; if (d < 0 || d >= L) continue;
    ms[d] += v.ms[i]; if (v.ms[i] >= S.thr) pl[d]++; rows[d]++; sk[d] += v.skip[i];
    const ar = A[i]; if (!seen[ar]) { seen[ar] = 1; const f = v.artistFirst[ar] - a; if (f >= 0 && f < L) fresh[f]++; }
  }
  const ss = ss0 || sessionsOf(v, idx, S.thr); for (let s = 0; s < ss.n; s++) { const d = ss.day[s] - a; if (d >= 0 && d < L) sess[d]++; }
  return { ms, pl, rows, sk, fresh, sess };
}

// Daily values over all your history under the filters (time aside), a 28-day trailing average as "usual", and the
// days furthest above it. A day needs 14 days with listening in the four weeks before it to have a usual.
export function spikesOf(v, idxAll, metric, thr) {
  const L = v.maxDay - v.minDay + 1, val = new Float64Array(L), msD = new Float64Array(L), plD = new Float64Array(L);
  for (let j = 0; j < idxAll.length; j++) { const i = idxAll[j], d = v.day[i] - v.minDay; msD[d] += v.ms[i]; if (v.ms[i] >= thr) plD[d]++; }
  for (let d = 0; d < L; d++) val[d] = metric === 'plays' ? plD[d] : msD[d];
  const base = new Float64Array(L).fill(NaN);
  let sum = 0, act = 0;
  // Going into day d, sum and act cover days d-28 to d-1.
  for (let d = 0; d < L; d++) {
    if (act >= 14) base[d] = sum / Math.min(d, 28);
    sum += val[d]; if (val[d] > 0) act++;
    if (d >= 28) { sum -= val[d - 28]; if (val[d - 28] > 0) act--; }
  }
  return { L, val, msD, plD, base };
}
export function topSpikes(sp, a, b, metric, n = 10) {
  const floor = metric === 'plays' ? DAY_FLOOR.plays : DAY_FLOOR.ms, out = [];
  for (let d = Math.max(0, a - S.v.minDay); d <= Math.min(sp.L - 1, b - S.v.minDay); d++) {
    const x = sp.val[d], u = sp.base[d];
    if (!(u >= 0) || x - u < floor) continue;
    out.push({ d: d + S.v.minDay, x, u, excess: x - u, times: u > 0 ? x / u : Infinity, flag: x >= 3 * u });
  }
  return out.sort((p, q) => q.excess - p.excess).slice(0, n);
}

// The most plays of one song inside any seven days, and when.
export function repeatsOf(v, idx, thr) {
  const S_ = v.dims.song.col, size = v.dims.song.size, cnt = new Uint32Array(size + 1);
  let m = 0;
  for (let j = 0; j < idx.length; j++) { const i = idx[j]; if (v.ms[i] >= thr) { cnt[S_[i] + 1]++; m++; } }
  const off = new Uint32Array(size + 1); for (let k = 1; k <= size; k++) off[k] = off[k - 1] + cnt[k];
  const fill = off.slice(0, size), days = new Int32Array(m);
  for (let j = 0; j < idx.length; j++) { const i = idx[j]; if (v.ms[i] >= thr) days[fill[S_[i]]++] = v.day[i]; }
  const out = [];
  for (let k = 0; k < size; k++) {
    const lo = off[k], hi = off[k + 1], tot = hi - lo; if (tot < 5) continue;
    const ds = days.subarray(lo, hi); for (let x = 1; x < ds.length; x++) if (ds[x] < ds[x - 1]) { ds.sort(); break; }
    let l = 0, best = 0, from = ds[0];
    for (let r = 0; r < ds.length; r++) { while (ds[r] - ds[l] >= 7) l++; if (r - l + 1 > best) { best = r - l + 1; from = ds[l]; } }
    if (best >= 5) out.push({ k, best, from, tot });
  }
  return out.sort((p, q) => q.best - p.best || q.best / q.tot - p.best / p.tot || p.k - q.k);
}

// The two periods the movers compare: the time range and the one before it, or, for all time, your last twelve
// months against the twelve before.
function comparePeriods() {
  const v = S.v, p = prevRange();
  if (p) { const [a, b] = fromTo(); return { cur: [Math.max(a, v.minDay), Math.min(b, v.maxDay)], prev: p, fallback: false }; }
  if (S.f.from != null || S.f.to != null) return null;
  const end = v.maxDay, a = end - 364, pa = a - 365;
  if (a - 1 < v.minDay) return null;
  return { cur: [a, end], prev: [Math.max(pa, v.minDay), a - 1], fallback: true };
}
const clipDays = (r) => Math.max(1, Math.min(r[1], S.v.maxDay) - Math.max(r[0], S.v.minDay) + 1);

// ---------------------------------------------------------------- page

const section = (id, title, ...kids) => {
  const s = el('section', { class: 'card', 'aria-labelledby': `in-h-${id}` });
  const h = el('div', { class: 'chead' }); h.append(el('h2', { id: `in-h-${id}` }, title));
  s.append(h, ...kids); return s;
};

export const insightsPage = {
  mount(root) {
    const tiles = section('tiles', 'At a glance', el('p', { class: 'hint', id: 'inTilesHint' }), el('dl', { id: 'inTiles', class: 'qv-row' }), tableView('in-tiles', 'At a glance table'));
    const spikes = section('spikes', 'Days that stood out',
      el('p', { class: 'hint', id: 'inSpikeHint' }),
      el('div', { id: 'inSpikes', class: 'chart-host' }), tableView('in-spikes', 'Days that stood out, every day'),
      el('h3', { class: 'in-sub' }, 'Furthest above usual'), el('div', { id: 'inSpikeList' }));
    const sess = section('sessions', 'Listening sessions', el('p', { class: 'hint', id: 'inSessHint' }), el('dl', { id: 'inSessNums', class: 'nums in-nums' }));
    const two = el('div', { class: 'cols2' });
    const c1 = el('div'); c1.append(el('h3', { class: 'in-sub' }, 'How long sessions last'), el('div', { id: 'inSessLen', class: 'chart-host short' }), tableView('in-sesslen', 'How long sessions last table'));
    const c2 = el('div'); c2.append(el('h3', { class: 'in-sub' }, 'When sessions start'), el('div', { id: 'inSessHour', class: 'chart-host short' }), tableView('in-sesshour', 'When sessions start table'));
    two.append(c1, c2);
    sess.append(two, el('h3', { class: 'in-sub' }, 'Longest sessions'), el('div', { id: 'inSessTop' }));
    const movers = section('movers', 'Biggest movers', el('p', { class: 'hint', id: 'inMovHint' }));
    const seg = el('div', { class: 'seg sm', id: 'inMovBy', role: 'group', 'aria-label': 'Compare' });
    movers.querySelector('.chead').append(seg);
    const mv = el('div', { class: 'cols2' });
    const m1 = el('div'); m1.append(el('h3', { class: 'in-sub', id: 'inUpH' }, 'Rising'), el('div', { id: 'inUp' }));
    const m2 = el('div'); m2.append(el('h3', { class: 'in-sub', id: 'inDownH' }, 'Falling'), el('div', { id: 'inDown' }));
    mv.append(m1, m2); movers.append(mv);
    const rep = section('repeat', 'On repeat', el('p', { class: 'hint', id: 'inRepHint' }), el('div', { id: 'inRepeat' }));
    const sc = section('scatter', 'Depth and breadth', el('p', { class: 'hint', id: 'inScHint' }), el('div', { id: 'inScatter', class: 'chart-host tall' }), tableView('in-scatter', 'Depth and breadth table'));
    root.replaceChildren(el('div', { id: 'inEmpty', class: 'hide' }), tiles, spikes, movers, rep, sess, sc);
  },
  update() {
    const none = !S.idx.length, page = document.getElementById('page');
    for (const c of page.children) if (c.id !== 'inEmpty') c.classList.toggle('hide', none);
    document.getElementById('inEmpty').classList.toggle('hide', !none);
    if (none) { document.getElementById('inEmpty').replaceChildren(act.emptyState('plays')); return; }
    renderTiles(); renderSpikes(); renderMovers(); renderRepeat(); renderSessions(); renderScatter();
  },
  resize() { renderSpikes(); renderSessions(); renderScatter(); },
};

// ---------------------------------------------------------------- query values

function sparkBars(vals) {
  const svg = document.createElementNS(NS, 'svg'), n = vals.length;
  svg.setAttribute('class', 'qv-spark'); svg.setAttribute('viewBox', `0 0 ${Math.max(1, n)} 20`); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
  const max = Math.max(1e-9, ...vals.filter(Number.isFinite));
  vals.forEach((x, i) => {
    if (!(x > 0)) return;
    const h = Math.max(0.8, (x / max) * 20), r = document.createElementNS(NS, 'rect');
    r.setAttribute('x', String(i + 0.12)); r.setAttribute('width', String(n > 40 ? 1 : 0.76)); r.setAttribute('y', String(20 - h)); r.setAttribute('height', String(h));
    svg.append(r);
  });
  return svg;
}

function renderTiles() {
  const v = S.v, [fa, fb] = fromTo(), a = Math.max(fa, v.minDay), b = Math.min(fb, v.maxDay), w = words();
  const ssCur = cached('in:sessions', () => sessionsOf(v, S.idx, S.thr));
  const cur = cached('in:tiles', () => periodStats(v, S.idx, a, b, ssCur));
  const p = prevRange();
  const prev = p ? cached('in:tiles-prev', () => { const idx = mask(v, { ...copyFilters(), from: p[0], to: p[1] }); return periodStats(v, idx, p[0], p[1]); }) : null;
  const pd = prev ? clipDays(p) : 0;
  const bk = buckets(a, b), days = cached('in:perday', () => perDay(v, S.idx, a, b, ssCur));
  // A bucket the period only partly covers (the first week of a month, say) is scaled up to its full length, so the
  // bars behind a number don't dip at the ends just because those buckets hold fewer days.
  const fold = (arr, agg = 'sum', den) => bk.list.map((x) => { let t = 0, u = 0; const d0 = Math.max(x.a, a), d1 = Math.min(x.b, b); for (let d = d0; d <= d1; d++) { t += agg === 'active' ? (arr[d - a] > 0 ? 1 : 0) : arr[d - a]; if (den) u += den[d - a]; } return den ? (u ? t / u : 0) : t * ((x.b - x.a + 1) / (d1 - d0 + 1)); });
  const ratio = (x, y) => (prev ? perDayChange(x, cur.days, y, pd) : null);
  const pp = (x, y) => (prev ? x - y : null);
  const skipRate = (s) => (s.rows ? s.skips / s.rows : 0);
  // In the first 30 days of a history every artist is new, so a period that starts there has no fair count to compare with.
  const freshOk = !!p && p[0] - v.minDay >= 30;
  const T = [
    { id: 'time', label: 'Listening time', value: fmtDuration(cur.ms), raw: cur.ms, prev: prev && fmtDuration(prev.ms), ch: ratio(cur.ms, prev?.ms), spark: fold(days.ms) },
    { id: 'plays', label: 'Plays', value: fmtInt(cur.plays), prev: prev && fmtInt(prev.plays), ch: ratio(cur.plays, prev?.plays), spark: fold(days.pl) },
    { id: 'active', label: 'Days with listening', value: fmtInt(cur.active), sub: `of ${fmtInt(cur.days)}`, prev: prev && `${fmtInt(prev.active)} of ${fmtInt(pd)}`, ch: ratio(cur.active, prev?.active), spark: fold(days.rows, 'active') },
    { id: 'sessions', label: 'Sessions', value: fmtInt(cur.sessions), prev: prev && fmtInt(prev.sessions), ch: ratio(cur.sessions, prev?.sessions), spark: fold(days.sess) },
    { id: 'median', label: 'Typical session', value: fmtDuration(cur.median), prev: prev && fmtDuration(prev.median), ch: prev && prev.median ? cur.median / prev.median - 1 : null },
    { id: 'streak', label: 'Longest streak', value: plural(cur.streak.len, 'day', 'days'), prev: prev && plural(prev.streak.len, 'day', 'days'), diff: prev ? cur.streak.len - prev.streak.len : null, unit: 'd',
      sub: cur.streak.len > 1 ? `${shortDay(cur.streak.from)} to ${shortDay(cur.streak.to)}` : null, go: cur.streak.len > 1 ? [cur.streak.from, cur.streak.to] : null },
    { id: 'fresh', label: `New ${w.artists}`, value: fmtInt(cur.fresh), prev: prev && fmtInt(prev.fresh), ch: freshOk ? ratio(cur.fresh, prev?.fresh) : null, spark: fold(days.fresh) },
    { id: 'skip', label: 'Skip rate', value: pct(skipRate(cur)), prev: prev && pct(skipRate(prev)), diff: pp(skipRate(cur), skipRate(prev || cur)), unit: 'pp', spark: fold(days.sk, 'sum', days.rows) },
  ];
  const compareName = p ? rangeName(Math.max(p[0], v.minDay), Math.min(p[1], v.maxDay)) : null;
  document.getElementById('inTilesHint').textContent = p
    ? `${rangeName(a, b)} against ${compareName}. Totals are compared per day, so periods of different lengths compare fairly; the streak and typical session are compared as they are. The bars behind each number show it over the period. New ${w.artists} are ones you first heard in the period.`
    : `${rangeName(a, b)}. Pick a time range to see the change from the period before. The bars behind each number show it over time. New ${w.artists} are ones you first heard in the period.`;
  const host = document.getElementById('inTiles'), out = [];
  for (const t of T) {
    const box = el('div', { class: 'qv', 'data-id': t.id });
    const dd = el('dd', { class: 'qv-v' }); dd.append(el('span', {}, t.value)); if (t.sub && !t.go) dd.append(el('small', {}, ` ${t.sub}`));
    box.append(el('dt', {}, t.label), dd);
    const chg = el('dd', { class: 'qv-d' });
    const x = t.diff !== undefined ? t.diff : t.ch;
    if (!p) { /* nothing to compare with */ } else if (x == null || !isFinite(x)) chg.append(el('span', { class: 'pill flat' }, '–'), el('span', { class: 'qv-was' }, t.prev ? `was ${t.prev}` : ''));
    else {
      const txt = t.diff !== undefined ? (t.unit === 'pp' ? `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)} pp` : `${x > 0 ? '+' : x < 0 ? '−' : '±'}${fmtInt(Math.abs(x))} ${Math.abs(x) === 1 ? 'day' : 'days'}`) : fmtChange(x);
      const dir = Math.abs(t.unit === 'pp' ? x * 100 : x) < (t.diff !== undefined ? 0.05 : 0.001) ? 'flat' : x > 0 ? 'up' : 'down';
      const pill = el('span', { class: `pill ${dir}` });
      pill.append(el('span', { 'aria-hidden': 'true' }, dir === 'up' ? '↑ ' : dir === 'down' ? '↓ ' : ''), document.createTextNode(txt.replace(/^[+−]/, dir === 'flat' ? '' : '')));
      chg.append(pill, el('span', { class: 'sr' }, ` ${dir === 'up' ? 'up' : dir === 'down' ? 'down' : 'no change'} from ${t.prev}`), el('span', { class: 'qv-was', 'aria-hidden': 'true' }, `was ${t.prev}`));
    }
    box.append(chg);
    if (t.go) {
      const b2 = el('button', { type: 'button', class: 'link sm qv-go', 'data-fk': `in:tile:${t.id}` }, t.sub); b2.onclick = () => act.setRange(t.go[0], t.go[1]);
      b2.setAttribute('aria-label', `Show the streak, ${t.sub}`); const dg = el('dd', { class: 'qv-godd' }); dg.append(b2); box.append(dg);
    }
    if (t.spark && t.spark.length > 1) { const ds = el('dd', { class: 'qv-sp', 'aria-hidden': 'true' }); ds.append(sparkBars(t.spark)); box.append(ds); }
    out.push(box);
  }
  host.replaceChildren(...out);
  act.setTable('in-tiles', () => ({ columns: ['Measure', rangeName(a, b), ...(p ? [compareName, 'Change'] : [])], text: [],
    rows: T.map(t => [t.label, `${t.value}${t.sub && t.id !== 'streak' ? ` ${t.sub}` : ''}`, ...(p ? [t.prev || '–', host.querySelector(`[data-id="${t.id}"] .pill`)?.textContent || '–'] : [])]) }));
}

// ---------------------------------------------------------------- spikes (a monitor against your usual)

function dayAxis(a, b) {
  const L = b - a + 1, labels = [], show = [];
  for (let d = a; d <= b; d++) { const c = civil(d); labels.push(fmtDay(d)); show.push(L > 550 ? c.m === 1 && c.d === 1 : L > 60 ? c.d === 1 : true); }
  const fmt = (i) => { const c = civil(a + i); return L > 550 ? String(c.y) : L > 60 ? (c.m === 1 ? String(c.y) : MONTHS[c.m - 1]) : `${MONTHS[c.m - 1]} ${c.d}`; };
  return { labels, interval: L > 60 ? (i) => show[i] : 'auto', fmt };
}

function renderSpikes() {
  const v = S.v, [fa, fb] = fromTo(), a = Math.max(fa, v.minDay), b = Math.min(fb, v.maxDay), metric = isPlays() ? 'plays' : 'ms';
  const sp = cached('in:spikes', () => spikesOf(v, mask(v, { ...copyFilters(), from: null, to: null }), metric, S.thr));
  const top = cached('in:spikes-top', () => topSpikes(sp, a, b, metric, 10));
  const unit = isPlays() ? { div: 1, f: (x) => compact(x), name: 'plays' } : { div: 3.6e6, f: (x) => `${x < 10 ? x.toFixed(1).replace(/\.0$/, '') : fmtInt(x)} h`, name: 'hours' };
  const off = a - v.minDay, L = b - a + 1;
  const vals = Array.from({ length: L }, (_, i) => sp.val[off + i] / unit.div);
  const base = Array.from({ length: L }, (_, i) => (Number.isNaN(sp.base[off + i]) ? null : sp.base[off + i] / unit.div));
  const ax = dayAxis(a, b), w = words();
  // Who led each marked day.
  const leaders = cached('in:spikes-lead', () => {
    const want = new Map(top.map(t => [t.d, new Map()])), A = v.dims.artist.col, hit = new Uint8Array(v.maxDay - v.minDay + 1);
    for (const t of top) hit[t.d - v.minDay] = 1;
    for (let j = 0; j < S.idx.length; j++) { const i = S.idx[j]; if (!hit[v.day[i] - v.minDay]) continue; const m = want.get(v.day[i]); m.set(A[i], (m.get(A[i]) || 0) + (isPlays() ? (v.ms[i] >= S.thr ? 1 : 0) : v.ms[i])); }
    return new Map([...want].map(([d, m]) => { let bk = null, bv = -1, tot = 0; for (const [k, x] of m) { tot += x; if (x > bv) { bv = x; bk = k; } } return [d, { k: bk, share: tot ? bv / tot : 0 }]; }));
  });
  const fmtX = (t) => (t.times === Infinity ? 'from nothing' : `×${t.times >= 10 ? fmtInt(t.times) : t.times.toFixed(1)}`);
  document.getElementById('inSpikeHint').textContent = `Each day against your usual: the average of the four weeks before it (grey line). Marked days are the ten furthest above usual, by at least ${isPlays() ? `${DAY_FLOOR.plays} plays` : 'an hour'}. Days without 14 days of listening in the four weeks before have no usual. Click a marked day to show it.`;
  const host = document.getElementById('inSpikes');
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', top.length ? `Daily listening with your usual level; ${top.length} days marked, the biggest ${fmtDay(top[0].d)}. The table below has the numbers.` : 'Daily listening with your usual level; no day stood out. The table below has the numbers.');
  const series = cssVar('--series'), surf = cssVar('--surface');
  chart(host, {
    aria: { enabled: false },
    grid: { top: 16, left: 8, right: 16, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: cssVar('--ink-2'), type: 'solid', width: 1 } },
      formatter: (ps) => { const i = ps[0].dataIndex, d = a + i, t = top.find(x => x.d === d), x = sp.val[off + i], u = sp.base[off + i];
        return tipHtml([[fmtDay(d)], [isPlays() ? `${fmtInt(x)} plays` : fmtDuration(x), 'that day'], [Number.isNaN(u) ? '–' : isPlays() ? `${u.toFixed(1)} plays` : fmtDuration(u), 'usual'], ...(t ? [[fmtX(t), 'your usual'], ['Click to show this day']] : [])]); } },
    xAxis: { type: 'category', data: ax.labels, boundaryGap: false, axisTick: { show: false }, axisLabel: { interval: ax.interval, formatter: (_, i) => ax.fmt(i), hideOverlap: true } },
    yAxis: { type: 'value', axisLabel: { formatter: (x) => unit.f(x) } },
    series: [
      { name: 'That day', type: 'line', data: vals, symbol: 'none', sampling: L > 400 ? 'lttb' : undefined, lineStyle: { width: 1, color: cssVar('--bar') }, areaStyle: { color: cssVar('--tl-total'), opacity: 0.35 }, z: 2 },
      { name: 'Usual', type: 'line', data: base, symbol: 'none', connectNulls: false, lineStyle: { width: 2, color: cssVar('--ink-3') }, z: 3, silent: true },
      { name: 'Stood out', type: 'scatter', data: top.map(t => [t.d - a, t.x / unit.div]), symbolSize: 10, itemStyle: { color: series, borderColor: surf, borderWidth: 2 }, z: 5, cursor: 'pointer',
        label: { show: true, position: 'top', color: cssVar('--ink'), fontSize: 12, formatter: (p) => (p.dataIndex < 3 ? fmtX(top[p.dataIndex]) : '') }, labelLayout: { hideOverlap: true } },
    ],
  }, { click: (p) => { if (p.seriesIndex === 2) { const d = top[p.dataIndex].d; tapGate(`spike:${d}`, p, () => act.setRange(d, d)); } } });
  act.setTable('in-spikes', () => ({ columns: ['Day', isPlays() ? 'Plays' : 'Time', 'Usual', 'Against usual'],
    rows: Array.from({ length: L }, (_, i) => { const d = a + i, x = sp.val[off + i], u = sp.base[off + i];
      return [{ text: fmtDay(d), onClick: () => act.setRange(d, d), title: 'Show this day' }, isPlays() ? fmtInt(x) : fmtDuration(x), Number.isNaN(u) ? '–' : isPlays() ? u.toFixed(1) : fmtDuration(u), Number.isNaN(u) ? '–' : u > 0 ? `×${(x / u).toFixed(1)}` : x > 0 ? 'from nothing' : '–']; }).reverse() }));
  const lead = leaders, u2 = durUnit(top.length ? Math.max(...top.map(t => (isPlays() ? 0 : t.x))) : 0);
  grid(document.getElementById('inSpikeList'), {
    id: 'in-spikes-top', label: 'Days furthest above usual', noun: ['day', 'days'], keys: top.map((_, i) => i), compact: true, presorted: true, pageSize: 10, nocount: true,
    columns: [
      { id: 'day', kind: 'text', primary: true, label: 'Day', fmt: (i) => fmtDay(top[i].d), sub: (i) => { const l = lead.get(top[i].d); return l?.k != null ? `led by ${v.dims.artist.name(l.k)} (${pct(l.share)})` : ''; } },
      isPlays() ? { id: 'x', kind: 'bar', label: 'Plays', cls: 'in-bar', get: (i) => top[i].x, fmt: (i) => fmtInt(top[i].x) } : { id: 'x', kind: 'bar', label: 'Time', cls: 'in-bar', unit: u2.name, get: (i) => top[i].x, fmt: (i) => u2.fmt(top[i].x) },
      { id: 'u', kind: 'num', label: 'Usual', cls: 'in-opt', unit: isPlays() ? null : u2.name, fmt: (i) => (isPlays() ? top[i].u.toFixed(1) : u2.fmt(top[i].u)) },
      { id: 'over', kind: 'num', label: 'Above usual', unit: isPlays() ? null : u2.name, title: 'How far above your usual for that day. Rows are ranked by this.', fmt: (i) => (isPlays() ? `+${fmtInt(Math.round(top[i].x - top[i].u))}` : `+${u2.fmt(top[i].x - top[i].u)}`) },
      { id: 't', kind: 'num', label: '× usual', cls: 'in-opt', title: 'Times your usual', fmt: (i) => fmtX(top[i]) },
    ],
    actions: (i) => { const l = lead.get(top[i].d); return l?.k != null ? [{ id: 'artist', label: cap(w.artist), aria: `Open ${v.dims.artist.name(l.k)}`, fn: () => act.open('artist', l.k) }] : []; },
    onOpen: (i) => act.setRange(top[i].d, top[i].d), openHint: 'Show this day',
    empty: 'No day here stood out from your usual. Widen the time range, or remove a filter.',
  });
}

// ---------------------------------------------------------------- sessions

const LEN_BINS = [[0, 10, 'Under 10 min'], [10, 30, '10 to 30 min'], [30, 60, '30 min to 1 h'], [60, 120, '1 to 2 h'], [120, 240, '2 to 4 h'], [240, 480, '4 to 8 h'], [480, Infinity, '8 h or more']];
function renderSessions() {
  const v = S.v, w = words();
  const ss = cached('in:sessions', () => sessionsOf(v, S.idx, S.thr));
  const lens = cached('in:sess-lens', () => { const L = new Float64Array(ss.n); for (let s = 0; s < ss.n; s++) L[s] = spanOf(ss, s); return L; });
  const bins = LEN_BINS.map(() => ({ n: 0, ms: 0 })), hours = Array.from({ length: 24 }, () => 0);
  for (let s = 0; s < ss.n; s++) { const m = lens[s] / 60000; const b = LEN_BINS.findIndex(([lo, hi]) => m >= lo && m < hi); bins[b].n++; bins[b].ms += ss.ms[s]; hours[ss.hour[s]]++; }
  const sorted = Float64Array.from(lens).sort();
  const med = median(sorted);
  const order = cached('in:sess-top', () => Array.from({ length: ss.n }, (_, s) => s).sort((x, y) => lens[y] - lens[x] || x - y).slice(0, 50));
  let tot = 0, plays = 0; for (let s = 0; s < ss.n; s++) { tot += ss.ms[s]; plays += ss.pl[s]; }
  document.getElementById('inSessHint').textContent = `A session is a run of streams with no more than 30 minutes between one ending and the next starting. Its length is from the first start to the last end. Hours are in ${S.tz.replace(/_/g, ' ')} time.`;
  const nums = [['Sessions', fmtInt(ss.n)], ['Typical length', fmtDuration(med), 'the median: half are shorter, half longer'], ['Plays per session', ss.n ? (plays / ss.n).toFixed(1) : '0', 'on average'], ['Longest', ss.n ? fmtDuration(lens[order[0]]) : '–', ss.n ? shortDay(ss.day[order[0]]) : '']];
  const dl = document.getElementById('inSessNums'); dl.replaceChildren(...nums.map(([t, d, sub]) => { const div = el('div'); const dd = el('dd', {}, d); if (sub) dd.append(el('small', {}, sub)); div.append(el('dt', {}, t), dd); return div; }));
  const bar = cssVar('--series');
  const lh = document.getElementById('inSessLen');
  lh.setAttribute('role', 'img'); lh.setAttribute('aria-label', `Histogram of session lengths; the most common is ${LEN_BINS[bins.reduce((bi, x, i) => (x.n > bins[bi].n ? i : bi), 0)][2]}. The table below has the numbers.`);
  chart(lh, {
    aria: { enabled: false }, grid: { top: 16, left: 8, right: 8, bottom: 8, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => tipHtml([[LEN_BINS[p.dataIndex][2]], [fmtInt(bins[p.dataIndex].n), bins[p.dataIndex].n === 1 ? 'session' : 'sessions'], [pct(ss.n ? bins[p.dataIndex].n / ss.n : 0), 'of sessions'], [fmtDuration(bins[p.dataIndex].ms), 'listened in them']]) },
    xAxis: { type: 'category', data: LEN_BINS.map(x => x[2].replace(' to ', '–').replace(' or more', '+').replace('Under ', '<')), axisTick: { show: false }, axisLabel: { interval: 0, hideOverlap: true } },
    yAxis: { type: 'value', minInterval: 1, axisLabel: { formatter: (x) => compact(x) } },
    series: [{ type: 'bar', data: bins.map(x => x.n), barCategoryGap: '20%', itemStyle: { color: bar, borderRadius: [4, 4, 0, 0] } }],
  });
  act.setTable('in-sesslen', () => ({ columns: ['Length', 'Sessions', 'Share', 'Listened'], rows: bins.map((x, i) => [LEN_BINS[i][2], fmtInt(x.n), pct(ss.n ? x.n / ss.n : 0), fmtDuration(x.ms)]) }));
  const hh = document.getElementById('inSessHour');
  hh.setAttribute('role', 'img'); hh.setAttribute('aria-label', `Bar chart of sessions by the hour they start; most start at ${hourName(hours.indexOf(Math.max(...hours)))}. The table below has the numbers.`);
  chart(hh, {
    aria: { enabled: false }, grid: { top: 16, left: 8, right: 8, bottom: 8, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => tipHtml([[`Starting ${hourName(p.dataIndex)}`], [fmtInt(hours[p.dataIndex]), hours[p.dataIndex] === 1 ? 'session' : 'sessions'], [pct(ss.n ? hours[p.dataIndex] / ss.n : 0), 'of sessions'], ['Click to filter by this hour']]) },
    xAxis: { type: 'category', data: hours.map((_, h) => hourName(h).replace(' ', '').toLowerCase()), axisTick: { show: false }, axisLabel: { interval: 2 } },
    yAxis: { type: 'value', minInterval: 1, axisLabel: { formatter: (x) => compact(x) } },
    series: [{ type: 'bar', data: hours, barCategoryGap: 2, itemStyle: { color: bar, borderRadius: [2, 2, 0, 0] }, cursor: 'pointer' }],
  }, { click: (p) => tapGate(`sh:${p.dataIndex}`, p, () => act.toggle('hour', p.dataIndex)) });
  act.setTable('in-sesshour', () => ({ columns: ['Starts', 'Sessions', 'Share'], rows: hours.map((n, h) => [{ text: hourName(h), onClick: () => act.toggle('hour', h), title: 'Filter by this hour' }, fmtInt(n), pct(ss.n ? n / ss.n : 0)]) }));
  // The longest sessions: what led each one.
  const fmtT = new Intl.DateTimeFormat('en-US', { timeZone: S.tz, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const lead = (s) => { const m = new Map(), A = v.dims.artist.col; let bk = null, bv = -1; for (let j = ss.j0[s]; j <= ss.j1[s]; j++) { const i = S.idx[ss.ord[j]], k = A[i], x = (m.get(k) || 0) + v.ms[i]; m.set(k, x); if (x > bv) { bv = x; bk = k; } } return bk; };
  const leads = new Map(order.slice(0, 50).map(s => [s, lead(s)]));
  const u = durUnit(order.length ? lens[order[0]] : 0);
  grid(document.getElementById('inSessTop'), {
    id: 'in-sess', label: 'Longest sessions', noun: ['session', 'sessions'], keys: order, compact: true, presorted: true, pageSize: 10, nocount: true,
    columns: [
      { id: 'rank', kind: 'rank', label: '#' },
      { id: 'start', kind: 'text', primary: true, label: 'Started', fmt: (s) => fmtT.format(ss.st[s] * 1000), sub: (s) => (leads.get(s) != null ? `mostly ${v.dims.artist.name(leads.get(s))}` : '') },
      { id: 'len', kind: 'bar', label: 'Length', cls: 'in-bar', unit: u.name, get: (s) => lens[s], fmt: (s) => u.fmt(lens[s]) },
      { id: 'pl', kind: 'num', label: 'Plays', cls: 'in-opt', fmt: (s) => fmtInt(ss.pl[s]) },
    ],
    actions: (s) => (leads.get(s) != null ? [{ id: 'artist', label: cap(w.artist), aria: `Open ${v.dims.artist.name(leads.get(s))}`, fn: () => act.open('artist', leads.get(s)) }] : []),
    onOpen: (s) => { const d0 = ss.day[s]; let d1 = d0; for (let j = ss.j0[s]; j <= ss.j1[s]; j++) d1 = Math.max(d1, S.v.day[S.idx[ss.ord[j]]]); act.setRange(d0, Math.max(d0, d1)); }, openHint: 'Show the day of this session',
    empty: 'No sessions in this selection.',
  });
}

// ---------------------------------------------------------------- movers (change between two periods)

function renderMovers() {
  const v = S.v, w = words(), dk = S.inMov || 'artist', d = v.dims[dk];
  const seg = document.getElementById('inMovBy');
  if (!seg.childElementCount) for (const k of ['artist', 'album', 'song']) { const b = el('button', { type: 'button', 'data-v': k, 'data-fk': `inMov:${k}` }); b.onclick = () => { S.inMov = k; renderMovers(); }; seg.append(b); }
  for (const b of seg.querySelectorAll('button')) { b.textContent = cap(w[`${b.dataset.v}s`]); b.setAttribute('aria-pressed', String(b.dataset.v === dk)); b.classList.toggle('hide', b.dataset.v === 'album' && w.album === w.artist); }
  const cp = comparePeriods();
  const hint = document.getElementById('inMovHint');
  const up = document.getElementById('inUp'), down = document.getElementById('inDown');
  if (!cp) { hint.textContent = 'There is no earlier period in your history to compare this one with. Pick a later time range, or all time.'; up.replaceChildren(); down.replaceChildren(); return; }
  const [ca, cb] = cp.cur, [pa, pb] = cp.prev;
  const res = cached(`in:movers:${dk}`, () => {
    const idxC = cp.fallback ? mask(v, { ...copyFilters(), from: ca, to: cb }) : S.idx;
    const gC = cp.fallback ? groupBy(v, idxC, d.col, d.size, S.thr) : totals(dk);
    const gP = groupBy(v, mask(v, { ...copyFilters(), from: pa, to: pb }), d.col, d.size, S.thr);
    const dc = clipDays(cp.cur), dp = clipDays(cp.prev), rows = [];
    for (let k = 0; k < d.size; k++) {
      if (!gC.any[k] && !gP.any[k]) continue;
      const now = valOf(gC.ms[k], gC.plays[k]), was = valOf(gP.ms[k], gP.plays[k]);
      const diff = now - (was / dp) * dc;
      // a change that rounds to nothing (under half a play) is no change
      if (!diff || (isPlays() && Math.abs(diff) < 0.5)) continue;
      rows.push({ k, now, was, nowMs: gC.ms[k], wasMs: gP.ms[k], diff, ch: was > 0 ? perDayChange(now, dc, was, dp) : 'new' });
    }
    return { up: rows.filter(r => r.diff > 0).sort((x, y) => y.diff - x.diff).slice(0, 25), down: rows.filter(r => r.diff < 0).sort((x, y) => x.diff - y.diff).slice(0, 25) };
  });
  const curName = rangeName(ca, cb), prevName = rangeName(Math.max(pa, v.minDay), pb);
  hint.textContent = `${cp.fallback ? `With all time picked, your last twelve months (${curName})` : curName} against ${prevName}, ranked by how much ${isPlays() ? 'plays' : 'time'} rose or fell per day. Open a row for details; f filters by it.`;
  document.getElementById('inUpH').textContent = `Rising ${w[`${dk}s`]}`; document.getElementById('inDownH').textContent = `Falling ${w[`${dk}s`]}`;
  // one unit for both tables, from the largest value in either
  const um = durUnit(Math.max(0, ...[...res.up, ...res.down].map(r => Math.max(r.nowMs, r.wasMs))));
  const um2 = durUnit(Math.max(0, ...[...res.up, ...res.down].map(r => Math.abs(r.diff))));
  for (const [host, list, dir] of [[up, res.up, 'up'], [down, res.down, 'down']]) {
    const by = new Map(list.map(r => [r.k, r]));
    const fmtV = (x, ms) => (isPlays() ? fmtInt(x) : um.fmt(ms));
    grid(host, {
      id: `in-mov-${dir}`, label: `${dir === 'up' ? 'Rising' : 'Falling'} ${w[`${dk}s`]}`, noun: [w[dk], w[`${dk}s`]], keys: list.map(r => r.k), compact: true, presorted: true, pageSize: 8, nocount: true,
      columns: [
        { id: 'name', kind: 'text', primary: true, label: cap(w[dk]), fmt: (k) => d.name(k), sub: d.sub ? (k) => d.sub(k) : null, swatch: (k) => slotFor(dk, k) },
        { id: 'was', kind: 'num', label: 'Before', cls: 'in-opt', unit: isPlays() ? null : um.name, fmt: (k) => fmtV(by.get(k).was, by.get(k).wasMs), title: prevName },
        { id: 'now', kind: 'num', label: 'Now', unit: isPlays() ? null : um.name, fmt: (k) => fmtV(by.get(k).now, by.get(k).nowMs), title: curName },
        // ranked by this: how much more (or less) than the earlier period's pace, over this period
        { id: 'diff', kind: 'bar', label: dir === 'up' ? 'Gained' : 'Lost', unit: isPlays() ? null : um2.name, title: 'More or less than the earlier period’s pace, over this period. Rows are ranked by this.', get: (k) => Math.abs(by.get(k).diff), fmt: (k) => (isPlays() ? fmtInt(Math.round(Math.abs(by.get(k).diff))) : um2.fmt(Math.abs(by.get(k).diff))) },
        { id: 'ch', kind: 'num', label: 'Change', cls: 'in-opt', get: (k) => by.get(k).ch, fmt: (k) => fmtChange(by.get(k).ch) },
      ],
      onOpen: (k, o) => (o.page ? act.go(dk, k) : act.open(dk, k)), onFilter: (k) => act.toggle(dk, k),
      stepping: () => S.route.sel?.[0]?.dk === dk && !!host.querySelector('tr.sel'),
      selected: S.route.sel?.[0]?.dk === dk ? S.route.sel[0].key : null,
      empty: dir === 'up' ? `No ${w[`${dk}s`]} rose.` : `No ${w[`${dk}s`]} fell.`,
    });
  }
}

// ---------------------------------------------------------------- on repeat

function renderRepeat() {
  const v = S.v, w = words(), d = v.dims.song;
  const list = cached('in:repeat', () => repeatsOf(v, S.idx, S.thr).slice(0, 100));
  const by = new Map(list.map(r => [r.k, r]));
  document.getElementById('inRepHint').textContent = `${cap(w.songs)} with the most plays inside any seven days, and how much of all their plays that week holds. A high share means a short, intense phase. Counts ${S.thr ? `plays of ${S.thr / 1000} seconds or more` : 'every stream'}; at least five in a week.`;
  grid(document.getElementById('inRepeat'), {
    id: 'in-repeat', label: `${cap(w.songs)} on repeat`, noun: [w.song, w.songs], keys: list.map(r => r.k), compact: true, presorted: true, pageSize: 10, nocount: true,
    columns: [
      { id: 'rank', kind: 'rank', label: '#' },
      { id: 'name', kind: 'text', primary: true, label: cap(w.song), fmt: (k) => d.name(k), sub: (k) => d.sub(k), swatch: (k) => slotFor('song', k) },
      { id: 'best', kind: 'bar', label: 'Plays in 7 days', cls: 'in-bar', get: (k) => by.get(k).best, fmt: (k) => fmtInt(by.get(k).best) },
      { id: 'from', kind: 'date', label: 'Week from', cls: 'opt2', fmt: (k) => shortDay(by.get(k).from) },
      { id: 'share', kind: 'num', label: 'Of its plays', cls: 'in-opt', fmt: (k) => pct(by.get(k).best / by.get(k).tot) },
    ],
    actions: (k) => [{ id: 'week', label: 'Show week', aria: `Show the week from ${shortDay(by.get(k).from)}`, fn: () => act.setRange(by.get(k).from, by.get(k).from + 6) }],
    onOpen: (k, o) => (o.page ? act.go('song', k) : act.open('song', k)), onFilter: (k) => act.toggle('song', k),
    stepping: () => S.route.sel?.[0]?.dk === 'song' && !!document.querySelector('#inRepeat tr.sel'),
    selected: S.route.sel?.[0]?.dk === 'song' ? S.route.sel[0].key : null,
    empty: `No ${w.song} had five plays in one week here.`,
  });
}

// ---------------------------------------------------------------- depth and breadth (scatter)

function renderScatter() {
  const v = S.v, w = words(), A = v.dims.artist;
  const pts = cached('in:scatter', () => {
    const g = totals('artist'), songs = new Uint32Array(A.size), seen = new Uint8Array(v.dims.song.size);
    const SC = v.dims.song.col, AC = A.col;
    for (let j = 0; j < S.idx.length; j++) { const i = S.idx[j]; if (v.ms[i] < S.thr || seen[SC[i]]) continue; seen[SC[i]] = 1; songs[AC[i]]++; }
    const keys = []; for (let k = 0; k < A.size; k++) if (g.ms[k] >= 6e5 && songs[k] > 0) keys.push(k);
    keys.sort((x, y) => g.ms[y] - g.ms[x]);
    return keys.slice(0, 300).map(k => ({ k, ms: g.ms[k], plays: g.plays[k], songs: songs[k] }));
  });
  const host = document.getElementById('inScatter');
  document.getElementById('inScHint').textContent = `Each dot is one of your ${fmtInt(pts.length)} most-listened ${w.artists} (10 minutes or more): time across, how many different ${w.songs} you played up. Far right and low: a few ${w.songs} on repeat. High: you went deep into the catalogue. Both scales grow by tens. Click a dot to open that ${w.artist}.`;
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', `Scatter of ${pts.length} ${w.artists} by listening time and number of ${w.songs}. The table below has the numbers.`);
  const surf = cssVar('--surface'), sel = S.route.sel?.[0]?.dk === 'artist' ? S.route.sel[0].key : null;
  const label = new Set(pts.slice(0, 5).map(p => p.k)); if (sel != null) label.add(sel);
  const lo = pts.length ? pts[pts.length - 1].ms : 1, span = Math.log(Math.max(1.0001, pts.length ? pts[0].ms / lo : 1));
  chart(host, {
    aria: { enabled: false },
    grid: { top: 36, left: 8, right: 24, bottom: 28, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => { const x = pts[p.dataIndex]; return tipHtml([[A.name(x.k)], [fmtDuration(x.ms), 'listened'], [fmtInt(x.songs), x.songs === 1 ? w.song : w.songs], [fmtInt(x.plays), 'plays'], ['Click to open']], S.colorOf.get(x.k) || 0); } },
    xAxis: { type: 'log', name: 'Hours listened', nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: cssVar('--ink-2') }, axisLabel: { formatter: (x) => (x < 1 ? String(+x.toFixed(2)) : compact(x)) }, splitLine: { show: true } },
    yAxis: { type: 'log', name: `Different ${w.songs}`, nameTextStyle: { color: cssVar('--ink-2'), align: 'left' }, minorSplitLine: { show: false }, axisLabel: { formatter: (x) => compact(x) } },
    series: [{
      type: 'scatter', data: pts.map(p => (label.has(p.k) || S.colorOf.get(p.k) ? { value: [p.ms / 3.6e6, p.songs], itemStyle: S.colorOf.get(p.k) ? { color: cssVar(`--cat-${S.colorOf.get(p.k)}`), opacity: 1 } : undefined, label: { show: label.has(p.k), position: Math.log(p.ms / lo) > 0.6 * span ? 'left' : 'right', formatter: () => { const n = A.name(p.k); return n.length > 22 ? `${n.slice(0, 21)}…` : n; } }, ...(p.k === sel ? { symbolSize: 15, itemStyle: { color: S.colorOf.get(p.k) ? cssVar(`--cat-${S.colorOf.get(p.k)}`) : cssVar('--ink'), opacity: 1, borderColor: cssVar('--ink'), borderWidth: 2 } } : {}) } : [p.ms / 3.6e6, p.songs])),
      symbolSize: 9, large: false, progressive: 0, labelLayout: { hideOverlap: true },
      itemStyle: { color: cssVar('--other'), opacity: 0.75, borderColor: surf, borderWidth: 1.5 },
      emphasis: { itemStyle: { opacity: 1, borderColor: cssVar('--ink') } }, cursor: 'pointer',
      label: { show: false, color: cssVar('--ink'), fontSize: 12 },
    }],
  }, { click: (p) => { const x = pts[p.dataIndex]; if (x) tapGate(`sc:${x.k}`, p, () => act.open('artist', x.k)); } });
  act.setTable('in-scatter', () => ({ columns: [cap(w.artist), 'Time', cap(w.songs), 'Plays', `Plays per ${w.song}`],
    rows: pts.map(p => [{ text: A.name(p.k), onClick: () => act.open('artist', p.k), title: `Open ${w.artist}` }, fmtDuration(p.ms), fmtInt(p.songs), fmtInt(p.plays), (p.plays / p.songs).toFixed(1)]) }));
}

// Exposed for the test suite's independent checks.
export const _insights = { sessionsOf, spikesOf, topSpikes, repeatsOf, streakOf };
