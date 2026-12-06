// Everything about one artist, album, song or year, under the current time range and filters. The same view
// renders in the side panel (compact) and as a full page (wide).
import { S, act, ENT, totals, fromTo, isPlays, valOf, valText, playsLabel, tipFor, pct, plural, durUnit, unitFor, buckets, series, cssVar, words, cap, shortDay, prevRange, cached, rangeName } from './core.js';
import { el, fmtInt, fmtDuration, heatmap, tip } from './charts.js';
import { mask, without, ranked, groupBy, summary, DOW, MONTHS, hourName, daysFrom, civil } from './data.js';
import { grid } from './table.js';
import { timeline } from './timeline.js';
import { chart, tipHtml } from './viz.js';

// Rows of the current scope that belong to one entity.
export function rowsOf(dk, key, idx = S.idx) {
  const col = S.v.dims[dk].col, out = [];
  for (let j = 0; j < idx.length; j++) if (col[idx[j]] === key) out.push(idx[j]);
  return Int32Array.from(out);
}

function stats(dk, key, rows) {
  const v = S.v, s = summary(v, rows, S.thr);
  const all = summary(v, S.idx, S.thr);
  const g = totals(dk), rk = ranked(g, S.metric);
  const rank = rk.indexOf(key) + 1;
  let done = 0; const td = S.ds.dims.reasons.indexOf('trackdone');
  for (const i of rows) if (S.ds.cols.rend[i] === td) done++;
  return { s, all, rank, of: rk.length, done };
}

function numbers(items) {
  const dl = el('dl', { class: 'nums' });
  for (const [t, d, sub] of items) {
    const div = el('div'); const dd = el('dd', {}, d); if (sub) dd.append(el('small', {}, sub));
    div.append(el('dt', {}, t), dd); dl.append(div);
  }
  return dl;
}
const section = (title, ...kids) => { const s = el('section', { class: 'dsec' }); s.append(el('h3', {}, title), ...kids); return s; };
const host = (cls, id) => el('div', { class: cls, id });

// PercentBar list: label, a thin bar for its share, and the value. Read-only.
function pbars(items, fmtVal) {
  const total = items.reduce((t, x) => t + x.value, 0) || 1, max = Math.max(1e-9, ...items.map(x => x.value));
  const ul = el('ul', { class: 'pbars' });
  for (const it of items) {
    const li = el('li'); const bar = el('span', { class: 'pb' }); const i = el('i'); i.style.width = `${(it.value / max) * 100}%`; bar.append(i);
    li.append(el('span', { class: 'pl' }, it.name), bar, el('span', { class: 'pv' }, fmtVal(it)), el('span', { class: 'pp' }, pct(it.value / total)));
    ul.append(li);
  }
  return ul;
}

// Child tables (albums and songs of an artist, songs of an album, or the top of a year).
export function childGrid(hostEl, dk, keys, { id, limit, compact, label }) {
  const d = S.v.dims[dk], g = totals(dk), u = durUnit(Math.max(0, ...keys.slice(0, 1).map(k => g.ms[k])));
  const w = words();
  return grid(hostEl, {
    id, label, noun: [w[dk], w[`${dk}s`]], compact: true, presorted: true, pageSize: limit || 10,
    keys,
    columns: [
      { id: 'rank', kind: 'rank', label: '#' },
      { id: 'name', kind: 'text', primary: true, label: cap(w[dk]), fmt: (k) => d.name(k), sub: dk === 'artist' || compact === 'nosub' ? null : (k) => d.sub(k), swatch: dk === 'artist' ? (k) => S.colorOf.get(k) || 0 : undefined },
      isPlays() ? { id: 'plays', kind: 'bar', label: 'Plays', get: (k) => g.plays[k], fmt: (k) => fmtInt(g.plays[k]) }
        : { id: 'ms', kind: 'bar', label: 'Time', unit: u.name, get: (k) => g.ms[k], fmt: (k) => u.fmt(g.ms[k]) },
    ],
    onOpen: (k, o) => (o.page ? act.go(ENT[dk].page.replace(/s$/, ''), k) : act.open(dk, k, { push: true })),
    openHint: 'Open details',
  });
}

export function renderDetail(root, dk, key, { compact = false } = {}) {
  if (dk === 'year') return renderYear(root, key, { compact });
  const v = S.v, d = v.dims[dk], w = words();
  const rows = rowsOf(dk, key);
  const out = [];
  if (!rows.length) {
    const p = el('div', { class: 'empty-state' });
    p.append(el('p', {}, `No plays of this ${w[dk]} in ${rangeName(...fromTo())}${Object.values(S.f.sets).some(x => x.size) ? ' with these filters' : ''}.`));
    const b = el('button', { type: 'button', class: 'btn', 'data-fk': 'detail:alltime' }, `Show all time (first played ${shortDay(v.first[dk][key])})`);
    b.onclick = () => act.setRange(null, null); p.append(b);
    root.replaceChildren(p); return;
  }
  const { s, all, rank, of, done } = stats(dk, key, rows);
  const first = v.first[dk][key], last = v.last[dk][key];
  out.push(numbers([
    ['Listened', fmtDuration(s.ms), `${pct(s.ms / (all.ms || 1))} of all listening`],
    [cap(playsLabel()), fmtInt(s.plays), s.days > 1 ? `on ${plural(s.days, 'day', 'days')}` : ''],
    ['Rank', rank ? `#${fmtInt(rank)}` : '–', `of ${plural(of, w[dk], w[`${dk}s`])} by ${isPlays() ? 'plays' : 'time'}`],
    ['First played', shortDay(first), last !== first ? `last ${shortDay(last)}` : ''],
    ['Skipped', s.rows ? pct(s.skips / s.rows) : '–', `finished ${s.rows ? pct(done / s.rows) : '–'}`],
  ]));
  // listening over the range
  const [a, b] = fromTo(), bk = buckets(a, b);
  const sr = series(rows, bk);
  const tlh = host('tl-host', `dtl-${compact ? 'p' : 'm'}`);
  out.push(section(`${cap(w[dk])} listening, ${rangeName(a, b)}`, tlh));
  // by year with rank labels (all years, ignoring the time range)
  const yh = host('chart-host short', `dyr-${compact ? 'p' : 'm'}`);
  out.push(section('By year, with its rank that year', yh));
  // children
  const kids = [];
  if (dk === 'artist' && v.dims.album) {
    const ga = groupBy(v, rows, v.dims.album.col, v.dims.album.size, S.thr), gs = groupBy(v, rows, v.dims.song.col, v.dims.song.size, S.thr);
    const ka = ranked(ga, S.metric), ks = ranked(gs, S.metric);
    const ah = host('', `dalb-${compact ? 'p' : 'm'}`), shh = host('', `dsong-${compact ? 'p' : 'm'}`);
    kids.push([section(cap(w.albums), ah), () => localGrid(ah, 'album', ka, ga, 'nosub')], [section(cap(w.songs), shh), () => localGrid(shh, 'song', ks, gs, 'nosub')]);
  } else if (dk === 'album') {
    const gs = groupBy(v, rows, v.dims.song.col, v.dims.song.size, S.thr), ks = ranked(gs, S.metric);
    const shh = host('', `dsong-${compact ? 'p' : 'm'}`);
    kids.push([section(cap(w.songs), shh), () => localGrid(shh, 'song', ks, gs, 'nosub')]);
  }
  for (const [sec] of kids) out.push(sec);
  // when
  const wh = host('', `dwhen-${compact ? 'p' : 'm'}`), hh = host('', `dhour-${compact ? 'p' : 'm'}`);
  const whenSec = section('When', wh, hh); out.push(whenSec);
  // how plays started
  const rs = groupBy(v, rows, v.dims.rstart.col, v.dims.rstart.size, S.thr);
  const items = ranked(rs, S.metric).slice(0, 6).map(k => ({ name: v.dims.rstart.name(k), value: valOf(rs.ms[k], rs.plays[k]), ms: rs.ms[k], plays: rs.plays[k] }));
  out.push(section('How plays started', pbars(items, (it) => valText(it.ms, it.plays))));
  root.replaceChildren(...out);

  // charts once in the DOM (they need a width)
  const u = unitFor(Math.max(...sr.ms));
  timeline(tlh, {
    list: bk.list, g: bk.g, total: sr.val, solo: true, label: `${d.name(key)} by ${bk.g}`,
    fmt: (x) => (isPlays() ? `${fmtInt(x)} plays` : u.fmt(x / u.div)),
    tipLines: (i) => tipFor(bk.list[i].label, sr.ms[i], sr.pl[i], [['Click to zoom to this']]),
    onRange: (x, y) => act.setRange(x, y),
  });
  tlh.querySelector('.tl')?.classList.add('solo');
  yearBars(yh, dk, key);
  for (const [, fill] of kids) fill();
  whenStrips(wh, hh, rows);
}

function localGrid(h, dk, keys, g, sub) {
  const d = S.v.dims[dk], u = durUnit(keys.length ? g.ms[keys[0]] : 0), w = words();
  grid(h, {
    id: h.id, label: cap(w[`${dk}s`]), noun: [w[dk], w[`${dk}s`]], compact: true, presorted: true, pageSize: 10, keys,
    columns: [
      { id: 'rank', kind: 'rank', label: '#' },
      { id: 'name', kind: 'text', primary: true, label: cap(w[dk]), fmt: (k) => d.name(k), sub: sub === 'nosub' ? null : (k) => d.sub?.(k) },
      isPlays() ? { id: 'plays', kind: 'bar', label: 'Plays', get: (k) => g.plays[k], fmt: (k) => fmtInt(g.plays[k]) }
        : { id: 'ms', kind: 'bar', label: 'Time', unit: u.name, get: (k) => g.ms[k], fmt: (k) => u.fmt(g.ms[k]) },
    ],
    onOpen: (k, o) => (o.page ? act.go(dk, k) : act.open(dk, k, { push: true })),
  });
}

// Per-year listening for one entity across the whole export (filters other than time still apply), labelled with
// its rank among all entities of its kind that year.
function yearBars(h, dk, key) {
  const v = S.v, d = v.dims[dk], ny = v.y1 - v.y0 + 1;
  const per = cached(`yr:${dk}:${JSON.stringify([[...S.f.kinds], Object.entries(S.f.sets).map(([k, x]) => [k, [...x]]), Object.entries(S.f.not).map(([k, x]) => [k, [...x]])])}`, () => {
    const f = { ...without(S.f, '__none'), from: null, to: null };
    const idx = mask(v, f);
    const arr = Array.from({ length: ny }, () => new Float64Array(d.size));
    const plays = isPlays();
    for (let j = 0; j < idx.length; j++) { const i = idx[j]; arr[v.year[i] - v.y0][d.col[i]] += plays ? (v.ms[i] >= S.thr ? 1 : 0) : v.ms[i]; }
    return arr;
  });
  const years = [], vals = [], ranks = [];
  for (let y = 0; y < ny; y++) {
    const x = per[y][key]; if (!(x > 0)) continue;
    let r = 1; const a = per[y]; for (let k = 0; k < a.length; k++) if (a[k] > x) r++;
    years.push(String(v.y0 + y)); vals.push(x); ranks.push(r);
  }
  const u = unitFor(isPlays() ? 0 : Math.max(0, ...vals));
  h.setAttribute('role', 'img');
  h.setAttribute('aria-label', years.length ? `By year: ${years.map((y, i) => `${y} rank ${ranks[i]}`).join(', ')}.` : 'No listening by year.');
  chart(h, {
    aria: { enabled: false },
    grid: { top: 22, left: 4, right: 4, bottom: 4, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => tipHtml([[years[p.dataIndex]], [isPlays() ? fmtInt(vals[p.dataIndex]) : fmtDuration(vals[p.dataIndex]), isPlays() ? playsLabel() : 'listened'], [`#${fmtInt(ranks[p.dataIndex])}`, `among ${words()[`${dk}s`]} that year`], ['Click to show this year']]) },
    xAxis: { type: 'category', data: years, axisTick: { show: false } },
    yAxis: { type: 'value', show: false },
    series: [{ type: 'bar', data: vals.map(x => x / u.div), barMaxWidth: 28, itemStyle: { color: cssVar('--series'), borderRadius: [3, 3, 0, 0] },
      label: { show: true, position: 'top', formatter: (p) => `#${compactRank(ranks[p.dataIndex])}`, color: cssVar('--ink-2'), fontSize: 12 } }],
  }, { click: (p) => { const y = +years[p.dataIndex]; act.setRange(daysFrom(y, 1, 1), daysFrom(y, 12, 31)); } });
}
const compactRank = (r) => (r >= 10000 ? `${Math.round(r / 1000)}K` : fmtInt(r));

function whenStrips(wh, hh, rows) {
  const v = S.v, dms = new Float64Array(7), dpl = new Uint32Array(7), hms = new Float64Array(24), hpl = new Uint32Array(24);
  for (const i of rows) { dms[v.dow[i]] += v.ms[i]; hms[v.hour[i]] += v.ms[i]; if (v.ms[i] >= S.thr) { dpl[v.dow[i]]++; hpl[v.hour[i]]++; } }
  const val = (ms, pl) => [...(isPlays() ? pl : ms)];
  const fmt = isPlays() ? fmtInt : (x) => (x < 60000 ? '<1m' : x < 3.6e6 ? `${Math.round(x / 60000)}m` : `${(x / 3.6e6).toFixed(x < 3.6e7 ? 1 : 0)}h`);
  heatmap(wh, { rows: ['Weekday'], cols: DOW, values: [val(dms, dpl)], showValues: true, fmt, label: 'By weekday', cornerLabel: 'Weekday',
    tipLines: (r, c) => tipFor(DOW[c], dms[c], dpl[c]) });
  const hrs = Array.from({ length: 24 }, (_, h) => (h % 6 === 0 ? hourName(h).replace(' ', '').toLowerCase() : ''));
  heatmap(hh, { rows: ['Hour'], cols: hrs, colNames: Array.from({ length: 24 }, (_, h) => hourName(h)), values: [val(hms, hpl)], label: 'By hour of day', cornerLabel: 'Hour',
    tipLines: (r, c) => tipFor(hourName(c), hms[c], hpl[c]) });
  hh.classList.add('hours');
}

// ---- a year ----
export function yearRows(y) {
  const v = S.v, f = { ...S.f, from: daysFrom(y, 1, 1), to: daysFrom(y, 12, 31) };
  return mask(v, f);
}
function renderYear(root, y, { compact }) {
  const v = S.v, w = words(), rows = yearRows(y), s = summary(v, rows, S.thr);
  const prev = y > v.y0 ? summary(v, yearRows(y - 1), S.thr) : null;
  const val = valOf(s.ms, s.plays), pval = prev ? valOf(prev.ms, prev.plays) : 0;
  const partial = y === v.y0 || y === v.y1;
  let fresh = 0; const seen = new Uint8Array(v.dims.artist.size);
  for (const i of rows) { const k = v.dims.artist.col[i]; if (!seen[k]) { seen[k] = 1; if (civil(v.artistFirst[k]).y === y) fresh++; } }
  const out = [];
  if (!rows.length) { root.replaceChildren(el('p', { class: 'empty' }, `No listening in ${y} with these filters.`)); return; }
  out.push(numbers([
    ['Listened', fmtDuration(s.ms), `${fmtInt(s.plays)} ${playsLabel(s.plays)}`],
    ['Change', prev && pval ? `${val >= pval ? '+' : '−'}${pct(Math.abs(val / pval - 1))}` : '–', prev ? `vs ${y - 1}${partial || y - 1 === v.y0 ? ', partial year' : ''}` : 'first year of your history'],
    [cap(w.artists), fmtInt(s.artists), `${fmtInt(fresh)} new this year`],
    [cap(w.songs), fmtInt(s.songs), ''],
    ['Days with listening', fmtInt(s.days), s.days ? `${fmtDuration(s.ms / s.days)} a day` : ''],
  ]));
  const go = el('button', { type: 'button', class: 'btn', 'data-fk': `year:${y}:show` }, `Show ${y} everywhere`);
  go.onclick = () => act.setRange(daysFrom(y, 1, 1), daysFrom(y, 12, 31));
  out.push(el('div', { class: 'pactions' })); out[out.length - 1].append(go);
  const mh = host('chart-host short', `ymon-${compact ? 'p' : 'm'}`);
  out.push(section('By month', mh));
  const lists = ['artist', 'album', 'song'].map(dk => [dk, host('', `ytop-${dk}-${compact ? 'p' : 'm'}`)]);
  for (const [dk, h] of lists) out.push(section(`Top ${w[`${dk}s`]}`, h));
  root.replaceChildren(...out);
  // month bars
  const ms = new Float64Array(12), pl = new Uint32Array(12);
  for (const i of rows) { const m = v.dims.month.col[i] - 1; ms[m] += v.ms[i]; if (v.ms[i] >= S.thr) pl[m]++; }
  const u = unitFor(Math.max(...ms));
  mh.setAttribute('role', 'img'); mh.setAttribute('aria-label', `Listening by month in ${y}.`);
  chart(mh, {
    aria: { enabled: false }, grid: { top: 12, left: 4, right: 4, bottom: 4, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => tipHtml(tipFor(`${MONTHS[p.dataIndex]} ${y}`, ms[p.dataIndex], pl[p.dataIndex], [['Click to show this month']])) },
    xAxis: { type: 'category', data: MONTHS, axisTick: { show: false } }, yAxis: { type: 'value', axisLabel: { formatter: u.fmt }, splitNumber: 3 },
    series: [{ type: 'bar', data: [...(isPlays() ? pl : ms)].map(x => x / u.div), barMaxWidth: 24, itemStyle: { color: cssVar('--series'), borderRadius: [3, 3, 0, 0] } }],
  }, { click: (p) => { const m = p.dataIndex + 1; act.setRange(daysFrom(y, m, 1), daysFrom(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1); } });
  for (const [dk, h] of lists) {
    const g = groupBy(v, rows, v.dims[dk].col, v.dims[dk].size, S.thr);
    localGrid(h, dk, ranked(g, S.metric), g, dk === 'artist' ? 'nosub' : null);
  }
}
export { prevRange };
