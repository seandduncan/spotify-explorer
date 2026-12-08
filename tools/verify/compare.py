# Compares the reference (ref.py) with the app (app_dump.mjs) dimension by dimension; prints one line per check.
# python3 -I tools/verify/compare.py ref.json app.json
import json, sys
ref, app = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
bad = 0
def rep(name, ok, msg=''):
    global bad
    if not ok: bad += 1
    print(('ok  ' if ok else 'FAIL'), name, msg)
for scope in ['music', 'all']:
    r, a = ref[scope], app[scope]
    for k in ['rows', 'ms', 'plays', 'skips', 'artists', 'albums', 'songs', 'days', 'first', 'last']:
        rep(f'{scope}.{k}', r[k] == a[k], f'ref {r[k]} app {a[k]}')
    for k in [x for x in r if x.startswith('by_') and x in a]:
        R_, A_ = r[k], a[k]
        if k == 'by_shuffle': R_ = {str(x): y for x, y in R_.items()}
        miss = set(R_) - set(A_); extra = set(A_) - set(R_)
        diffs = {}
        for n in set(R_) & set(A_):
            for f in ['ms', 'plays', 'rows', 'skips', 'first', 'last']:
                if R_[n][f] != A_[n][f]: diffs.setdefault(f, []).append((n, R_[n][f], A_[n][f]))
        ok = not miss and not extra and not diffs
        rep(f'{scope}.{k}', ok, f'{len(R_)} keys; missing {len(miss)} {sorted(miss)[:3]}; extra {len(extra)} {sorted(extra)[:3]}; ' + '; '.join(f'{f}: {len(v)} differ e.g. {v[:2]}' for f, v in diffs.items()))
    d = [(k, r['dowhour'][k], a['dowhour'].get(k)) for k in r['dowhour'] if r['dowhour'][k] != a['dowhour'].get(k)]
    rep(f'{scope}.dowhour', not d, str(d[:3]))
for k in ['sessions', 'streak', 'active_days']:
    rep(k, ref[k] == app[k], f'ref {ref[k]} app {app[k]}')
rep('repeat.n', ref['repeat']['n'] == app['repeat']['n'], f"ref {ref['repeat']['n']} app {app['repeat']['n']}")
rt = [(x[0], x[1]) for x in ref['repeat']['top']]; at = [(x[0], x[1]) for x in app['repeat']['top']]
rep('repeat.top', [x[1] for x in rt] == [x[1] for x in at] and set(rt) == set(at), f'ref {rt[:4]} app {at[:4]}')
rs = [(d, round(e)) for d, e in ref['spikes']]; as_ = [(d, round(e)) for d, e in app['spikes']]
rep('spikes', rs == as_, f'ref {rs[:3]} app {as_[:3]}')
for y in ref['wrapped']:
    R_, A_ = ref['wrapped'][y], app['wrapped'].get(y, [])
    # same counts in order; same set of songs at each count
    ok = [c for _, c in R_] == [c for _, c in A_][:len(R_)] and set(map(tuple, R_)) == set(map(tuple, A_[:len(R_)]))
    rep(f'wrapped.{y}', ok, '' if ok else f'ref {R_[:3]} app {A_[:3]}')
print('FAILURES', bad)
