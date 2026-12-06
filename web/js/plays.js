// Plays: every stream under the current filters, newest first.
import { S, act, fmtClock, words, cap } from './core.js';
import { el } from './charts.js';
import { grid } from './table.js';

export const playsPage = {
  mount(root) { root.replaceChildren(el('p', { class: 'psum', id: 'psum' }), el('div', { id: 'ptable' })); },
  update() {
    const v = S.v, idx = S.idx, D = S.ds.dims, tc = S.ds.trackCols, T = S.ds.cols.track, w = words();
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: S.tz, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', weekday: 'short' });
    const start = (i) => (v.end[i] - Math.ceil(v.ms[i] / 1000)) * 1000;
    document.getElementById('psum').textContent = `Every stream, newest first, including ones shorter than ${S.thr / 1000 || 0} seconds. Times are in ${S.tz.replace(/_/g, ' ')} time.`;
    const sort = S.route.sort || { col: 'start', dir: 'desc' };
    // Newest first is the order the rows are already in, reversed; no need to sort a quarter of a million rows.
    const pre = sort.col === 'start';
    let keys = idx;
    if (pre) { keys = Int32Array.from(idx); if (sort.dir === 'desc') keys.reverse(); }
    grid(document.getElementById('ptable'), {
      id: 't-plays', label: 'Every stream', noun: ['stream', 'streams'], keys: Array.from(keys), sort, presorted: pre, pageSize: 100,
      onSort: (col, dir) => { S.route.sort = { col, dir }; act.render({ quiet: true, keepPanel: true }); },
      search: (i) => `${D.songs[tc.song[T[i]]]} ${D.artists[tc.artist[T[i]]]} ${D.albums[tc.album[T[i]]]}`, filterLabel: `Filter by ${w.song}, ${w.artist} or ${w.album}`,
      columns: [
        { id: 'start', kind: 'date', label: 'Started', get: (i) => v.end[i], fmt: (i) => fmt.format(start(i)), csv: (i) => new Date(start(i)).toISOString() },
        { id: 'song', kind: 'text', primary: true, label: cap(w.song), get: (i) => D.songs[tc.song[T[i]]].toLowerCase(), fmt: (i) => D.songs[tc.song[T[i]]], sub: (i) => D.artists[tc.artist[T[i]]], csv: (i) => D.songs[tc.song[T[i]]] },
        { id: 'artist', kind: 'text', label: cap(w.artist), hidden: true, fmt: (i) => D.artists[tc.artist[T[i]]] },
        { id: 'album', kind: 'text', label: cap(w.album), cls: 'opt', get: (i) => D.albums[tc.album[T[i]]].toLowerCase(), fmt: (i) => D.albums[tc.album[T[i]]] },
        { id: 'played', kind: 'num', label: 'Played', get: (i) => v.ms[i], fmt: (i) => fmtClock(v.ms[i]) },
        { id: 'device', kind: 'text', label: 'Device', cls: 'opt2', get: (i) => D.devices[S.ds.cols.device[i]], fmt: (i) => D.devices[S.ds.cols.device[i]] },
        { id: 'ended', kind: 'text', label: 'Ended', cls: 'opt2', get: (i) => v.dims.rend.name(S.ds.cols.rend[i]), fmt: (i) => v.dims.rend.name(S.ds.cols.rend[i]) },
      ],
      onOpen: (i, o) => { const s = v.dims.song.col[i]; if (o.page) act.go('song', s); else act.open('song', s); },
      openHint: `Open this ${w.song}`,
      csv: 'plays',
    });
  },
};
