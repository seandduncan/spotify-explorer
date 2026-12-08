# Independent reference for the Listening History Explorer's numbers, written from the raw export with pandas.
# Usage: python3 -I tools/verify/ref.py <unzipped export folder> <out.json> [tz] [thr_ms]
# Then: node tools/verify/app_dump.mjs <export.zip> app.json [tz] [thr_ms]; python3 -I tools/verify/compare.py ref.json app.json
import json, glob, sys, math
from datetime import datetime, timezone, timedelta, date
from zoneinfo import ZoneInfo
import pandas as pd

D, OUT = sys.argv[1], sys.argv[2]
TZ = sys.argv[3] if len(sys.argv) > 3 else 'America/New_York'
THR = int(sys.argv[4]) if len(sys.argv) > 4 else 30000
recs = []
for f in sorted(glob.glob(D + '/*.json')):
    if not __import__('re').search(r'Streaming_History_(Audio|Video)_.*\.json$', f): continue
    recs += json.load(open(f, encoding='utf-8'))
df = pd.DataFrame(recs)
raw_n = len(df)
def kind(r):
    if S_(r['master_metadata_track_name']): return 0
    if S_(r.get('episode_name')): return 1
    if S_(r.get('audiobook_title')): return 2
    return -1
S_ = lambda x, d=None: x if isinstance(x, str) and x else d
df['kind'] = df.apply(kind, axis=1)
df = df[df.kind >= 0].copy()
df['ms'] = df.ms_played.astype('int64')
# identity of a stream for de-duplication: time, item, duration
def item(r):
    if r.kind == 0: return S_(r.spotify_track_uri) or f"{r.master_metadata_track_name}|{r.master_metadata_album_artist_name}|{r.master_metadata_album_album_name}"
    if r.kind == 1: return S_(r.spotify_episode_uri) or f"{r.episode_name}|{r.episode_show_name}"
    return S_(r.audiobook_chapter_uri) or f"{r.audiobook_chapter_title}|{r.audiobook_title}"
df['item'] = df.apply(item, axis=1)
before = len(df)
df = df.drop_duplicates(subset=['ts', 'item', 'ms'])
dupes = before - len(df)
zero = int((df.ms == 0).sum())
df = df[df.ms > 0].copy()
def names(r):
    if r.kind == 0: return (S_(r.master_metadata_album_artist_name, 'Unknown artist'), S_(r.master_metadata_album_album_name, 'Unknown album'), r.master_metadata_track_name)
    if r.kind == 1: s = S_(r.episode_show_name, 'Unknown show'); return (s, s, r.episode_name)
    return (r.audiobook_title, r.audiobook_title, S_(r.audiobook_chapter_title, r.audiobook_title))
nm = df.apply(names, axis=1, result_type='expand'); df['artist'], df['album'], df['title'] = nm[0], nm[1], nm[2]
df['akey'] = df.kind.astype(str) + '|' + df.artist
df['alkey'] = df.kind.astype(str) + '|' + df.album + '|' + df.artist
df['skey'] = df.kind.astype(str) + '|' + df.title.str.lower() + '|' + df.artist.str.lower()
# Start = end - ms (ts is when the stream ended, UTC), in the chosen zone
end = pd.to_datetime(df.ts, utc=True)
start = end - pd.to_timedelta(df.ms, unit='ms')
z = ZoneInfo(TZ)
loc = start.dt.tz_convert(TZ)
df['date'] = loc.dt.date
df['hour'] = loc.dt.hour
df['dow'] = loc.dt.dayofweek  # Mon=0
df['year'] = loc.dt.year
df['month'] = loc.dt.month
df['ym'] = df.year.astype(str) + '-' + df.month.map(lambda m: f'{m:02d}')
iso = loc.dt.isocalendar()
df['monday'] = (pd.to_datetime(df.date) - pd.to_timedelta(df.dow, unit='D')).dt.date.astype(str)
df['play'] = (df.ms >= THR).astype(int)
df['skip'] = (df.reason_end == 'fwdbtn').astype(int)
df['endsec'] = df.ts.map(lambda t: int(datetime.strptime(t, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc).timestamp()))
df['startsec'] = df.endsec - (df.ms + 999) // 1000

def agg(d, key):
    g = d.groupby(key)
    out = pd.DataFrame({'ms': g.ms.sum(), 'plays': g.play.sum(), 'rows': g.ms.size(), 'skips': g.skip.sum(), 'first': g.date.min().astype(str), 'last': g.date.max().astype(str)})
    return {str(k): {c: (int(v) if not isinstance(v, str) else v) for c, v in row.items()} for k, row in out.iterrows()}

R = {'tz': TZ, 'thr': THR, 'raw': raw_n, 'dupes': dupes, 'zero': zero}
for scope, d in [('music', df[df.kind == 0]), ('all', df)]:
    o = {}
    o['rows'] = len(d); o['ms'] = int(d.ms.sum()); o['plays'] = int(d.play.sum()); o['skips'] = int(d.skip.sum())
    o['artists'] = d.akey.nunique(); o['albums'] = d.alkey.nunique(); o['songs'] = d.skey.nunique(); o['days'] = d.date.nunique()
    o['first'] = str(d.date.min()); o['last'] = str(d.date.max())
    for key in ['akey', 'alkey', 'skey', 'year', 'ym', 'date', 'monday', 'dow', 'hour', 'month', 'platform', 'conn_country', 'reason_start', 'reason_end', 'shuffle', 'skip']:
        o['by_' + key] = agg(d, key)
    o['dowhour'] = {f'{a}|{b}': v for (a, b), v in d.groupby(['dow', 'hour']).agg(ms=('ms', 'sum'), plays=('play', 'sum')).astype(int).to_dict('index').items()}
    R[scope] = o

# ---- insights, music only, all time ----
m = df[df.kind == 0].sort_values(['startsec', 'endsec'], kind='stable').reset_index(drop=True)
# sessions: gap of more than 30 min between the latest end so far and the next start
sess = []; last_end = -1e18
for s, e, ms, p in zip(m.startsec, m.endsec, m.ms, m.play):
    if s - last_end > 1800: sess.append([s, e, 0, 0, 0])
    c = sess[-1]; c[0] = min(c[0], s); c[1] = max(c[1], e); c[2] += ms; c[3] += p; c[4] += 1
    last_end = max(last_end, e)
lens = sorted((c[1] - c[0]) * 1000 for c in sess)
R['sessions'] = {'n': len(sess), 'longest_ms': max(lens), 'median_ms': lens[(len(lens) - 1) // 2], 'plays': int(sum(c[3] for c in sess))}
# streak
days = sorted(set(m.date)); best = run = 0; prev = None
for d_ in days:
    run = run + 1 if prev is not None and (d_ - prev).days == 1 else 1; best = max(best, run); prev = d_
R['streak'] = best; R['active_days'] = len(days)
# on repeat: most plays of one song inside any 7 days
rep = []
for k, g in m[m.play == 1].groupby('skey'):
    ds = sorted(g.date); 
    if len(ds) < 5: continue
    l = 0; b = 0
    for r in range(len(ds)):
        while (ds[r] - ds[l]).days >= 7: l += 1
        b = max(b, r - l + 1)
    if b >= 5: rep.append((k, b, len(ds)))
rep.sort(key=lambda x: (-x[1], -x[1] / x[2]))
R['repeat'] = {'n': len(rep), 'top': rep[:20]}
# spikes: 28-day trailing mean (days before the first day count as nothing), need 14 active days in the window
d0, d1 = min(days), max(days); L = (d1 - d0).days + 1
val = [0.0] * L
for d_, ms in m.groupby('date').ms.sum().items(): val[(d_ - d0).days] = ms
spk = []
for i in range(L):
    win = val[max(0, i - 28):i]
    if sum(1 for x in win if x > 0) < 14: continue
    u = sum(win) / len(win)
    if val[i] - u >= 3.6e6: spk.append(((d0 + timedelta(i)).isoformat(), val[i] - u))
spk.sort(key=lambda x: -x[1]); R['spikes'] = spk[:10]
# year table: per year (music), artists first heard (any length > 0) that year
first_art = m.groupby('akey').date.min()
yt = {}
for y, g in m.groupby('year'):
    art = g.groupby('akey').ms.sum().sort_values(ascending=False)
    new = g[g.akey.map(lambda a: first_art[a].year) == y].ms.sum()
    yt[str(y)] = {'ms': int(g.ms.sum()), 'plays': int(g.play.sum()), 'days': g.date.nunique(), 'artists': g.akey.nunique(), 'songs': g.skey.nunique(),
                  'top': list(art.index[:10]), 'top10share': float(art.iloc[:10].sum() / g.ms.sum()), 'newshare': float(new / g.ms.sum()),
                  'newartists': int(sum(1 for a in g.akey.unique() if first_art[a].year == y))}
R['years'] = yt
# Wrapped rules for each year: Jan 1 to Nov 15, music, >= 30 s, no private session, ranked by plays then time
wr = {}
for y in sorted(m.year.unique()):
    g = m[(m.year == y) & (m.date <= date(int(y), 11, 15)) & (m.ms >= 30000) & (~m.incognito_mode.astype(bool))]
    t = g.groupby('skey').agg(p=('ms', 'size'), ms=('ms', 'sum')).sort_values(['p', 'ms'], ascending=False)
    wr[str(y)] = [[k, int(r.p)] for k, r in t.head(100).iterrows()]
R['wrapped'] = wr
json.dump(R, open(OUT, 'w'), default=str)
print('raw', raw_n, 'dupes', dupes, 'zero', zero, 'kept', len(df), 'music', R['music']['rows'], 'hours', R['music']['ms'] / 3.6e6)
