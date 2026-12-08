// Everything about one artist, album, song or year, under the current time range and filters. The same view
// renders in the side panel (compact) and as a full page (wide).
import { S, act, totals, fromTo, isPlays, valOf, valText, playsLabel, tipFor, pct, plural, durUnit, unitFor, buckets, series, cssVar, words, cap, shortDay, cached, rangeName, copyFilters, fmtChange, perDayChange, yearDays, slotFor } from './core.js';
import { el, fmtInt, fmtDuration } from './charts.js';
import { mask, ranked, groupBy, summary, DOW, MONTHS, hourName, daysFrom, civil } from './data.js';
import { grid } from './table.js';
import { timeline, tlControls } from './timeline.js';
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
// Headings follow the page: h2 under a detail page's h1, h3 under the panel's h2.
let hl = 'h3';
const section = (title, ...kids) => { const s = el('section', { class: 'dsec' }); s.append(el(hl, {}, title), ...kids); return s; };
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

export function renderDetail(root, dk, key, { compact = false } = {}) {
  if (dk === 'year') return renderYear(root, key, { compact });
  hl = compact ? 'h3' : 'h2';
  const v = S.v, d = v.dims[dk], w = words();
  const rows = rowsOf(dk, key);
  const out = [];
  if (!rows.length) {
    // Say why it's empty, and offer the one change that brings it back.
    const p = el('div', { class: 'empty-state' }), btns = el('div', { class: 'pactions' });
    const btn = (label, fk, fn) => { const b = el('button', { type: 'button', class: 'btn', 'data-fk': fk }, label); b.onclick = fn; btns.append(b); };
    const hidden = S.f.not[dk]?.has(key);
    const allTime = S.f.from == null && S.f.to == null;
    if (hidden) {
      p.append(el('p', {}, `You're hiding this ${w[dk]}.`));
      btn(`Stop hiding this ${w[dk]}`, 'detail:unhide', () => act.exclude(dk, key));
    } else {
      const other = Object.values(S.f.sets).some(x => x.size) || Object.values(S.f.not).some(x => x.size) || !(S.f.kinds.size === 1 && S.f.kinds.has(0));
      p.append(el('p', {}, `No plays of this ${w[dk]} ${allTime ? 'with these filters' : `in ${rangeName(...fromTo())}${other ? ' with these filters' : ''}`}.`));
      if (!allTime) btn(`Show all time (first played ${shortDay(v.first[dk][key])})`, 'detail:alltime', () => act.setRange(null, null));
      if (other) btn('Clear filters', 'detail:clear', () => act.clearFilters());
    }
    p.append(btns);
    root.replaceChildren(p); return;
  }
  const { s, all, rank, of, done } = stats(dk, key, rows);
  const first = v.first[dk][key], last = v.last[dk][key];
  out.push(numbers([
    ['Listened', fmtDuration(s.ms), `${pct(s.ms / (all.ms || 1))} of all listening`],
    [cap(playsLabel()), fmtInt(s.plays), s.playDays > 1 ? `on ${plural(s.playDays, 'day', 'days')}` : ''],
    ['Rank', rank ? `#${fmtInt(rank)}` : '–', `of ${plural(of, w[dk], w[`${dk}s`])} by ${isPlays() ? 'plays' : 'time'}`],
    ['First played', shortDay(first), last !== first ? `last ${shortDay(last)}` : ''],
    ['Skipped', s.rows ? pct(s.skips / s.rows) : '–', `finished ${s.rows ? pct(done / s.rows) : '–'}`],
  ]));
  // listening over the range
  const [a, b] = fromTo(), bk = buckets(a, b);
  const sr = series(rows, bk);
  const tlh = host('tl-host', `dtl-${compact ? 'p' : 'm'}`);
  out.push(section(`${cap(w[dk])} listening, ${rangeName(a, b).replace(/^All time$/, 'all time')}`, tlControls(`d${compact ? 'p' : 'm'}`, { by: false }), tlh));
  // by year with its rank (all years, ignoring the time range): a chart on the page, one line in the panel
  const yh = compact ? el('p', { class: 'rankline' }) : host('chart-host short', `dyr-m`);
  if (compact) out.push(yh); else out.push(section('By year, and its rank that year', yh));
  // children
  const kids = [];
  if (dk === 'artist' && v.dims.album) {
    const ga = groupBy(v, rows, v.dims.album.col, v.dims.album.size, S.thr), gs = groupBy(v, rows, v.dims.song.col, v.dims.song.size, S.thr);
    const ka = ranked(ga, S.metric), ks = ranked(gs, S.metric);
    const ah = host('', `dalb-${compact ? 'p' : 'm'}`), shh = host('', `dsong-${compact ? 'p' : 'm'}`);
    kids.push([section(cap(w.albums), ah), () => localGrid(ah, 'album', ka, ga, 'nosub', compact)], [section(cap(w.songs), shh), () => localGrid(shh, 'song', ks, gs, 'nosub', compact)]);
  } else if (dk === 'album') {
    const gs = groupBy(v, rows, v.dims.song.col, v.dims.song.size, S.thr), ks = ranked(gs, S.metric);
    const shh = host('', `dsong-${compact ? 'p' : 'm'}`);
    kids.push([section(cap(w.songs), shh), () => localGrid(shh, 'song', ks, gs, 'nosub', compact)]);
  }
  // in the panel the lists you drill into come first, right after the numbers
  if (compact) out.splice(1, 0, ...kids.map(([sec]) => sec)); else for (const [sec] of kids) out.push(sec);
  // when
  const wh = host('whenbars', `dwhen-${compact ? 'p' : 'm'}`), hh = host('whenbars', `dhour-${compact ? 'p' : 'm'}`);
  const whenSec = section('When', wh, hh); out.push(whenSec);
  // how plays started
  const rs = groupBy(v, rows, v.dims.rstart.col, v.dims.rstart.size, S.thr);
  const items = ranked(rs, S.metric).slice(0, 6).map(k => ({ name: v.dims.rstart.name(k), value: valOf(rs.ms[k], rs.plays[k]), ms: rs.ms[k], plays: rs.plays[k] }));
  out.push(section('How plays started', pbars(items, (it) => valText(it.ms, it.plays))));
  root.replaceChildren(...out);

  // charts once in the DOM (they need a width)
  // On its own scale by default; "Share of all" draws it over all listening in grey, on the same axis.
  const share = S.tlScale === 'share', every = share ? series(S.idx, bk) : null;
  const u = unitFor(Math.max(...(share ? every.ms : sr.ms))), slot = slotFor(dk, key);
  timeline(tlh, {
    list: bk.list, g: bk.g, total: share ? every.val : sr.val, part: sr.val, slot, partName: d.name(key), scale: S.tlScale, bounds: [a, b], label: `${d.name(key)} by ${bk.g}`,
    fmt: (x) => (isPlays() ? `${fmtInt(x)} plays` : u.fmt(x / u.div)),
    tipLines: (i) => tipFor(bk.list[i].label, sr.ms[i], sr.pl[i], [...(share && every.val[i] > 0 ? [[pct(sr.val[i] / every.val[i]), `of all listening that ${bk.g}`]] : []), ['Click to zoom to this']]),
    onRange: (x, y) => act.setRange(x, y),
  });
  if (compact) rankLine(yh, dk, key); else yearBars(yh, dk, key, slot);
  for (const [, fill] of kids) fill();
  whenBars(wh, hh, rows, slot);
}

// In the panel a row drills in (Esc comes back); on a full page it opens the panel.
function localGrid(h, dk, keys, g, sub, compact = true) {
  const d = S.v.dims[dk], u = durUnit(keys.length ? g.ms[keys[0]] : 0), w = words();
  grid(h, {
    id: h.id, label: cap(w[`${dk}s`]), noun: [w[dk], w[`${dk}s`]], compact: true, presorted: true, pageSize: 10, keys,
    columns: [
      { id: 'rank', kind: 'rank', label: '#' },
      { id: 'name', kind: 'text', primary: true, label: cap(w[dk]), fmt: (k) => d.name(k), sub: sub === 'nosub' ? null : (k) => d.sub?.(k), swatch: (k) => slotFor(dk, k) },
      isPlays() ? { id: 'plays', kind: 'bar', label: 'Plays', get: (k) => g.plays[k], fmt: (k) => fmtInt(g.plays[k]) }
        : { id: 'ms', kind: 'bar', label: 'Time', unit: u.name, get: (k) => g.ms[k], fmt: (k) => u.fmt(g.ms[k]) },
    ],
    onOpen: (k, o) => (o.page ? act.go(dk, k) : act.open(dk, k, { push: compact })),
  });
}

// Per-year listening for one entity across the whole export (filters other than time still apply). Each bar is
// labelled with its value; the rank among all entities of its kind that year sits under the year. Years without
// any listening stay on the axis as gaps.
function perYear(dk) {
  const v = S.v, d = v.dims[dk], ny = v.y1 - v.y0 + 1;
  return cached(`yr:${dk}`, () => {
    const idx = mask(v, { ...copyFilters(), from: null, to: null });
    const arr = Array.from({ length: ny }, () => new Float64Array(d.size)), ms = Array.from({ length: ny }, () => new Float64Array(d.size));
    const plays = isPlays();
    for (let j = 0; j < idx.length; j++) { const i = idx[j], y = v.year[i] - v.y0, k = d.col[i]; arr[y][k] += plays ? (v.ms[i] >= S.thr ? 1 : 0) : v.ms[i]; ms[y][k] += v.ms[i]; }
    // value per year and its time, for ranking the same way as every list (value, then time, then order)
    arr.ms = ms;
    return arr;
  });
}
// Rank of key in year y: one more than the entries ahead of it, ties broken as ranked() breaks them.
function yearRank(per, y, key) {
  const a = per[y], m = per.ms[y], x = a[key], xm = m[key]; let r = 1;
  for (let k = 0; k < a.length; k++) if (a[k] > x || (a[k] === x && a[k] > 0 && (m[k] > xm || (m[k] === xm && k < key)))) r++;
  return r;
}
function rankLine(p, dk, key) {
  const v = S.v, per = perYear(dk), parts = [];
  for (let y = 0; y < per.length; y++) { const x = per[y][key]; if (!(x > 0)) continue; parts.push(`#${compactRank(yearRank(per, y, key))} in ${v.y0 + y}`); }
  p.textContent = parts.length ? `Rank by year: ${parts.join(', ')}.` : '';
}
function yearBars(h, dk, key, slot) {
  const v = S.v, ny = v.y1 - v.y0 + 1;
  const per = perYear(dk);
  // from the first year with this entity to the last
  let y0 = -1, y1 = -1; for (let y = 0; y < ny; y++) if (per[y][key] > 0) { if (y0 < 0) y0 = y; y1 = y; }
  const years = [], vals = [], ranks = [];
  for (let y = Math.max(0, y0); y0 >= 0 && y <= y1; y++) {
    const x = per[y][key];
    const r = x > 0 ? yearRank(per, y, key) : 0;
    years.push(String(v.y0 + y)); vals.push(x); ranks.push(r);
  }
  const u = unitFor(isPlays() ? 0 : Math.max(0, ...vals));
  const valLabel = (x) => (isPlays() ? fmtInt(x) : u.fmt(x / u.div));
  const color = slot ? cssVar(`--cat-${slot}`) : cssVar('--ink-2');
  h.setAttribute('role', 'img');
  h.setAttribute('aria-label', years.length ? `By year: ${years.map((y, i) => (vals[i] > 0 ? `${y} ${valLabel(vals[i])}, rank ${ranks[i]}` : `${y} none`)).join('; ')}.` : 'No listening by year.');
  chart(h, {
    aria: { enabled: false },
    grid: { top: 22, left: 4, right: 4, bottom: 4, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => tipHtml([[years[p.dataIndex]], [isPlays() ? fmtInt(vals[p.dataIndex]) : fmtDuration(vals[p.dataIndex]), isPlays() ? playsLabel() : 'listened'], [`#${fmtInt(ranks[p.dataIndex])}`, `among ${words()[`${dk}s`]} that year`], ['Click to show this year']]) },
    xAxis: { type: 'category', data: years, axisTick: { show: false }, axisLabel: { interval: 0, lineHeight: 15, formatter: (y, i) => (vals[i] > 0 ? `${y}\n#${compactRank(ranks[i])}` : `${y}\n–`) } },
    yAxis: { type: 'value', show: false },
    series: [{ type: 'bar', data: vals.map(x => (x > 0 ? x / u.div : null)), barMaxWidth: 28, itemStyle: { color, borderRadius: [3, 3, 0, 0] },
      label: { show: true, position: 'top', formatter: (p) => valLabel(vals[p.dataIndex]), color: cssVar('--ink-2'), fontSize: 12 } }],
  }, { click: (p) => { if (!(vals[p.dataIndex] > 0)) return; const y = +years[p.dataIndex]; act.setRange(daysFrom(y, 1, 1), daysFrom(y, 12, 31)); } });
}
const compactRank = (r) => (r >= 10000 ? `${Math.round(r / 1000)}K` : fmtInt(r));

// When: two small bar charts, by weekday and by hour of day.
function whenBars(wh, hh, rows, slot) {
  const v = S.v, dms = new Float64Array(7), dpl = new Uint32Array(7), hms = new Float64Array(24), hpl = new Uint32Array(24);
  for (const i of rows) { dms[v.dow[i]] += v.ms[i]; hms[v.hour[i]] += v.ms[i]; if (v.ms[i] >= S.thr) { dpl[v.dow[i]]++; hpl[v.hour[i]]++; } }
  const color = slot ? cssVar(`--cat-${slot}`) : cssVar('--ink-2');
  const one = (h, names, ms, pl, label, tipName, click, interval) => {
    const vals = [...(isPlays() ? pl : ms)], u = unitFor(isPlays() ? 0 : Math.max(...ms));
    const top = vals.indexOf(Math.max(...vals));
    h.setAttribute('role', 'img'); h.setAttribute('aria-label', `${label}. Most in ${tipName(top)}.`);
    chart(h, {
      aria: { enabled: false }, grid: { top: 36, left: 4, right: 4, bottom: 4, containLabel: true },
      title: { text: label, left: 0, top: 0, textStyle: { fontSize: 12, fontWeight: 400, color: cssVar('--ink-2'), fontFamily: cssVar('--font-ui') } },
      tooltip: { trigger: 'item', formatter: (p) => tipHtml(tipFor(tipName(p.dataIndex), ms[p.dataIndex], pl[p.dataIndex], [[click]])) },
      xAxis: { type: 'category', data: names, axisTick: { show: false }, axisLabel: { interval } },
      yAxis: { type: 'value', show: false },
      series: [{ type: 'bar', data: vals.map(x => x / u.div), barCategoryGap: '20%', itemStyle: { color, borderRadius: [2, 2, 0, 0] },
        label: { show: true, position: 'top', color: cssVar('--ink-2'), fontSize: 11, formatter: (p) => (names.length <= 7 || p.dataIndex === top ? (isPlays() ? fmtInt(vals[p.dataIndex]) : u.fmt(vals[p.dataIndex] / u.div)) : '') } }],
    }, { click: (p) => act.toggle(h === wh ? 'dow' : 'hour', p.dataIndex) });
  };
  one(wh, DOW.map(x => x.slice(0, 3)), dms, dpl, 'By weekday', (i) => DOW[i], 'Click to filter by this weekday', 0);
  one(hh, Array.from({ length: 24 }, (_, x) => hourName(x).replace(' ', '').toLowerCase()), hms, hpl, 'By hour of day', (i) => hourName(i), 'Click to filter by this hour', 5);
}

// ---- a year ----
export function yearRows(y) {
  const v = S.v, f = { ...S.f, from: daysFrom(y, 1, 1), to: daysFrom(y, 12, 31) };
  return mask(v, f);
}
function renderYear(root, y, { compact }) {
  hl = compact ? 'h3' : 'h2';
  const v = S.v, w = words(), rows = yearRows(y), s = summary(v, rows, S.thr);
  const prev = y > v.y0 ? summary(v, yearRows(y - 1), S.thr) : null;
  const val = valOf(s.ms, s.plays), pval = prev ? valOf(prev.ms, prev.plays) : 0;
  // per day of your history in each year, the same as the Years table, so part-years compare fairly
  const thin = prev && (s.days < 30 || prev.days < 30);
  const ch = prev && !thin ? perDayChange(val, yearDays(y), pval, yearDays(y - 1)) : null;
  const partial = yearDays(y) < 358 || (prev && yearDays(y - 1) < 358);
  let fresh = 0; const seen = new Uint8Array(v.dims.artist.size);
  for (const i of rows) { const k = v.dims.artist.col[i]; if (!seen[k]) { seen[k] = 1; if (civil(v.artistFirst[k]).y === y) fresh++; } }
  const out = [];
  if (!rows.length) { root.replaceChildren(el('p', { class: 'empty' }, `No listening in ${y} with these filters.`)); return; }
  out.push(numbers([
    ['Listened', fmtDuration(s.ms), `${fmtInt(s.plays)} ${playsLabel(s.plays)}`],
    ['Change', ch == null ? '–' : fmtChange(ch), !prev ? 'first year of your history' : !pval ? `no ${y - 1} to compare` : thin ? `too little listening in ${s.days < 30 ? y : y - 1} to compare` : `a day, vs ${y - 1}${partial ? ' (part of a year)' : ''}`],
    [cap(w.artists), fmtInt(s.artists), `${fmtInt(fresh)} new this year`],
    [cap(w.songs), fmtInt(s.songs), ''],
    ['Days with listening', fmtInt(s.days), s.days ? `${fmtDuration(s.ms / s.days)} on each, on average` : ''],
  ]));
  const go = el('button', { type: 'button', class: 'btn', 'data-fk': `year:${y}:show` }, `Show ${y} on every page`);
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
    series: [{ type: 'bar', data: [...(isPlays() ? pl : ms)].map(x => x / u.div), barMaxWidth: 24, itemStyle: { color: cssVar('--ink-2'), borderRadius: [3, 3, 0, 0] } }],
  }, { click: (p) => { const m = p.dataIndex + 1; act.setRange(daysFrom(y, m, 1), daysFrom(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1); } });
  for (const [dk, h] of lists) {
    const g = groupBy(v, rows, v.dims[dk].col, v.dims[dk].size, S.thr);
    localGrid(h, dk, ranked(g, S.metric), g, dk === 'artist' ? 'nosub' : null, compact);
  }
}
