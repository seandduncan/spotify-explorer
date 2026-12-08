// Writes a synthetic Spotify Extended Streaming History export for tests. Nothing in it is real listening data.
// Deterministic (seeded). Includes the awkward cases: HTML in names, CJK, RTL, emoji, very long names, duplicates,
// podcasts, an audiobook, music videos, DST changeovers, sparse years and a gap.
//   node tools/make_fixture.mjs [out.zip] [--rows N]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { zipSync, strToU8 } from 'fflate';

const args = process.argv.slice(2);
const out = args.find(a => !a.startsWith('--') && !/^\d+$/.test(a)) || 'out/vt/fixture.zip';
const ri = args.indexOf('--rows');
const ROWS = ri >= 0 ? +args[ri + 1] : 60000;

let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const zipf = (n) => Math.min(n - 1, Math.floor(n * rnd() ** 2.2));

const SPECIAL = ['<img src=x onerror="window.__xss=1">', 'Sigur Rós', '坂本龍一', 'فيروز', '🎧 Headphone Club', 'The Band Whose Name Is So Extraordinarily Long That It Will Never Fit In Any Reasonable Column Of Any Table Anywhere At All', 'AC/DC & "Friends"', "Guns N' Roses"];
const SYL = ['ka', 'lo', 'mi', 're', 'su', 'ta', 'vin', 'dor', 'el', 'ra', 'no', 'bel', 'zu', 'qui', 'fen', 'ash'];
const word = () => { const n = 2 + Math.floor(rnd() * 2); let w = ''; for (let i = 0; i < n; i++) w += pick(SYL); return w[0].toUpperCase() + w.slice(1); };
const artists = [...SPECIAL];
while (artists.length < 400) artists.push(rnd() < 0.5 ? word() : `${word()} ${word()}`);
const catalog = artists.map((a, ai) => {
  const albums = Array.from({ length: 1 + Math.floor(rnd() * 4) }, (_, i) => ({ name: ai === 0 && i === 0 ? '<script>window.__xss=2</script>' : `${word()} ${word()}`, tracks: [] }));
  for (const al of albums) for (let t = 0; t < 4 + Math.floor(rnd() * 10); t++) al.tracks.push({ name: `${word()}${rnd() < 0.2 ? ' ' + word() : ''}`, uri: `spotify:track:fx${ai}x${al.name.length}x${t}x${Math.floor(rnd() * 1e9).toString(36)}`, len: 120000 + Math.floor(rnd() * 240000) });
  return { name: a, albums };
});
// Order artists so that some special names are popular.
const pop = [5, 0, 2, 1, 3, 4, 6, 7, ...Array.from({ length: 392 }, (_, i) => i + 8)];
const PLATFORMS = ['ios', 'iOS 17.0 (iPhone99,9)', 'Android OS 12 API 31 (acme, AC-1000X)', 'osx', 'web_player linux undefined;chrome 87.0.4280.88;desktop', 'Partner acme_hifi Acme;HiFi-One;abc;;tpapi', 'not_applicable'];
const RS = ['trackdone', 'clickrow', 'fwdbtn', 'backbtn', 'playbtn', 'appload'];
const RE = ['trackdone', 'trackdone', 'trackdone', 'endplay', 'fwdbtn', 'backbtn', 'logout', 'unexpected-exit-while-paused'];

const blank = () => ({ ts: '', platform: '', ms_played: 0, conn_country: 'US', ip_addr: '192.0.2.1', master_metadata_track_name: null, master_metadata_album_artist_name: null, master_metadata_album_album_name: null, spotify_track_uri: null, episode_name: null, episode_show_name: null, spotify_episode_uri: null, audiobook_title: null, audiobook_uri: null, audiobook_chapter_uri: null, audiobook_chapter_title: null, reason_start: 'clickrow', reason_end: 'trackdone', shuffle: false, skipped: false, offline: false, offline_timestamp: null, incognito_mode: false });

// Time: a sparse 2021, a gap, then dense 2023-01-01 .. 2025-12-31 with daily and weekly rhythm.
const T0 = Date.UTC(2023, 0, 1) / 1000, T1 = Date.UTC(2026, 0, 1) / 1000;
const rows = [];
const nowTs = (t) => new Date(t * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
function addPlay(endT) {
  const ai = pop[zipf(pop.length)], ar = catalog[ai], al = pick(ar.albums), tr = pick(al.tracks);
  const r = blank();
  const end = rnd() < 0.15 ? pick(['fwdbtn', 'backbtn']) : pick(RE);
  r.ms_played = end === 'fwdbtn' ? Math.floor(rnd() * 40000) : end === 'trackdone' ? tr.len : Math.floor(rnd() * tr.len);
  r.ts = nowTs(endT); r.platform = pick(PLATFORMS); r.conn_country = rnd() < 0.97 ? 'US' : pick(['FR', 'GB', 'JP']);
  r.master_metadata_track_name = tr.name; r.master_metadata_album_artist_name = ar.name; r.master_metadata_album_album_name = al.name; r.spotify_track_uri = tr.uri;
  r.reason_start = pick(RS); r.reason_end = end; r.shuffle = rnd() < 0.3; r.skipped = end === 'fwdbtn';
  rows.push(r);
}
for (let i = 0; i < ROWS; i++) {
  let t;
  if (i < ROWS * 0.03) t = Date.UTC(2021, 2, 1) / 1000 + Math.floor(rnd() * 200 * 86400);
  else {
    t = T0 + Math.floor(rnd() * (T1 - T0));
    const h = new Date(t * 1000).getUTCHours();
    if ((h >= 7 && h <= 11) && rnd() < 0.7) continue; // quiet small hours in New York (UTC 7-11)
  }
  addPlay(t);
}
// DST changeovers (US): plays around 2024-03-10 06:00-08:00Z and 2024-11-03 05:00-07:00Z
for (const base of [Date.UTC(2024, 2, 10, 6), Date.UTC(2024, 10, 3, 5)]) for (let m = 0; m < 120; m += 7) addPlay(base / 1000 + m * 60);
// Podcasts and an audiobook
for (let i = 0; i < 300; i++) { const r = blank(); r.ts = nowTs(T0 + Math.floor(rnd() * (T1 - T0))); r.platform = 'ios'; r.ms_played = Math.floor(rnd() * 3.6e6); r.episode_name = `Episode ${i}: ${word()}`; r.episode_show_name = pick(['The Daily Word', 'Pod <b>Bold</b>', 'Night Radio']); r.spotify_episode_uri = `spotify:episode:fx${i}`; rows.push(r); }
for (let i = 0; i < 20; i++) { const r = blank(); r.ts = nowTs(T0 + i * 86400 * 3); r.platform = 'ios'; r.ms_played = 1800000; r.audiobook_title = 'A Long Book'; r.audiobook_uri = 'spotify:show:book'; r.audiobook_chapter_uri = `spotify:episode:ch${i}`; r.audiobook_chapter_title = `Chapter ${i + 1}`; rows.push(r); }
// Exact duplicates (the export repeats some rows)
for (let i = 0; i < 200; i++) rows.push({ ...rows[Math.floor(rnd() * rows.length)] });
// Rows with no content (skipped by the importer)
for (let i = 0; i < 5; i++) { const r = blank(); r.ts = nowTs(T0 + i); rows.push(r); }
rows.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
// Videos: a few music videos and video podcasts
const video = [];
for (let i = 0; i < 150; i++) { const r = { ...rows[Math.floor(rnd() * rows.length)] }; r.ts = nowTs(T0 + Math.floor(rnd() * (T1 - T0))); video.push(r); }

// Counting edge cases, added without drawing random numbers so everything above stays the same:
// - streams that played 0 ms (not streams at all), including the only rows of one artist;
// - one track id carrying two album names (an album re-released as a deluxe edition): each row keeps its own names;
// - plays a few minutes either side of midnight UTC on New Year's Eve, which are on Dec 31 in New York;
// - the export's own "skipped" flag on a stream that ended with stop (skips here count the next button only);
// - two streams of one track that ended in the same second, read with the shorter (later-starting) one first;
// - a track id that also appears once under a second title.
{
  const mk = (ts, ms, extra) => { const r = blank(); Object.assign(r, { ts, ms_played: ms, platform: 'ios', master_metadata_track_name: 'Edge Song', master_metadata_album_artist_name: 'Edge Case Band', master_metadata_album_album_name: 'First Pressing', spotify_track_uri: 'spotify:track:fxedge1', reason_start: 'clickrow', reason_end: 'trackdone' }, extra); return r; };
  rows.push(mk('2024-05-01T12:00:00Z', 0, { master_metadata_album_artist_name: 'Never Heard Band', spotify_track_uri: 'spotify:track:fxnever', reason_end: 'fwdbtn', skipped: true }));
  rows.push(mk('2024-05-01T12:00:05Z', 0, { reason_end: 'fwdbtn' }));
  rows.push(mk('2024-05-02T12:00:00Z', 200000));
  rows.push(mk('2025-06-02T12:00:00Z', 200000, { master_metadata_album_album_name: 'First Pressing (Deluxe)' }));
  rows.push(mk('2025-06-03T12:00:00Z', 120000, { master_metadata_album_album_name: 'First Pressing (Deluxe)', reason_end: 'endplay', skipped: true }));
  rows.push(mk('2024-01-01T00:03:00Z', 150000));
  rows.push(mk('2025-01-01T04:58:00Z', 100000));
  rows.push(mk('2025-01-01T05:10:00Z', 100000));
  rows.push(mk('2024-09-09T02:40:00Z', 60000));
  rows.push(mk('2024-09-09T02:40:00Z', 3000000));
  // the same track id read once under another title: a pasted link still means the song it was mostly streamed as
  rows.push(mk('2025-07-01T12:00:00Z', 90000, { master_metadata_track_name: 'Edge Song - Single Version', master_metadata_album_album_name: 'Edge Single' }));
  rows.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

const files = {};
const per = 15000; let n = 0;
for (let i = 0; i < rows.length; i += per, n++) {
  const y = rows[i].ts.slice(0, 4);
  files[`Spotify Extended Streaming History/Streaming_History_Audio_${y}_${n}.json`] = strToU8(JSON.stringify(rows.slice(i, i + per)));
}
files['Spotify Extended Streaming History/Streaming_History_Video_2023-2025.json'] = strToU8(JSON.stringify(video));
files['Spotify Extended Streaming History/ReadMeFirst_ExtendedStreamingHistory.pdf'] = strToU8('%PDF-1.4 fake');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, zipSync(files, { level: 6 }));
writeFileSync(out.replace(/\.zip$/, '.rows.json'), JSON.stringify({ audio: rows, video }));
console.log(`fixture: ${out} (${rows.length} audio rows, ${video.length} video rows)`);
