// The Artists, Albums and Songs pages: a summary line, listening over the range, and a table of every one.
import { S, act, totals, fromTo, isPlays, valOf, tipFor, pct, durUnit, unitFor, buckets, series, words, cap, shortDay, prevRange, cached, rangeName, plural, copyFilters, fmtChange, slotFor, perDayChange } from './core.js';
import { el, fmtInt } from './charts.js';
import { mask, groupBy, isoDay } from './data.js';
import { grid } from './table.js';
import { timeline } from './timeline.js';
import { rowsOf } from './detail.js';


export const explorePage = (dk) => {
  let tl = null, partOf = () => null, ht = 0;
  const selKey = () => (S.route.sel?.[0]?.dk === dk ? S.route.sel[0].key : null);
  const showPart = (k) => tl?.setPart(partOf(k), k == null ? 0 : slotFor(dk, k));
  return {
  mount(root) {
    root.replaceChildren(
      el('p', { class: 'psum', id: 'esum' }),
      el('div', { class: 'tl-host', id: 'etl' }),
      el('div', { id: 'etable', class: 'gtable' }),
    );
    // hovering a row shows its part of the timeline (delegated: the table rebuilds its rows)
    const t = document.getElementById('etable');
    t.addEventListener('pointerover', (e) => { const tr = e.target.closest('tbody tr'); if (!tr) return; clearTimeout(ht); ht = setTimeout(() => showPart(+tr.dataset.k), 60); });
    t.addEventListener('pointerout', (e) => { if (e.relatedTarget && t.contains(e.relatedTarget) && e.relatedTarget.closest('tbody')) return; clearTimeout(ht); ht = setTimeout(() => showPart(selKey()), 60); });
  },
  // Stepping the panel with ↑/↓: move the selected row and the timeline's part, without rebuilding the page.
  select() {
    const k = selKey(), t = document.getElementById('etable');
    t.querySelectorAll('tbody tr.sel').forEach(x => { x.classList.remove('sel'); x.removeAttribute('aria-current'); });
    const tr = k == null ? null : t.querySelector(`tbody tr[data-k="${k}"]`);
    if (tr) { tr.classList.add('sel'); tr.setAttribute('aria-current', 'true'); }
    showPart(k);
  },
  update() {
    const v = S.v, d = v.dims[dk], w = words(), g = totals(dk);
    const keys = []; for (let k = 0; k < d.size; k++) if (g.any[k]) keys.push(k);
    const [a, b] = fromTo();
    if (!keys.length) {
      document.getElementById('esum').textContent = '';
      document.getElementById('etl').replaceChildren(); tl = null;
      document.getElementById('etable').replaceChildren(act.emptyState(w[`${dk}s`]));
      return;
    }
    // summary sentence (telephone test: say what matters)
    const tot = isPlays() ? g.plays.reduce((x, y) => x + y, 0) : g.ms.reduce((x, y) => x + y, 0);
    let top = -1; for (const k of keys) if (top < 0 || valOf(g.ms[k], g.plays[k]) > valOf(g.ms[top], g.plays[top])) top = k;
    document.getElementById('esum').textContent = keys.length
      ? `${plural(keys.length, w[dk], w[`${dk}s`])} ${a === b ? 'on' : 'in'} ${rangeName(a, b).replace(/^All time$/, 'all your history')}. ${d.full ? d.full(top) : d.name(top)} leads with ${pct(valOf(g.ms[top], g.plays[top]) / (tot || 1))} of ${isPlays() ? 'plays' : 'listening'}.`
      : `No ${w[`${dk}s`]} in this selection.`;
    // timeline: all listening in grey, the open row's part in colour
    const bk = buckets(...S.span), sr = series(S.idx, bk), u = unitFor(Math.max(...sr.ms));
    partOf = (k) => (k == null ? null : series(rowsOf(dk, k), bk).val);
    const sk = selKey();
    tl = timeline(document.getElementById('etl'), {
      list: bk.list, g: bk.g, total: sr.val, part: partOf(sk), slot: sk == null ? 0 : slotFor(dk, sk), label: `Listening by ${bk.g}`, bounds: S.span,
      fmt: (x) => (isPlays() ? `${fmtInt(x)} plays` : u.fmt(x / u.div)),
      tipLines: (i) => tipFor(bk.list[i].label, sr.ms[i], sr.pl[i], [['Drag across bars to pick a range, or click one to zoom']]),
      onRange: (x, y) => act.setRange(x, y),
    });

    // per-key extras
    const extra = cached(`ex:${dk}`, () => {
      const idx = S.idx, skips = new Uint32Array(d.size);
      for (let j = 0; j < idx.length; j++) { const i = idx[j]; if (v.skip[i]) skips[d.col[i]]++; }
      let songs = null;
      if (dk !== 'song') {
        const gs = totals('song'), tc = S.ds.trackCols; songs = new Uint32Array(d.size);
        const owner = dk === 'artist' ? tc.songArtist : null;
        if (owner) { for (let s = 0; s < gs.any.length; s++) if (gs.any[s]) songs[owner[s]]++; }
        else { // songs per album: count distinct songs seen with each album
          const seen = new Set(); for (let j = 0; j < idx.length; j++) { const i = idx[j], key = v.dims.album.col[i] * 4194304 + v.dims.song.col[i]; if (!seen.has(key)) { seen.add(key); songs[v.dims.album.col[i]]++; } }
        }
      }
      const pr = prevRange(); let prev = null;
      if (pr && pr[1] >= v.minDay) {
        const pidx = mask(v, { ...S.f, from: pr[0], to: pr[1] });
        prev = groupBy(v, pidx, d.col, d.size, S.thr);
      }
      // one point per year over the whole export (filters other than time apply), so shapes compare row to row
      const ny = v.y1 - v.y0 + 1, spark = new Float64Array(d.size * ny);
      const allIdx = mask(v, { ...copyFilters(), from: null, to: null }), plays = isPlays();
      for (let j = 0; j < allIdx.length; j++) { const i = allIdx[j]; spark[d.col[i] * ny + v.year[i] - v.y0] += plays ? (v.ms[i] >= S.thr ? 1 : 0) : v.ms[i]; }
      return { skips, songs, prev, pr, spark, ny };
    });
    const totMs = g.ms.reduce((x, y) => x + y, 0), totPl = g.plays.reduce((x, y) => x + y, 0);
    let maxMs = 0; for (const k of keys) if (g.ms[k] > maxMs) maxMs = g.ms[k];
    const u2 = durUnit(maxMs);
    // per day, with the current period cut to your history, so a part-month or part-year compares fairly
    const curDays = Math.min(b, v.maxDay) - Math.max(a, v.minDay) + 1, prevDays = extra.pr ? extra.pr[1] - extra.pr[0] + 1 : 1;
    const change = (k) => { if (!extra.prev) return null; const p = valOf(extra.prev.ms[k], extra.prev.plays[k]), c = valOf(g.ms[k], g.plays[k]); return p > 0 ? perDayChange(c, curDays, p, prevDays) : c > 0 ? 'new' : null; };
    const metricCol = isPlays() ? 'plays' : 'ms';
    const sort = S.route.sort || { col: metricCol, dir: 'desc' };
    const cols = [
      { id: 'rank', kind: 'rank', label: '#', hidden: sort.col !== metricCol || sort.dir !== 'desc' },
      { id: 'name', kind: 'text', primary: true, label: cap(w[dk]), get: (k) => d.name(k).toLowerCase(), fmt: (k) => d.name(k), sub: d.sub ? (k) => d.sub(k) : null, swatch: dk === 'artist' ? (k) => S.colorOf.get(k) || 0 : undefined, csv: (k) => d.name(k) },
      ...(d.sub ? [{ id: 'by', kind: 'text', label: 'Artist', hidden: true, get: (k) => d.sub(k), fmt: (k) => d.sub(k), csv: (k) => d.sub(k) }] : []),
      { id: 'ms', kind: isPlays() ? 'num' : 'bar', label: 'Time', unit: u2.name, get: (k) => g.ms[k], fmt: (k) => u2.fmt(g.ms[k]), csv: (k) => (g.ms[k] / 3.6e6).toFixed(2), csvLabel: 'Hours' },
      { id: 'plays', kind: isPlays() ? 'bar' : 'num', label: 'Plays', get: (k) => g.plays[k], fmt: (k) => fmtInt(g.plays[k]), csv: (k) => g.plays[k] },
      { id: 'share', kind: 'num', label: 'Share', cls: 'opt', get: (k) => valOf(g.ms[k], g.plays[k]), fmt: (k) => pct(isPlays() ? g.plays[k] / (totPl || 1) : g.ms[k] / (totMs || 1)), csv: (k) => (isPlays() ? g.plays[k] / (totPl || 1) : g.ms[k] / (totMs || 1)).toFixed(4) },
      ...(extra.prev ? [{ id: 'change', kind: 'change', label: `vs ${rangeName(...extra.pr).replace(/ to .*/, '…')}`, cls: 'opt', get: (k) => { const c = change(k); return c === 'new' ? 9 : c; }, fmt: (k) => fmtChange(change(k)), csv: (k) => { const c = change(k); return typeof c === 'number' ? c.toFixed(4) : c ?? ''; } }] : []),
      ...(extra.songs ? [{ id: 'songs', kind: 'num', label: cap(w.songs), cls: 'opt2', get: (k) => extra.songs[k], fmt: (k) => fmtInt(extra.songs[k]) }] : []),
      { id: 'skip', kind: 'num', label: 'Skipped', cls: 'opt2', get: (k) => (g.any[k] ? extra.skips[k] / g.any[k] : 0), fmt: (k) => pct(g.any[k] ? extra.skips[k] / g.any[k] : 0), csv: (k) => (g.any[k] ? extra.skips[k] / g.any[k] : 0).toFixed(4) },
      { id: 'first', kind: 'date', label: 'First played', cls: 'opt2', get: (k) => v.first[dk][k], fmt: (k) => shortDay(v.first[dk][k]), csv: (k) => (Math.abs(v.first[dk][k]) < 1e8 ? isoDay(v.first[dk][k]) : '') },
      { id: 'last', kind: 'date', label: 'Last played', cls: 'opt3', get: (k) => v.last[dk][k], fmt: (k) => shortDay(v.last[dk][k]), csv: (k) => (Math.abs(v.last[dk][k]) < 1e8 ? isoDay(v.last[dk][k]) : '') },
      { id: 'trend', kind: 'spark', label: 'By year', cls: 'opt3', sortable: false, get: (k) => Array.from(extra.spark.subarray(k * extra.ny, (k + 1) * extra.ny)) },
    ];
    const host = document.getElementById('etable');
    grid(host, {
      id: `t-${dk}`, label: `${cap(w[`${dk}s`])}, ${rangeName(a, b)}`, noun: [w[dk], w[`${dk}s`]], keys, columns: cols, sort, pageSize: 100,
      onSort: (col, dir) => { S.route.sort = { col, dir }; act.render({ quiet: true, keepPanel: true }); },
      search: d.full ? (k) => d.full(k) : (k) => d.name(k), filterLabel: `Filter ${w[`${dk}s`]}`,
      selected: sk, csv: `${w[`${dk}s`]}-${rangeName(a, b).replace(/\W+/g, '-').toLowerCase()}`,
      onOpen: (k, o) => (o.page ? act.go(dk, k) : act.open(dk, k, { step: o.step })),
      onFilter: (k) => act.toggle(dk, k), onExclude: (k) => act.exclude(dk, k),
      stepping: () => !!S.route.sel?.length,
      openHint: 'Open details. Shift+Enter opens its page; F filters by it.',
      actions: (k) => [
        { id: 'filter', label: (S.f.sets[dk]?.has(k) ? 'Unfilter' : 'Filter'), aria: `${S.f.sets[dk]?.has(k) ? 'Remove filter' : 'Filter by'} ${d.name(k)}`, fn: (x) => act.toggle(dk, x) },
        { id: 'page', label: 'Open', aria: `Open ${d.name(k)} page`, fn: (x) => act.go(dk, x) },
      ],
    });
  },
  };
};
