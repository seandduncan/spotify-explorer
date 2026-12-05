// Wrapped against your own history. The listener pastes the songs of a "Your Top Songs YYYY" playlist (track links,
// in playlist order, which is Wrapped's ranking) or types "Song - Artist" lines. Everything happens in this tab:
// the pasted list is matched to songs in the export and compared with two rankings computed from the raw plays.
//   1. Wrapped as published (the pasted order)
//   2. Wrapped's stated rules applied to the export: Jan 1 to the cut-off (Nov 15 by default), plays of 30 s or more,
//      ranked by play count, private-session plays left out
//   3. The whole calendar year by the page's current measure (time, or plays over the chosen length)
import { daysFrom, civil, MONTHS } from './data.js';

const TRACK_RE = /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/|spotify:track:)([A-Za-z0-9]+)/;

// Lines -> [{line, id?, title?, artist?}] in order, at most 100 (the playlist's length).
export function parseList(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    const m = TRACK_RE.exec(line);
    if (m) out.push({ line, id: m[1] });
    else {
      // "Song - Artist", "Song – Artist", "Song by Artist", or a tab between them; a leading "1." rank is ignored.
      // Titles can contain " - " themselves, so every split point is tried when matching.
      const t = line.replace(/^\d+[.)]\s+/, '');
      const splits = [];
      for (const m2 of t.matchAll(/\s+(?:[-–—]|by)\s+|\t+/gi)) splits.push([t.slice(0, m2.index).trim(), t.slice(m2.index + m2[0].length).trim()]);
      out.push({ line, text: t, splits, title: splits.length ? splits[splits.length - 1][0] : t, artist: splits.length ? splits[splits.length - 1][1] : '' });
    }
    if (out.length >= 100) break;
  }
  return out;
}

// Indexes for matching, built once per dataset.
function indexes(ds) {
  if (ds._wIdx) return ds._wIdx;
  const tc = ds.trackCols, byId = new Map(), byName = new Map(), byTitle = new Map();
  const ids = ds.dims.trackIds || [];
  for (let t = 0; t < tc.song.length; t++) {
    if (tc.kind[t] !== 0) continue;
    if (ids[t]) byId.set(ids[t], tc.song[t]);
  }
  ds.dims.songs.forEach((name, s) => {
    const a = ds.dims.artists[tc.songArtist[s]] || '';
    byName.set(`${name.toLowerCase()}\u0001${a.toLowerCase()}`, s);
    const k = name.toLowerCase(); if (!byTitle.has(k)) byTitle.set(k, s); else byTitle.set(k, -1); // -1: ambiguous
  });
  return (ds._wIdx = { byId, byName, byTitle });
}

export function matchList(ds, list) {
  const { byId, byName, byTitle } = indexes(ds);
  return list.map((it, i) => {
    let song = -1;
    if (it.id) song = byId.get(it.id) ?? -1;
    else for (const [ti, ar] of it.splits || []) { const x = byName.get(`${ti.toLowerCase()}\u0001${ar.toLowerCase()}`); if (x != null) { song = x; break; } }
    if (song < 0 && !it.id) { const t = byTitle.get((it.text || '').toLowerCase()); if (t != null && t >= 0) song = t; }
    return { ...it, rank: i + 1, song };
  });
}

// Song rankings for one year from the raw plays (music only, ignoring the page's filters).
export function rankings(v, year, cutoffDay, thr, metric) {
  const ds = v.ds, song = v.dims.song.col, kind = v.dims.kind.col, flags = ds.cols.flags;
  const a = daysFrom(year, 1, 1), z = daysFrom(year, 12, 31);
  const size = v.dims.song.size;
  const wPl = new Uint32Array(size), wMs = new Float64Array(size), yVal = new Float64Array(size), yMs = new Float64Array(size), yPl = new Uint32Array(size);
  let wTotal = 0;
  for (let i = 0; i < v.n; i++) {
    const d = v.day[i]; if (d < a || d > z || kind[i] !== 0) continue;
    const s = song[i], ms = v.ms[i];
    yMs[s] += ms; if (ms >= thr) yPl[s]++;
    yVal[s] += metric === 'plays' ? (ms >= thr ? 1 : 0) : ms;
    if (d <= cutoffDay && ms >= 30000 && !(flags[i] & 8)) { wPl[s]++; wMs[s] += ms; wTotal++; }
  }
  const order = (val, tie) => { const keys = []; for (let s = 0; s < size; s++) if (val[s] > 0) keys.push(s); keys.sort((x, y) => val[y] - val[x] || tie[y] - tie[x]); return keys; };
  const wOrder = order(wPl, wMs), yOrder = order(yVal, yMs);
  const wRank = new Map(wOrder.map((s, i) => [s, i + 1])), yRank = new Map(yOrder.map((s, i) => [s, i + 1]));
  return { wPl, wMs, yMs, yPl, wOrder, yOrder, wRank, yRank, wTotal };
}

// Plain-language summary numbers for matched songs.
export function compare(matched, R) {
  const found = matched.filter(m => m.song >= 0);
  const inTop = found.filter(m => (R.wRank.get(m.song) || Infinity) <= matched.length).length;
  const gaps = found.map(m => Math.abs((R.wRank.get(m.song) || 999) - m.rank));
  const medianGap = gaps.length ? gaps.slice().sort((x, y) => x - y)[Math.floor(gaps.length / 2)] : null;
  const listed = new Set(found.map(m => m.song));
  const missing = R.wOrder.slice(0, Math.max(10, matched.length)).filter(s => !listed.has(s));
  // Spearman's rank correlation over the matched songs, ranks taken within that set.
  let rho = null;
  if (found.length >= 5) {
    const raw = found.map(m => R.wRank.get(m.song) || 1e6);
    const order = raw.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]);
    const rr = new Array(found.length); order.forEach(([, i], k) => { rr[i] = k + 1; });
    const n = found.length; let d2 = 0; found.forEach((_, i) => { d2 += (i + 1 - rr[i]) ** 2; });
    rho = 1 - (6 * d2) / (n * (n * n - 1));
  }
  return { found: found.length, unmatched: matched.length - found.length, inTop, medianGap, missing, rho };
}

export const cutoffLabel = (d) => { const c = civil(d); return `${MONTHS[c.m - 1]} ${c.d}`; };
