// Local-time fields, dimensions, filtering and aggregation over the column data.
export const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const KIND_NAMES = ['Music', 'Podcasts', 'Audiobooks'];
// The dataset format. Bumped whenever the way an export is counted changes, so a copy saved by an older version is
// read again from the export rather than shown with the old counts.
export const VERSION = 3;

// Days since 1970-01-01 <-> civil date (Howard Hinnant's algorithm).
export function civil(z) {
  z += 719468;
  const era = Math.floor(z / 146097), doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp < 10 ? mp + 3 : mp - 9;
  return { y: yoe + era * 400 + (m <= 2 ? 1 : 0), m, d };
}
export function daysFrom(y, m, d) {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400), yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
}
export const fmtDay = (z) => { const c = civil(z); return `${MONTHS[c.m - 1]} ${c.d}, ${c.y}`; };
export const isoDay = (z) => { const c = civil(z); return `${c.y}-${String(c.m).padStart(2, '0')}-${String(c.d).padStart(2, '0')}`; };
export const parseIso = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? daysFrom(+m[1], +m[2], +m[3]) : null; };

function offsetFn(tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const cache = new Map();
  return (t) => {
    // Cached per 15 minutes of UTC: some zones change their clocks on the half or quarter hour.
    const h = Math.floor(t / 900);
    let o = cache.get(h);
    if (o === undefined) {
      const p = {}; for (const x of f.formatToParts(new Date(h * 900000))) p[x.type] = +x.value;
      o = (daysFrom(p.year, p.month, p.day) * 86400 + p.hour * 3600 + p.minute * 60) - h * 900;
      cache.set(h, o);
    }
    return o;
  };
}

// Builds the per-play derived columns for one time zone.
export function derive(ds, tz) {
  const { cols, trackCols } = ds, n = ds.n;
  const off = offsetFn(tz);
  const day = new Int32Array(n), hour = new Uint8Array(n), dow = new Uint8Array(n), year = new Uint16Array(n), month = new Uint8Array(n);
  const ym = new Uint16Array(n), week = new Int32Array(n);
  const artist = new Uint32Array(n), album = new Uint32Array(n), song = new Uint32Array(n), kind = new Uint8Array(n);
  const shuffle = new Uint8Array(n), skip = new Uint8Array(n);
  const fwd = ds.dims.reasons.indexOf('fwdbtn');
  const civCache = new Map();
  let minDay = Infinity, maxDay = -Infinity;
  for (let i = 0; i < n; i++) {
    const start = cols.end[i] - Math.ceil(cols.ms[i] / 1000);
    const lt = start + off(start);
    const d = Math.floor(lt / 86400);
    day[i] = d; hour[i] = Math.floor((lt - d * 86400) / 3600); dow[i] = (d + 3) % 7 >= 0 ? (d + 3) % 7 : (d + 3) % 7 + 7;
    let c = civCache.get(d); if (!c) { c = civil(d); civCache.set(d, c); }
    year[i] = c.y; month[i] = c.m; week[i] = Math.floor((d - 4) / 7);
    if (d < minDay) minDay = d; if (d > maxDay) maxDay = d;
    const t = cols.track[i];
    artist[i] = trackCols.artist[t]; album[i] = trackCols.album[t]; song[i] = trackCols.song[t]; kind[i] = trackCols.kind[t];
    // Skipped: the stream ended with the next button. The export's own "skipped" field is left out because it only
    // exists from 2022 on (and marks stops and back-button presses too), so it would make skipping look like it began then.
    shuffle[i] = cols.flags[i] & 1; skip[i] = cols.rend[i] === fwd ? 1 : 0;
  }
  const y0 = civil(minDay).y, y1 = civil(maxDay).y;
  // First day each artist was ever played (any length, any filter): used by Discoveries.
  const artistFirst = new Int32Array(ds.dims.artists.length).fill(2147483647);
  // Zero-length streams (autoplay that never started) don't count as hearing an artist.
  for (let i = 0; i < n; i++) if (cols.ms[i] > 0 && day[i] < artistFirst[artist[i]]) artistFirst[artist[i]] = day[i];
  // First and last day each artist, album and song was heard (any filter), for the tables and detail pages.
  const first = {}, last = {};
  for (const [k, col, size] of [['artist', artist, ds.dims.artists.length], ['album', album, ds.dims.albums.length], ['song', song, ds.dims.songs.length]]) {
    const f = new Int32Array(size).fill(2147483647), l = new Int32Array(size).fill(-2147483647);
    for (let i = 0; i < n; i++) if (cols.ms[i] > 0) { const x = col[i], d = day[i]; if (d < f[x]) f[x] = d; if (d > l[x]) l[x] = d; }
    first[k] = f; last[k] = l;
  }
  for (let i = 0; i < n; i++) ym[i] = (year[i] - y0) * 12 + month[i] - 1;
  const D = ds.dims, tc = trackCols;
  const withArtist = (names, arr) => (i) => `${names[i]} · ${D.artists[arr[i]]}`;
  const dims = {
    artist: { label: 'Artist', col: artist, size: D.artists.length, name: i => D.artists[i] },
    album: { label: 'Album', col: album, size: D.albums.length, name: i => D.albums[i], sub: i => D.artists[tc.albumArtist[i]], full: withArtist(D.albums, tc.albumArtist) },
    song: { label: 'Song', col: song, size: D.songs.length, name: i => D.songs[i], sub: i => D.artists[tc.songArtist[i]], full: withArtist(D.songs, tc.songArtist) },
    year: { label: 'Year', col: year, size: y1 + 1, name: i => String(i), ordered: true, from: y0 },
    month: { label: 'Month of year', col: month, size: 13, name: i => MONTHS[i - 1], ordered: true, from: 1 },
    dow: { label: 'Day of week', col: dow, size: 7, name: i => DOW[i], ordered: true, from: 0 },
    hour: { label: 'Hour of day', col: hour, size: 24, name: i => hourName(i), ordered: true, from: 0 },
    ym: { label: 'Month', col: ym, size: (y1 - y0 + 1) * 12, name: i => `${MONTHS[i % 12]} ${y0 + Math.floor(i / 12)}`, ordered: true, from: 0 },
    platform: { label: 'Platform', col: ds.cols.platform, size: D.platforms.length, name: i => D.platforms[i] },
    device: { label: 'Device', col: ds.cols.device, size: D.devices.length, name: i => D.devices[i] },
    country: { label: 'Country', col: ds.cols.country, size: D.countries.length, name: i => countryName(D.countries[i]) },
    rstart: { label: 'How it started', col: ds.cols.rstart, size: D.reasons.length, name: i => startName(D.reasons[i]) },
    rend: { label: 'How it ended', col: ds.cols.rend, size: D.reasons.length, name: i => reasonName(D.reasons[i]) },
    shuffle: { label: 'Shuffle', col: shuffle, size: 2, name: i => (i ? 'Shuffle on' : 'Shuffle off'), ordered: true, from: 0 },
    skipped: { label: 'Skipped', col: skip, size: 2, name: i => (i ? 'Skipped' : 'Not skipped'), ordered: true, from: 0 },
    kind: { label: 'Type', col: kind, size: 3, name: i => KIND_NAMES[i] },
  };
  return { n, ds, tz, day, week, dims, minDay, maxDay, y0, y1, skip, ms: cols.ms, end: cols.end, hour, dow, year, ym, artistFirst, first, last };
}

export const hourName = (h) => (h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`);
const REASONS = {
  trackdone: 'Played to the end', fwdbtn: 'Skipped (next)', backbtn: 'Back button', endplay: 'Stopped', clickrow: 'Picked a track',
  playbtn: 'Play button', appload: 'App opened', remote: 'Another device', logout: 'Logged out', trackerror: 'Track error',
  'unexpected-exit': 'App closed', 'unexpected-exit-while-paused': 'App closed while paused', unknown: 'Unknown',
  'switched-to-video': 'Switched to video', 'switched-to-audio': 'Switched to audio', reconnect: 'Reconnected', persisted: 'Resumed',
};
export const reasonName = (r) => REASONS[r] || r;
const STARTS = { trackdone: 'Previous track ended', fwdbtn: 'Skipped to it (next)', backbtn: 'Back button', endplay: 'After a stop', clickrow: 'Picked a track' };
export const startName = (r) => STARTS[r] || REASONS[r] || r;
const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
export const countryName = (c) => { if (!c || c === 'ZZ' || c === '??') return 'Unknown'; try { return regionNames?.of(c) || c; } catch { return c; } };

// ---- filters ----
// state.sets[dim] holds selected keys (OR within a dim, AND across dims).
export function emptyFilters() {
  return { from: null, to: null, kinds: new Set([0]), sets: {}, not: {} };
}

// The same filters without one dimension's selection: a facet's counts ignore its own selection (DRUIDS Facet).
export function without(f, dim) {
  const sets = { ...f.sets }, not = { ...f.not };
  delete sets[dim]; delete not[dim];
  return { ...f, sets, not, kinds: dim === 'kind' ? new Set([0, 1, 2]) : f.kinds };
}

export function mask(v, f) {
  const n = v.n, out = new Int32Array(n);
  const checks = [];
  for (const [k, set] of Object.entries(f.sets)) {
    if (!set || !set.size) continue;
    const d = v.dims[k], lut = new Uint8Array(d.size);
    for (const x of set) if (x >= 0 && x < d.size) lut[x] = 1;
    checks.push([d.col, lut]);
  }
  for (const [k, set] of Object.entries(f.not || {})) {
    if (!set || !set.size) continue;
    const d = v.dims[k], lut = new Uint8Array(d.size).fill(1);
    for (const x of set) if (x >= 0 && x < d.size) lut[x] = 0;
    checks.push([d.col, lut]);
  }
  const kl = new Uint8Array(3); for (const k of f.kinds) kl[k] = 1;
  checks.push([v.dims.kind.col, kl]);
  const from = f.from ?? -Infinity, to = f.to ?? Infinity, day = v.day;
  let m = 0;
  outer: for (let i = 0; i < n; i++) {
    const d = day[i];
    if (d < from || d > to) continue;
    for (let c = 0; c < checks.length; c++) if (!checks[c][1][checks[c][0][i]]) continue outer;
    out[m++] = i;
  }
  return out.subarray(0, m);
}

// Sum of minutes and count of plays (ms >= threshold) per key of a dimension, or of any key array.
export function groupBy(v, idx, col, size, thr) {
  const ms = new Float64Array(size), plays = new Uint32Array(size), any = new Uint32Array(size);
  const M = v.ms;
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], k = col[i];
    ms[k] += M[i]; any[k]++;
    if (M[i] >= thr) plays[k]++;
  }
  return { ms, plays, any };
}

// Every ranking in the app orders the same way: by the measure, then by time, then by key (first seen first).
export function ranked(g, metric, minKey = 0) {
  const out = [];
  const val = metric === 'plays' ? g.plays : g.ms;
  for (let k = minKey; k < val.length; k++) if (g.any[k]) out.push(k);
  out.sort((a, b) => val[b] - val[a] || g.ms[b] - g.ms[a] || a - b);
  return out;
}

export function summary(v, idx, thr) {
  let ms = 0, plays = 0, skips = 0;
  const a = new Uint8Array(v.dims.artist.size), s = new Uint8Array(v.dims.song.size), al = new Uint8Array(v.dims.album.size);
  let na = 0, ns = 0, nal = 0;
  const days = new Set(), playDays = new Set();
  let first = Infinity, last = -Infinity;
  const A = v.dims.artist.col, S = v.dims.song.col, AL = v.dims.album.col;
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], m = v.ms[i];
    ms += m;
    if (m >= thr) { plays++; playDays.add(v.day[i]); }
    skips += v.skip[i];
    if (!a[A[i]]) { a[A[i]] = 1; na++; }
    if (!s[S[i]]) { s[S[i]] = 1; ns++; }
    if (!al[AL[i]]) { al[AL[i]] = 1; nal++; }
    const dd = v.day[i]; days.add(dd); if (dd < first) first = dd; if (dd > last) last = dd;
  }
  return {
    ms, plays, rows: idx.length, skips, artists: na, songs: ns, albums: nal, days: days.size, playDays: playDays.size,
    first: idx.length ? first : null, last: idx.length ? last : null,
  };
}
