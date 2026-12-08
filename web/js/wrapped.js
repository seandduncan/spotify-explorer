// Wrapped against your own history. The listener pastes the songs of a "Your Top Songs YYYY" playlist (track links,
// in playlist order, which is Wrapped's ranking) or types "Song - Artist" lines. Everything happens in this tab:
// the pasted list is matched to songs in the export and compared with two rankings computed from the raw plays.
//   1. Wrapped as published (the pasted order)
//   2. Wrapped's stated rules applied to the export: Jan 1 to the cut-off (Nov 15 by default), plays of 30 s or more,
//      ranked by play count, private-session plays left out
//   3. The whole calendar year by the page's current measure (time, or plays over the chosen length)
import { daysFrom, civil, MONTHS } from './data.js';
// Kept beside the dataset, never on it, so saving the dataset doesn't store this index too.
const wIdx = new WeakMap();

const TRACK_RE = /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/|spotify:track:)([A-Za-z0-9]+)/;

// Lines -> [{line, id?, text?, splits?}] in order, at most 100 (the playlist's length). out.extra counts lines past 100.
export function parseList(text) {
  const out = []; out.extra = 0;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    if (out.length >= 100) { out.extra++; continue; }
    const m = TRACK_RE.exec(line);
    if (m) out.push({ line, id: m[1] });
    else {
      // "Song - Artist", "Song – Artist", "Song by Artist", or a tab between them; a leading "1." rank is ignored.
      // Titles can contain " - " themselves, so every split point is tried when matching.
      // Spreadsheet rows ("1<tab>Song<tab>Artist") use their first two text columns.
      const cols = line.split('\t').map(x => x.trim()).filter(x => x && !/^#?\d+[.)]?$/.test(x));
      const t = cols.length >= 2 ? `${cols[0]}\t${cols[1]}` : line.replace(/^#?\d+[.)]?\s+/, '');
      const splits = [];
      for (const m2 of t.matchAll(/\s+(?:[-–—]|by)\s+|\t+/gi)) splits.push([t.slice(0, m2.index).trim(), t.slice(m2.index + m2[0].length).trim()]);
      out.push({ line, text: t, splits, title: splits.length ? splits[splits.length - 1][0] : t, artist: splits.length ? splits[splits.length - 1][1] : '' });
    }
  }
  return out;
}

// Indexes for matching, built once per dataset.
function indexes(ds) {
  if (wIdx.has(ds)) return wIdx.get(ds);
  const tc = ds.trackCols, byId = new Map(), byName = new Map(), byTitle = new Map();
  const ids = ds.dims.trackIds || [];
  // One track id can carry several titles over the years (a "- Single Version" read once, say). A link stands for
  // the song its id was streamed as most often.
  const streams = new Uint32Array(tc.song.length), T = ds.cols.track;
  for (let i = 0; i < T.length; i++) streams[T[i]]++;
  const perId = new Map();
  for (let t = 0; t < tc.song.length; t++) {
    if (tc.kind[t] !== 0 || !ids[t]) continue;
    let m = perId.get(ids[t]); if (!m) perId.set(ids[t], m = new Map());
    m.set(tc.song[t], (m.get(tc.song[t]) || 0) + streams[t]);
  }
  for (const [id, m] of perId) { let best = -1, bn = -1; for (const [s, n] of m) if (n > bn || (n === bn && s < best)) { best = s; bn = n; } byId.set(id, best); }
  ds.dims.songs.forEach((name, s) => {
    const a = ds.dims.artists[tc.songArtist[s]] || '';
    byName.set(`${name.toLowerCase()}\u0001${a.toLowerCase()}`, s);
    const k = name.toLowerCase(); if (!byTitle.has(k)) byTitle.set(k, s); else byTitle.set(k, -1); // -1: ambiguous
  });
  const out = { byId, byName, byTitle }; wIdx.set(ds, out); return out;
}

export function matchList(ds, list) {
  const { byId, byName, byTitle } = indexes(ds);
  return list.map((it, i) => {
    let song = -1;
    if (it.id) song = byId.get(it.id) ?? -1;
    else for (const [ti, ar] of it.splits || []) { const x = byName.get(`${ti.toLowerCase()}\u0001${ar.toLowerCase()}`); if (x != null) { song = x; break; } }
    // Last try: a song name that appears only once in the export (the whole line, or the part before each separator)
    if (song < 0 && !it.id) for (const cand of [it.text || '', ...(it.splits || []).map(x => x[0])]) { const t = byTitle.get(cand.toLowerCase()); if (t != null && t >= 0) { song = t; break; } }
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
// A song listed twice (say its single and its album version, which are one song here) counts once, at its first
// place. Each song keeps its place in the pasted list (its line number) as its Wrapped rank.
export function compare(matched, R) {
  const seen = new Set(), found = [];
  let dupes = 0;
  for (const m of matched) { if (m.song < 0) continue; if (seen.has(m.song)) { dupes++; continue; } seen.add(m.song); found.push(m); }
  const n = found.length;
  const inTop = found.filter(m => (R.wRank.get(m.song) || Infinity) <= n).length;
  const yTop = found.filter(m => (R.yRank.get(m.song) || Infinity) <= n).length;
  const ranked = found.filter(m => R.wRank.has(m.song));
  // How far each song sits from its Wrapped place: the median, the mean of the middle two for an even count.
  const gaps = ranked.map((m) => Math.abs(R.wRank.get(m.song) - m.rank)).sort((x, y) => x - y), g = gaps.length;
  const medianGap = g ? (g % 2 ? gaps[(g - 1) / 2] : (gaps[g / 2 - 1] + gaps[g / 2]) / 2) : null;
  const listed = new Set(found.map(m => m.song));
  const missing = n ? R.wOrder.slice(0, Math.max(10, n)).filter(s => !listed.has(s)) : [];
  // Songs Wrapped put much higher than your plays did (or that don't rank in your plays at all)
  const higher = found.map(m => ({ song: m.song, rank: m.rank, yours: R.wRank.get(m.song) || null }))
    .filter(x => x.yours == null || x.yours - x.rank >= 5).sort((a, b) => ((b.yours ?? 1e6) - b.rank) - ((a.yours ?? 1e6) - a.rank));
  // Spearman's rank correlation between the Wrapped order and your plays, over the songs that have plays in the
  // window (a song with none has no place of its own to compare), ranks taken within that set. Your play counts can
  // tie, so ranks are averaged over ties and the correlation is Pearson's on the ranks.
  let rho = null;
  if (ranked.length >= 5) {
    const k = ranked.length, wr = ranked.map((_, i) => i + 1), mine = new Array(k);
    const ord = ranked.map((m, i) => [R.wPl[m.song], i]).sort((p, q) => q[0] - p[0]);
    for (let i = 0; i < k;) { let j = i; while (j + 1 < k && ord[j + 1][0] === ord[i][0]) j++; for (let t = i; t <= j; t++) mine[ord[t][1]] = (i + j) / 2 + 1; i = j + 1; }
    const mean = (k + 1) / 2; let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < k; i++) { const dx = wr[i] - mean, dy = mine[i] - mean; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
    rho = sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
  }
  return { found: n, dupes, unmatched: matched.filter(m => m.song < 0).length, unranked: n - ranked.length, inTop, yTop, medianGap, missing, higher, rho };
}

export const cutoffLabel = (d) => { const c = civil(d); return `${MONTHS[c.m - 1]} ${c.d}`; };
