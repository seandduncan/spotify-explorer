// Turns a Spotify Extended Streaming History export (the zip, or its JSON files) into compact columns.
// Runs off the main thread. Nothing here leaves the browser. ip_addr is never read.
import { listZip, readZipText } from './zip.js';
import { VERSION } from './data.js';

const NOT_SPOTIFY = "This doesn't look like a Spotify Extended Streaming History file.";
const FILE_RE = /Streaming_History_(Audio|Video)_.*\.json$/i;
export const KIND = { music: 0, podcast: 1, audiobook: 2 };

function dict() {
  const map = new Map(), list = [];
  return { list, id(key, make) { let i = map.get(key); if (i === undefined) { i = list.length; map.set(key, i); list.push(make ? make() : key); } return i; } };
}

function platformOf(raw) {
  const p = (raw || '').trim(), l = p.toLowerCase();
  if (l.startsWith('partner')) {
    const parts = p.slice(8).split(';');
    const brand = (parts[0] || '').trim().split(' ').pop();
    const model = (parts[1] || '').trim();
    const name = [brand, model].filter(Boolean).join(' ');
    return { family: 'Speakers & TVs', device: name || 'Partner device' };
  }
  if (l.startsWith('ios')) { const m = p.match(/\(([^)]+)\)/); return { family: 'iOS', device: m ? m[1] : 'iOS device' }; }
  if (l.startsWith('android')) { const m = p.match(/\(([^,]+),\s*([^)]+)\)/); return { family: 'Android', device: m ? `${m[1]} ${m[2]}` : 'Android device' }; }
  if (l.startsWith('osx') || l.startsWith('os x')) return { family: 'Mac', device: 'Mac' };
  if (l.startsWith('windows')) return { family: 'Windows', device: 'Windows PC' };
  if (l.startsWith('web')) return { family: 'Web player', device: 'Web player' };
  if (l.startsWith('cast')) return { family: 'Speakers & TVs', device: 'Chromecast' };
  if (l.startsWith('tizen')) return { family: 'Speakers & TVs', device: 'Samsung TV' };
  if (l === 'not_applicable' || !l) return { family: 'Unknown', device: 'Unknown' };
  return { family: 'Other', device: p.split(' ')[0] };
}

async function collect(files, progress) {
  const texts = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name) || f.type === 'application/zip') {
      const entries = (await listZip(f)).filter(e => FILE_RE.test(e.name) && !/(^|\/)(__MACOSX\/|\._)/.test(e.name));
      for (const e of entries) { progress(`Unzipping ${e.name.split('/').pop()}`); texts.push(await readZipText(f, e)); }
    } else if (FILE_RE.test(f.name) && !f.name.startsWith('._')) {
      progress(`Reading ${f.name}`); texts.push(await f.text());
    }
  }
  if (!texts.length) throw new Error('No Streaming_History_Audio or Video files were found. Pick the export zip, or the JSON files inside it.');
  return texts;
}

async function ingest(files, progress) {
  const texts = await collect(files, progress);
  const artists = dict(), albums = dict(), songs = dict(), tracks = dict();
  const platforms = dict(), devices = dict(), countries = dict(), reasons = dict();
  const trackSong = [], trackAlbum = [], trackArtist = [], trackKind = [];
  const rows = [];
  const seen = new Set();
  let dupes = 0, skippedRows = 0, zeroRows = 0;
  const platCache = new Map();
  for (let ti = 0; ti < texts.length; ti++) {
    progress(`Parsing file ${ti + 1} of ${texts.length}`);
    let arr;
    try { arr = JSON.parse(texts[ti]); } catch { throw new Error(NOT_SPOTIFY); }
    texts[ti] = null;
    if (!Array.isArray(arr)) throw new Error(NOT_SPOTIFY);
    for (const r of arr) {
      if (!r || typeof r !== 'object' || typeof r.ts !== 'string') { skippedRows++; continue; }
      let kind, artist, album, title, key;
      if (r.master_metadata_track_name) {
        kind = KIND.music; artist = r.master_metadata_album_artist_name || 'Unknown artist';
        album = r.master_metadata_album_album_name || 'Unknown album'; title = r.master_metadata_track_name;
        key = r.spotify_track_uri || `${title}\u0001${artist}\u0001${album}`;
      } else if (r.episode_name) {
        kind = KIND.podcast; artist = r.episode_show_name || 'Unknown show'; album = artist; title = r.episode_name;
        key = r.spotify_episode_uri || `${title}\u0001${artist}`;
      } else if (r.audiobook_title) {
        kind = KIND.audiobook; artist = r.audiobook_title; album = artist; title = r.audiobook_chapter_title || artist;
        key = r.audiobook_chapter_uri || `${title}\u0001${artist}`;
      } else { skippedRows++; continue; }
      const end = Date.parse(r.ts) / 1000;
      if (!Number.isFinite(end)) { skippedRows++; continue; }
      const ms = Math.max(0, Math.min(0xffffffff, Math.round(+r.ms_played || 0)));
      // The same stream listed twice (same end time, item and duration) counts once.
      const dk = `${r.ts}\u0001${key}\u0001${ms}`;
      if (seen.has(dk)) { dupes++; continue; }
      seen.add(dk);
      // A stream that played for 0 ms was queued or loaded but never heard: it is not a stream, a play, a skip or a
      // day of listening, and an artist or song known only from such rows was never listened to.
      if (ms === 0) { zeroRows++; continue; }
      // Each row is credited to the names it carries. One track id can carry different names over the years (an
      // album re-released as a deluxe edition, an artist renamed), so the id alone would credit every play to
      // whichever names happened to be read first.
      const t = tracks.id(`${key}\u0001${kind}\u0001${title}\u0001${artist}\u0001${album}`, () => {
        const ar = artists.id(`${kind}\u0001${artist}`, () => artist);
        trackArtist.push(ar);
        trackAlbum.push(albums.id(`${kind}\u0001${album}\u0001${artist}`, () => album));
        trackSong.push(songs.id(`${kind}\u0001${title.toLowerCase()}\u0001${artist.toLowerCase()}`, () => title));
        trackKind.push(kind);
        return key;
      });
      let pl = platCache.get(r.platform);
      if (!pl) { const p = platformOf(r.platform); pl = [platforms.id(p.family), devices.id(p.device)]; platCache.set(r.platform, pl); }
      const flags = (r.shuffle ? 1 : 0) | (r.skipped ? 2 : 0) | (r.offline ? 4 : 0) | (r.incognito_mode ? 8 : 0);
      rows.push([end, ms, t, pl[0], pl[1], countries.id(r.conn_country || '??'), reasons.id(r.reason_start || 'unknown'), reasons.id(r.reason_end || 'unknown'), flags]);
    }
  }
  if (!rows.length) throw new Error('No plays were found in these files.');
  progress('Sorting plays');
  rows.sort((a, b) => a[0] - b[0]);
  const n = rows.length;
  const cols = {
    end: new Uint32Array(n), ms: new Uint32Array(n), track: new Uint32Array(n),
    platform: new Uint16Array(n), device: new Uint16Array(n), country: new Uint16Array(n),
    rstart: new Uint16Array(n), rend: new Uint16Array(n), flags: new Uint8Array(n),
  };
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    cols.end[i] = r[0]; cols.ms[i] = r[1]; cols.track[i] = r[2]; cols.platform[i] = r[3]; cols.device[i] = r[4];
    cols.country[i] = r[5]; cols.rstart[i] = r[6]; cols.rend[i] = r[7]; cols.flags[i] = r[8];
  }
  // Albums and songs carry their artist so lists can show "Album · Artist".
  const albumArtist = new Uint32Array(albums.list.length), songArtist = new Uint32Array(songs.list.length);
  for (let t = 0; t < trackAlbum.length; t++) { albumArtist[trackAlbum[t]] = trackArtist[t]; songArtist[trackSong[t]] = trackArtist[t]; }
  const dims = {
    artists: artists.list, albums: albums.list, songs: songs.list,
    platforms: platforms.list, devices: devices.list, countries: countries.list, reasons: reasons.list,
    // Spotify track ids (music only), so pasted Wrapped playlist links can be matched to songs.
    trackIds: tracks.list.map(k => (typeof k === 'string' && k.startsWith('spotify:track:') ? k.slice(14) : '')),
  };
  const trackCols = {
    song: Uint32Array.from(trackSong), album: Uint32Array.from(trackAlbum), artist: Uint32Array.from(trackArtist),
    kind: Uint8Array.from(trackKind), albumArtist, songArtist,
  };
  return { version: VERSION, importedAt: Date.now(), n, dupes, skippedRows, zeroRows, dims, cols, trackCols };
}

self.onmessage = async (ev) => {
  try {
    const data = await ingest(ev.data.files, msg => self.postMessage({ type: 'progress', msg }));
    const transfer = [...Object.values(data.cols), ...Object.values(data.trackCols)].map(a => a.buffer);
    self.postMessage({ type: 'done', data }, transfer);
  } catch (err) {
    self.postMessage({ type: 'error', msg: err.message || String(err) });
  }
};
