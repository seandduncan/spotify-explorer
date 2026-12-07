// Habits: when you listen (weekday by hour), how (platform, device, shuffle), where (country), how plays start and
// end, and a breakdown of any two of those.
import { S, act, totals, isPlays, valOf, valText, tipFor, shortVal, pct, durUnit, cssVar, heatScale } from './core.js';
import { el, fmtInt, tapGate } from './charts.js';
import { ranked, DOW, hourName } from './data.js';
import { grid } from './table.js';
import { chart, tipHtml } from './viz.js';
import { heatmap } from './charts.js';
import { tableView } from './overview.js';

const CTX = [['platform', 'Platform'], ['device', 'Device'], ['country', 'Country'], ['shuffle', 'Shuffle'], ['rstart', 'How plays started'], ['rend', 'How plays ended']];
const LABELS = { artist: 'Artist', album: 'Album', song: 'Song', platform: 'Platform', device: 'Device', country: 'Country', rend: 'How it ended', rstart: 'How it started', year: 'Year', month: 'Month of year', dow: 'Day of week', hour: 'Hour of day', shuffle: 'Shuffle', skipped: 'Skipped' };
const PIVOT_ROWS = ['artist', 'album', 'song', 'year', 'month', 'dow', 'hour', 'platform', 'device', 'country', 'rend', 'rstart'];
const PIVOT_COLS = ['year', 'month', 'dow', 'hour', 'platform', 'shuffle', 'skipped'];

export const habitsPage = {
  mount(root) {
    const wk = el('section', { class: 'card', 'aria-labelledby': 'h-week' });
    const wh = el('div', { class: 'chead' }); wh.append(el('h2', { id: 'h-week' }, 'Your week'));
    wk.append(wh, el('p', { class: 'hint' }, 'Weekday by hour of day, with each hour’s total along the top. Click a cell to filter by that weekday and hour.'), el('div', { id: 'week', class: 'chart-host week' }), tableView('week', 'Your week table'));
    const ctx = el('div', { class: 'cols3' });
    for (const [k, t] of CTX) { const s = el('section', { class: 'card', 'aria-labelledby': `h-${k}` }); const h = el('div', { class: 'chead' }); h.append(el('h2', { id: `h-${k}` }, t)); s.append(h, el('div', { id: `hb-${k}` })); ctx.append(s); }
    const pv = el('section', { class: 'card', 'aria-labelledby': 'h-pivot' });
    const ph = el('div', { class: 'chead' }); ph.append(el('h2', { id: 'h-pivot' }, 'Breakdown'));
    const ctl = el('div', { class: 'pivotctl' });
    const sel = (id, label, opts, val) => { const l = el('label', { class: 'field sm' }, `${label} `); const s = el('select', { id }); for (const o of opts) s.append(el('option', { value: o }, LABELS[o] || o)); s.value = val; l.append(s); return l; };
    ctl.append(sel('prow', 'Rows', PIVOT_ROWS, S.prow || 'artist'), sel('pcol', 'Columns', PIVOT_COLS, S.pcol || 'year'));
    const n = el('label', { class: 'field sm' }, 'Show '); const ns = el('select', { id: 'pn' }); for (const x of [15, 25, 50, 100]) ns.append(el('option', { value: x }, String(x))); ns.value = String(S.pn || 25); n.append(ns); ctl.append(n);
    const ch = el('label', { class: 'check' }); const cb = el('input', { type: 'checkbox', id: 'pshare' }); cb.checked = !!S.pshare; ch.append(cb, document.createTextNode(' Each row as a share of its total')); ctl.append(ch);
    ph.append(ctl);
    pv.append(ph, el('div', { id: 'pivot', class: 'scrollx', tabindex: '0', role: 'region', 'aria-label': 'Breakdown table' }));
    root.replaceChildren(wk, ctx, pv);
    for (const id of ['prow', 'pcol', 'pn']) document.getElementById(id).onchange = (e) => { S[id] = e.target.value; renderPivot(); };
    cb.onchange = () => { S.pshare = cb.checked; renderPivot(); };
  },
  update() { renderWeek(); for (const [k, t] of CTX) ctxList(k, t); renderPivot(); },
};

function renderWeek() {
  const v = S.v, idx = S.idx;
  const ms = new Float64Array(168), pl = new Uint32Array(168);
  for (let j = 0; j < idx.length; j++) { const i = idx[j], k = v.dow[i] * 24 + v.hour[i]; ms[k] += v.ms[i]; if (v.ms[i] >= S.thr) pl[k]++; }
  const data = [], blank = []; let max = 0;
  const hourTot = new Float64Array(24);
  for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) { const x = valOf(ms[d * 24 + h], pl[d * 24 + h]); hourTot[h] += x; if (x > 0) data.push([h, d, x]); else blank.push([h, d, 0]); if (x > max) max = x; }
  const hms = (h) => { let t = 0; for (let d = 0; d < 7; d++) t += ms[d * 24 + h]; return t; }, hpl = (h) => { let t = 0; for (let d = 0; d < 7; d++) t += pl[d * 24 + h]; return t; };
  const host = document.getElementById('week');
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', 'Heatmap of listening by weekday and hour, with hour totals above. The table below has the numbers.');
  const hours = Array.from({ length: 24 }, (_, h) => hourName(h).replace(' ', '').toLowerCase());
  chart(host, {
    aria: { enabled: false },
    grid: [{ top: 8, height: 56, left: 44, right: 8 }, { top: 72, left: 44, right: 8, bottom: 64 }],
    tooltip: { formatter: (p) => (p.seriesIndex === 2 ? tipHtml(tipFor(`${hourName(p.dataIndex)}, every day`, hms(p.dataIndex), hpl(p.dataIndex), [['Click to filter by this hour']])) : tipHtml(tipFor(`${DOW[p.value[1]]}, ${hourName(p.value[0])}`, ms[p.value[1] * 24 + p.value[0]], pl[p.value[1] * 24 + p.value[0]], [['Click to filter by this weekday and hour']]))) },
    xAxis: [
      { type: 'category', gridIndex: 0, data: hours, show: false },
      { type: 'category', gridIndex: 1, data: hours, axisLabel: { interval: 2, fontSize: 12 }, axisTick: { show: false }, axisLine: { show: false } },
    ],
    yAxis: [
      { type: 'value', gridIndex: 0, show: false },
      { type: 'category', gridIndex: 1, data: DOW, inverse: true, axisLabel: { fontSize: 12 } },
    ],
    visualMap: heatScale(max, (x) => valText(isPlays() ? 0 : x, isPlays() ? x : 0), { left: 'center', bottom: 0, min: 1e-9, seriesIndex: 0 }),
    series: [
      { type: 'heatmap', xAxisIndex: 1, yAxisIndex: 1, data, itemStyle: { borderColor: cssVar('--surface'), borderWidth: 2, borderRadius: 3 }, emphasis: { itemStyle: { borderColor: cssVar('--ink') } } },
      { type: 'heatmap', xAxisIndex: 1, yAxisIndex: 1, data: blank, itemStyle: { color: cssVar('--cell-empty'), borderColor: cssVar('--surface'), borderWidth: 2, borderRadius: 3 }, silent: true, tooltip: { show: false } },
      { type: 'bar', xAxisIndex: 0, yAxisIndex: 0, data: [...hourTot], barCategoryGap: 2, itemStyle: { color: cssVar('--series'), borderRadius: [2, 2, 0, 0] } },
    ],
  }, { click: (p) => {
    if (p.seriesIndex === 2) { tapGate(`hour:${p.dataIndex}`, p, () => act.toggle('hour', p.dataIndex)); return; }
    if (p.seriesIndex !== 0 || p.value[2] <= 0) return;
    tapGate(`week:${p.value[0]}:${p.value[1]}`, p, () => { (S.f.sets.dow ||= new Set()).add(p.value[1]); (S.f.sets.hour ||= new Set()).add(p.value[0]); act.render(); });
  } });
  const both = (d, h) => { (S.f.sets.dow ||= new Set()).add(d); (S.f.sets.hour ||= new Set()).add(h); act.render(); };
  act.setTable('week', () => ({ columns: ['Day', ...Array.from({ length: 24 }, (_, h) => hourName(h))], rows: DOW.map((d, i) => [{ text: d, onClick: () => act.toggle('dow', i), title: `Filter by ${d}` },
    ...Array.from({ length: 24 }, (_, h) => { const x = valOf(ms[i * 24 + h], pl[i * 24 + h]); return x > 0 ? { text: shortVal(x), onClick: () => both(i, h), title: `Filter by ${d}, ${hourName(h)}` } : '0'; })]) }));
}

function ctxList(dk, title) {
  const d = S.v.dims[dk], g = totals(dk), keys = ranked(g, S.metric, d.ordered ? d.from : 0);
  const tot = keys.reduce((t, k) => t + valOf(g.ms[k], g.plays[k]), 0) || 1;
  const u = durUnit(keys.length ? g.ms[keys[0]] : 0);
  const on = S.f.sets[dk];
  grid(document.getElementById(`hb-${dk}`), {
    id: `hb-${dk}`, label: title, noun: ['value', 'values'], keys, compact: true, presorted: true, pageSize: 8, nocount: true,
    selected: on && on.size === 1 ? [...on][0] : null,
    columns: [
      { id: 'name', kind: 'text', primary: true, label: d.label, fmt: (k) => d.name(k) },
      isPlays() ? { id: 'plays', kind: 'bar', label: 'Plays', get: (k) => g.plays[k], fmt: (k) => fmtInt(g.plays[k]) } : { id: 'ms', kind: 'bar', label: 'Time', unit: u.name, get: (k) => g.ms[k], fmt: (k) => u.fmt(g.ms[k]) },
      { id: 'share', kind: 'num', label: 'Share', get: (k) => valOf(g.ms[k], g.plays[k]), fmt: (k) => pct(valOf(g.ms[k], g.plays[k]) / tot) },
    ],
    onOpen: (k) => act.toggle(dk, k), openHint: on ? 'Click to toggle this filter' : 'Filter by this',
    empty: 'Nothing here for this selection.',
  });
}

function renderPivot() {
  const v = S.v, rk = S.prow || 'artist', ck = S.pcol || 'year', N = +(S.pn || 25), share = !!S.pshare;
  const rd = v.dims[rk], cd = v.dims[ck];
  const g = totals(rk);
  const rows = ranked(g, S.metric, rd.ordered ? rd.from : 0).slice(0, N);
  if (rd.ordered) rows.sort((a, b) => a - b);
  const cg = totals(ck);
  const cols = []; for (let k = cd.ordered ? cd.from : 0; k < cd.size; k++) if (cg.any[k]) cols.push(k);
  if (!cd.ordered) cols.sort((a, b) => valOf(cg.ms[b], cg.plays[b]) - valOf(cg.ms[a], cg.plays[a]));
  const rpos = new Int32Array(rd.size).fill(-1); rows.forEach((k, i) => { rpos[k] = i; });
  const cpos = new Int32Array(cd.size).fill(-1); cols.forEach((k, i) => { cpos[k] = i; });
  const ms = rows.map(() => new Float64Array(cols.length)), pl = rows.map(() => new Uint32Array(cols.length));
  const idx = S.idx;
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], r = rpos[rd.col[i]]; if (r < 0) continue;
    const c = cpos[cd.col[i]]; if (c < 0) continue;
    ms[r][c] += v.ms[i]; if (v.ms[i] >= S.thr) pl[r][c]++;
  }
  const raw = isPlays() ? pl : ms;
  const values = raw.map((row) => { const tot = row.reduce((x, y) => x + y, 0) || 1; return [...row].map(x => (share ? x / tot : x)); });
  const fmt = share ? (x) => (x < 0.005 ? '<1%' : x < 1 && Math.round(x * 100) === 100 ? '>99%' : `${Math.round(x * 100)}%`) : shortVal;
  const rowName = (k) => (rd.full ? rd.full(k) : rd.name(k));
  heatmap(document.getElementById('pivot'), {
    rows: rows.map(rowName), cols: cols.map(k => cd.name(k)), values, showValues: true, fmt, label: `${rd.label} by ${cd.label}`, cornerLabel: rd.label,
    tipLines: (r, c) => tipFor(`${rowName(rows[r])}, ${cd.name(cols[c])}`, ms[r][c], pl[r][c], share ? [[pct(values[r][c]), 'of this row']] : []),
    onCell: (r, c) => { (S.f.sets[rk] ||= new Set()).add(rows[r]); (S.f.sets[ck] ||= new Set()).add(cols[c]); act.render(); },
    onRow: (r) => act.toggle(rk, rows[r]), onCol: (c) => act.toggle(ck, cols[c]),
  });
  document.getElementById('pivot').prepend(el('p', { class: 'hint' }, `Rows are the top ${rows.length} by ${isPlays() ? 'plays' : 'time'}${rd.ordered ? ', in order' : ''}. Click a row or column name, or a cell, to filter.`));
}
