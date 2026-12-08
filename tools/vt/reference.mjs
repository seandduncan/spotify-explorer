// An independent count of a Spotify export, written from the export's own rules and sharing no code with the app,
// so the test suite can check every breakdown the app shows against it. Slow and plain on purpose.
//
// What counts (the same definitions as README "How it counts"):
// - a row is music (track name), a podcast (episode name) or an audiobook (audiobook title); anything else is ignored;
// - the same row listed twice (same ts, item and ms_played) counts once; rows with 0 ms_played are not streams;
// - time is the sum of ms_played; a play is a stream of at least thr ms; a skip is a stream that ended with fwdbtn;
// - a stream started at ts (its end, UTC) minus ms_played, and its day, hour and weekday are read in the time zone;
// - weeks start on Monday;
// - an artist is its name (per type), an album is album + artist, a song is title + artist ignoring case;
// - sessions: streams in the order they started; a gap of more than 30 minutes after every earlier stream has
//   ended starts a new one.

const pad = (n) => String(n).padStart(2, '0');

export function readRows({ audio, video }) {
  const seen = new Set(), out = [];
  let dupes = 0, zero = 0;
  for (const r of [...audio, ...video]) {
    if (!r || typeof r.ts !== 'string') continue;
    let kind, artist, album, title, item;
    if (r.master_metadata_track_name) {
      kind = 0; artist = r.master_metadata_album_artist_name || 'Unknown artist'; album = r.master_metadata_album_album_name || 'Unknown album'; title = r.master_metadata_track_name;
      item = r.spotify_track_uri || `${title}|${artist}|${album}`;
    } else if (r.episode_name) {
      kind = 1; artist = r.episode_show_name || 'Unknown show'; album = artist; title = r.episode_name; item = r.spotify_episode_uri || `${title}|${artist}`;
    } else if (r.audiobook_title) {
      kind = 2; artist = r.audiobook_title; album = artist; title = r.audiobook_chapter_title || artist; item = r.audiobook_chapter_uri || `${title}|${artist}`;
    } else continue;
    const k = `${r.ts}|${item}|${r.ms_played}`;
    if (seen.has(k)) { dupes++; continue; }
    seen.add(k);
    if (!(r.ms_played > 0)) { zero++; continue; }
    out.push({ r, kind, artist, album, title, ms: r.ms_played, end: Date.parse(r.ts) / 1000 });
  }
  return { rows: out, dupes, zero };
}

// Local calendar fields of each stream's start.
export function localise(rows, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', weekday: 'short' });
  const WD = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  for (const x of rows) {
    x.start = x.end - Math.ceil(x.ms / 1000);
    const p = {}; for (const q of f.formatToParts(new Date(x.start * 1000))) p[q.type] = q.value;
    x.date = `${p.year}-${p.month}-${p.day}`; x.year = +p.year; x.month = +p.month; x.ym = `${p.year}-${p.month}`; x.hour = +p.hour % 24; x.dow = WD[p.weekday];
    const t = Date.UTC(x.year, x.month - 1, +p.day) - x.dow * 864e5, m = new Date(t);
    x.monday = `${m.getUTCFullYear()}-${pad(m.getUTCMonth() + 1)}-${pad(m.getUTCDate())}`;
    x.akey = `${x.kind}|${x.artist}`; x.alkey = `${x.kind}|${x.album}|${x.artist}`; x.skey = `${x.kind}|${x.title.toLowerCase()}|${x.artist.toLowerCase()}`;
  }
  return rows;
}

export function breakdowns(rows, thr) {
  const by = (field) => {
    const o = {};
    for (const x of rows) {
      const k = String(x[field]), e = o[k] || (o[k] = { ms: 0, plays: 0, rows: 0, skips: 0, first: '9999', last: '0000' });
      e.ms += x.ms; e.rows++; if (x.ms >= thr) e.plays++; if (x.r.reason_end === 'fwdbtn') e.skips++;
      if (x.date < e.first) e.first = x.date; if (x.date > e.last) e.last = x.date;
    }
    return o;
  };
  const uniq = (f) => new Set(rows.map(x => x[f])).size;
  const out = { rows: rows.length, ms: 0, plays: 0, skips: 0, artists: uniq('akey'), albums: uniq('alkey'), songs: uniq('skey'), days: uniq('date') };
  for (const x of rows) { out.ms += x.ms; if (x.ms >= thr) out.plays++; if (x.r.reason_end === 'fwdbtn') out.skips++; }
  for (const f of ['akey', 'alkey', 'skey', 'year', 'ym', 'month', 'date', 'monday', 'dow', 'hour']) out[`by_${f}`] = by(f);
  return out;
}

export function sessions(rows) {
  const s = [...rows].sort((a, b) => a.start - b.start || a.end - b.end);
  const out = []; let lastEnd = -Infinity;
  for (const x of s) {
    if (x.start - lastEnd > 1800) out.push({ st: x.start, en: x.end });
    const c = out[out.length - 1]; if (x.end > c.en) c.en = x.end;
    lastEnd = Math.max(lastEnd, x.end);
  }
  return out;
}
