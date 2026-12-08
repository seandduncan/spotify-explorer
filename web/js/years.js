// Years: one row per year (what changed, how concentrated, how much was new), the year-by-month grid, every day of
// one year, the top ten artists of each year side by side, and discoveries.
import { S, act, isPlays, valOf, valText, tipFor, pct, durUnit, cssVar, words, cap, cached, heatScale, longDay, timeLabels, fromTo, copyFilters, fmtChange, yearDays, perDayChange } from './core.js';
import { el, fmtInt, fmtDuration, compact, heatmap, tapGate } from './charts.js';
import { mask, civil, daysFrom, MONTHS, fmtDay, isoDay, parseIso } from './data.js';
import { grid } from './table.js';
import { chart, tipHtml } from './viz.js';
import { tableView } from './overview.js';

function yearData() {
  return cached('years', () => {
    const v = S.v, ny = v.y1 - v.y0 + 1, A = v.dims.artist, plays = isPlays();
    const idx = mask(v, { ...copyFilters(), from: null, to: null });
    const Y = Array.from({ length: ny }, (_, i) => ({ y: v.y0 + i, ms: 0, pl: 0, rows: 0, days: new Set(), art: new Map(), artMs: new Map(), newVal: 0, val: 0 }));
    for (let j = 0; j < idx.length; j++) {
      const i = idx[j], r = Y[v.year[i] - v.y0], x = plays ? (v.ms[i] >= S.thr ? 1 : 0) : v.ms[i];
      r.ms += v.ms[i]; if (v.ms[i] >= S.thr) r.pl++; r.rows++; r.days.add(v.day[i]); r.val += x;
      const a = A.col[i]; r.art.set(a, (r.art.get(a) || 0) + x); r.artMs.set(a, (r.artMs.get(a) || 0) + v.ms[i]);
      if (civil(v.artistFirst[a]).y === r.y) r.newVal += x;
    }
    for (const r of Y) {
      const vals = [...r.art.entries()].sort((p, q) => q[1] - p[1] || r.artMs.get(q[0]) - r.artMs.get(p[0]) || p[0] - q[0]);
      r.top = vals.slice(0, 10).map(([k]) => k);
      r.top10 = r.val ? vals.slice(0, 10).reduce((t, [, x]) => t + x, 0) / r.val : 0;
      r.artists = vals.length; r.nDays = r.days.size;
      r.topShare = r.val && vals.length ? vals[0][1] / r.val : 0;
      // whole year covered by the export?
      r.partial = yearDays(r.y) < 358 || r.nDays < 30;
    }
    // Compared per day of your history in each year (leap years have 366), the same as the year panel.
    for (let i = 1; i < Y.length; i++) {
      const a = Y[i], b = Y[i - 1];
      // a year with under 30 days of listening is too little to compare with
      a.thin = a.nDays < 30 || b.nDays < 30;
      a.change = a.thin ? null : perDayChange(a.val, yearDays(a.y), b.val, yearDays(b.y));
      a.noPrev = !b.val;
    }
    return Y;
  });
}

export const yearsPage = {
  mount(root) {
    const t = el('section', { class: 'card' }); t.append(el('div', { id: 'ytable' }));
    const ym = el('section', { class: 'card', 'aria-labelledby': 'y-h-ym' });
    const ymh = el('div', { class: 'chead' }); ymh.append(el('h2', { id: 'y-h-ym' }, 'Year by month'));
    ym.append(ymh, el('p', { class: 'hint' }, 'Click a month to show it, a year to show that year, or a month name to keep only that month of every year.'), el('div', { id: 'yearmonth', class: 'scrollx', tabindex: '0', role: 'region', 'aria-label': 'Listening by year and month' }));
    const cal = el('section', { class: 'card', 'aria-labelledby': 'calTitle' });
    const ch = el('div', { class: 'chead' }); const lab = el('label', { class: 'field sm' }, 'Year '); lab.append(el('select', { id: 'calYear' }));
    ch.append(el('h2', { id: 'calTitle' }, 'Every day of the year'), lab);
    cal.append(ch, el('div', { id: 'calendar', class: 'chart-host' }), tableView('calendar', 'Every day of the year table'));
    const rk = el('section', { class: 'card', 'aria-labelledby': 'y-h-rank' });
    const rh = el('div', { class: 'chead' }); rh.append(el('h2', { id: 'y-h-rank' }, 'Top ten artists of each year'));
    rk.append(rh, el('p', { class: 'hint', id: 'rankHint' }, 'Open an artist to see where else they placed.'), el('div', { id: 'yrank', class: 'scrollx', tabindex: '0', role: 'region', 'aria-label': 'Top ten artists by year' }));
    const disc = el('section', { class: 'card', 'aria-labelledby': 'y-h-new' });
    const dh = el('div', { class: 'chead' }); dh.append(el('h2', { id: 'y-h-new' }, 'Discoveries'));
    const cols = el('div', { class: 'cols2 wide-left' });
    const c1 = el('div'); c1.append(el('div', { id: 'discover', class: 'chart-host' }), tableView('discover', 'Discoveries table'));
    const c2 = el('div'); c2.append(el('h3', {}, 'Biggest finds'), el('div', { id: 'l-finds' }));
    cols.append(c1, c2);
    disc.append(dh, el('p', { class: 'hint' }, 'Artists you played for the first time, by month. Months start with the first full month after your history is 30 days old, because everything before that looks new.'), cols);
    root.replaceChildren(t, ym, cal, rk, disc);
    document.getElementById('calYear').onchange = (e) => { S.calYear = +e.target.value; renderCalendar(); };
  },
  update() { renderYearTable(); renderYearMonth(); renderCalendar(); renderRanks(); renderDiscover(); },
  resize() { renderCalendar(); },
};

function renderYearTable() {
  // Every year, whatever the time range (other filters apply): the years in range are marked, not cut out.
  const v = S.v, Y = yearData(), w = words(), [a, b] = fromTo(), ranged = S.f.from != null || S.f.to != null;
  const keys = Y.filter(r => r.rows).map(r => r.y);
  const inRange = (y) => ranged && daysFrom(y, 12, 31) >= a && daysFrom(y, 1, 1) <= b;
  const R = (y) => Y[y - v.y0];
  let maxMs = 0; for (const y of keys) maxMs = Math.max(maxMs, R(y).ms);
  const u = durUnit(maxMs);
  const sort = S.route.sort || { col: 'year', dir: 'desc' };
  grid(document.getElementById('ytable'), {
    id: 't-year', label: 'Your years', noun: ['year', 'years'], keys, sort,
    onSort: (col, dir) => { S.route.sort = { col, dir }; act.render({ quiet: true, keepPanel: true }); },
    selected: S.route.sel?.[0]?.dk === 'year' ? S.route.sel[0].key : (keys.filter(inRange).length === 1 ? keys.find(inRange) : null),
    columns: [
      { id: 'year', kind: 'text', primary: true, label: 'Year', get: (y) => y, fmt: (y) => String(y), sub: (y) => (!R(y).partial ? null : R(y).nDays < 30 ? `${R(y).nDays} ${R(y).nDays === 1 ? 'day' : 'days'} of listening` : y === v.y0 ? `from ${fmtDay(v.minDay).replace(/, \d+$/, '')}` : `to ${fmtDay(v.maxDay).replace(/, \d+$/, '')}`) },
      { id: 'ms', kind: isPlays() ? 'num' : 'bar', label: 'Time', cls: isPlays() ? 'opt' : null, unit: u.name, get: (y) => R(y).ms, fmt: (y) => u.fmt(R(y).ms) },
      { id: 'plays', kind: isPlays() ? 'bar' : 'num', label: 'Plays', cls: isPlays() ? null : 'opt', get: (y) => R(y).pl, fmt: (y) => fmtInt(R(y).pl) },
      { id: 'change', kind: 'change', label: 'vs year before', title: 'Change in listening per day, so a part-year compares fairly', get: (y) => R(y).change, fmt: (y) => (R(y).noPrev && y > v.y0 ? `No ${y - 1}` : R(y).thin ? 'too little' : fmtChange(R(y).change)) },
      { id: 'artists', kind: 'num', label: cap(w.artists), cls: 'opt', get: (y) => R(y).artists, fmt: (y) => fmtInt(R(y).artists) },
      { id: 'new', kind: 'num', label: 'New artists', title: 'Share of listening that went to artists first heard that year', cls: 'opt', get: (y) => (R(y).val ? R(y).newVal / R(y).val : 0), fmt: (y) => (y === v.y0 ? '–' : pct(R(y).val ? R(y).newVal / R(y).val : 0)) },
      { id: 'top10', kind: 'num', label: 'Top 10 share', title: 'Share of listening that went to the year\u2019s ten most-played artists', cls: 'opt2', get: (y) => R(y).top10, fmt: (y) => pct(R(y).top10) },
      { id: 'perday', kind: 'num', label: 'Per day', title: 'Listening on a day you listened at all', cls: 'opt2', get: (y) => R(y).ms / (R(y).nDays || 1), fmt: (y) => fmtDuration(R(y).ms / (R(y).nDays || 1)) },
      { id: 'top', kind: 'text', label: 'Top artist', cls: 'opt3', get: (y) => (R(y).top[0] != null ? v.dims.artist.name(R(y).top[0]).toLowerCase() : ''), fmt: (y) => (R(y).top[0] != null ? `${v.dims.artist.name(R(y).top[0])} (${pct(R(y).topShare)})` : '–') },
    ],
    onOpen: (y, o) => (o.page ? act.setRange(daysFrom(y, 1, 1), daysFrom(y, 12, 31)) : act.open('year', y, { step: o.step })),
    stepping: () => S.route.sel?.[0]?.dk === 'year',
    openHint: 'Open details. Shift+Enter shows this year everywhere.',
    actions: (y) => [{ id: 'show', label: 'Show year', aria: `Show year ${y} on every page`, fn: (x) => act.setRange(daysFrom(x, 1, 1), daysFrom(x, 12, 31)) }],
    csv: 'years',
  });
}

// All years, whatever the time range, so the page never contradicts itself.
const allYearsIdx = () => cached('years:idx', () => mask(S.v, { ...copyFilters(), from: null, to: null }));
function renderYearMonth() {
  const v = S.v, idx = allYearsIdx(), ny = v.y1 - v.y0 + 1;
  const ms = Array.from({ length: ny }, () => new Float64Array(12)), pl = Array.from({ length: ny }, () => new Uint32Array(12));
  for (let j = 0; j < idx.length; j++) { const i = idx[j], r = v.year[i] - v.y0, c = v.dims.month.col[i] - 1; ms[r][c] += v.ms[i]; if (v.ms[i] >= S.thr) pl[r][c]++; }
  const empty = (r) => !ms[r].some(x => x > 0);
  const yrs = Array.from({ length: ny }, (_, i) => (empty(i) ? `${v.y0 + i}, none` : String(v.y0 + i)));
  heatmap(document.getElementById('yearmonth'), {
    rows: yrs, cols: MONTHS, values: (isPlays() ? pl : ms).map(r => [...r]), showValues: true, label: 'Listening by year and month', cornerLabel: 'Year',
    fmt: isPlays() ? fmtInt : (x) => (x < 3.6e6 ? '<1h' : `${compact(x / 3.6e6)}h`),
    tipLines: (r, c) => tipFor(`${MONTHS[c]} ${v.y0 + r}`, ms[r][c], pl[r][c], [['Click to show this month']]),
    onCell: (r, c) => { const y = v.y0 + r; act.setRange(daysFrom(y, c + 1, 1), daysFrom(c === 11 ? y + 1 : y, c === 11 ? 1 : c + 2, 1) - 1); },
    onRow: (r) => { const y = v.y0 + r; act.setRange(daysFrom(y, 1, 1), daysFrom(y, 12, 31)); },
    onCol: (c) => act.toggle('month', c + 1),
  });
}

function renderCalendar() {
  const v = S.v, idx = allYearsIdx(), Y = yearData().filter(r => r.rows).map(r => r.y).reverse();
  // the year in range when one is picked, else the one chosen here, else the latest
  const [ra, rb] = fromTo(), ranged = S.f.from != null || S.f.to != null;
  if (ranged && civil(ra).y === civil(rb).y && Y.includes(civil(ra).y) && S.calRange !== `${ra}-${rb}`) { S.calYear = civil(ra).y; S.calRange = `${ra}-${rb}`; }
  if (S.calYear == null || !Y.includes(S.calYear)) S.calYear = Y[0];
  const sel = document.getElementById('calYear');
  sel.replaceChildren(...Y.map(y => el('option', { value: y }, String(y))));
  sel.value = String(S.calYear);
  const y = S.calYear, d0 = daysFrom(y, 1, 1), d1 = daysFrom(y, 12, 31);
  const ms = new Float64Array(d1 - d0 + 1), pl = new Uint32Array(d1 - d0 + 1);
  for (let j = 0; j < idx.length; j++) { const i = idx[j], d = v.day[i]; if (d < d0 || d > d1) continue; ms[d - d0] += v.ms[i]; if (v.ms[i] >= S.thr) pl[d - d0]++; }
  let max = 0; const data = [];
  for (let d = d0; d <= d1; d++) { const x = valOf(ms[d - d0], pl[d - d0]); if (x > max) max = x; if (x > 0) data.push([isoDay(d), x]); }
  const host = document.getElementById('calendar');
  // orientation follows the screen, not the space left by the panel, so opening the panel doesn't flip it
  const w = host.clientWidth || 600, vertical = innerWidth < 700;
  const cell = vertical ? Math.max(14, Math.min(26, Math.floor((w - 60) / 7))) : Math.max(8, Math.min(22, Math.floor((w - 50) / 54)));
  host.style.height = vertical ? `${cell * 54 + 90}px` : `${cell * 7 + 84}px`;
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', `Calendar of ${y}, one square per day. The table below lists each day.`);
  chart(host, {
    aria: { enabled: false },
    tooltip: { formatter: (p) => { const d = parseIso(p.value[0]); return tipHtml(tipFor(longDay(d), ms[d - d0], pl[d - d0], [['Click to show this day']])); } },
    visualMap: heatScale(max, (x) => valText(isPlays() ? 0 : x, isPlays() ? x : 0), { left: vertical ? 'center' : 34, bottom: 0, min: 1e-9 }),
    calendar: {
      range: String(y), left: vertical ? Math.max(40, Math.round((w - cell * 7) / 2)) : 40, right: vertical ? null : 8, top: vertical ? 30 : 24, cellSize: [cell, cell], orient: vertical ? 'vertical' : 'horizontal',
      itemStyle: { color: cssVar('--cell-empty'), borderColor: cssVar('--surface'), borderWidth: 2 },
      splitLine: { show: false }, yearLabel: { show: false },
      dayLabel: { firstDay: 1, nameMap: vertical ? ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] : ['Sun', 'Mon', '', 'Wed', '', 'Fri', ''], color: cssVar('--ink-2'), fontSize: 12 },
      monthLabel: { color: cssVar('--ink-2'), fontSize: 12, ...(vertical ? { position: 'start', margin: 8 } : {}) },
    },
    series: [{ type: 'heatmap', coordinateSystem: 'calendar', data }],
  }, { click: (p) => { const d = parseIso(p.value[0]); tapGate(`cal:${d}`, p, () => act.setRange(d, d)); } });
  act.setTable('calendar', () => ({ columns: ['Day', isPlays() ? 'Plays' : 'Time'], rows: data.map(([d, x]) => [{ text: fmtDay(parseIso(d)), onClick: () => act.setRange(parseIso(d), parseIso(d)), title: 'Show this day' }, isPlays() ? fmtInt(x) : fmtDuration(x)]) }));
}

function renderRanks() {
  const v = S.v, Y = yearData().filter(r => r.rows), A = v.dims.artist;
  const sel = S.route.sel?.find(s => s.dk === 'artist')?.key ?? null;
  const t = el('table', { class: 'ranks' });
  const hr = el('tr'); hr.append(el('th', { scope: 'col' }, 'Rank'));
  for (const r of Y) hr.append(el('th', { scope: 'col' }, `${r.y}${r.partial ? '*' : ''}`));
  const th = el('thead'); th.append(hr); t.append(th);
  const tb = el('tbody');
  for (let i = 0; i < 10; i++) {
    const tr = el('tr'); tr.append(el('th', { scope: 'row' }, `#${i + 1}`));
    for (const r of Y) {
      const k = r.top[i], td = el('td');
      if (k != null) {
        const b = el('button', { type: 'button', class: `rk${sel === k ? ' on' : ''}${sel != null && sel !== k ? ' dim' : ''}`, 'data-fk': `yrank:${r.y}:${i}`, 'aria-label': `${r.y}, number ${i + 1}: ${A.name(k)}` });
        const slot = S.colorOf.get(k);
        b.append(el('span', { class: `sw${slot ? ` c${slot}` : ''}`, 'aria-hidden': 'true' }), el('span', {}, A.name(k)));
        b.onclick = () => act.open('artist', k);
        td.append(b);
      }
      tr.append(td);
    }
    tb.append(tr);
  }
  t.append(tb);
  const host = document.getElementById('yrank');
  host.replaceChildren(t);
  if (Y.some(r => r.partial)) host.append(el('p', { class: 'hint' }, '* Your history covers only part of this year.'));
}

function renderDiscover() {
  const v = S.v, idx = S.idx, [a, b] = S.span, ad = v.dims.artist;
  const seen = new Uint8Array(ad.size), msBy = new Float64Array(ad.size), plBy = new Uint32Array(ad.size);
  for (let j = 0; j < idx.length; j++) { const i = idx[j], k = ad.col[i]; seen[k] = 1; msBy[k] += v.ms[i]; if (v.ms[i] >= S.thr) plBy[k]++; }
  const c0 = civil(v.minDay + 30), firstMonth = c0.y * 12 + c0.m;
  const warm = daysFrom(Math.floor(firstMonth / 12), (firstMonth % 12) + 1, 1);
  const ca = civil(a), cb = civil(b), m0 = Math.max(firstMonth, ca.y * 12 + ca.m - 1), m1 = cb.y * 12 + cb.m - 1;
  const count = new Uint32Array(Math.max(0, m1 - m0 + 1)), finds = [];
  for (let k = 0; k < ad.size; k++) {
    if (!seen[k]) continue;
    const f = v.artistFirst[k]; if (f < a || f > b || f < warm) continue;
    const c = civil(f), m = c.y * 12 + c.m - 1;
    if (m >= m0 && m <= m1) count[m - m0]++;
    finds.push(k);
  }
  const none = !finds.length;
  const months = Array.from({ length: count.length }, (_, i) => { const m = m0 + i, y = Math.floor(m / 12), mo = (m % 12) + 1; return { a: daysFrom(y, mo, 1), b: daysFrom(mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1, 1) - 1, label: `${MONTHS[mo - 1]} ${y}` }; });
  const host = document.getElementById('discover');
  host.style.height = none ? '120px' : '';
  document.querySelector('details.tbl[data-for="discover"]').classList.toggle('hide', none);
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', 'Bar chart of new artists per month. The table below has the numbers.');
  chart(host, {
    aria: { enabled: false },
    grid: { top: 16, left: 8, right: 12, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => tipHtml([[months[ps[0].dataIndex].label], [fmtInt(ps[0].value), ps[0].value === 1 ? 'new artist' : 'new artists'], ['Click to show this month']]) },
    xAxis: { type: 'category', show: !none, data: months.map(m => m.label), axisLabel: timeLabels(months, 'month'), axisTick: { show: false } },
    yAxis: { type: 'value', minInterval: 1, show: !none },
    graphic: none ? [{ type: 'text', left: 'center', top: 'middle', style: { text: 'No new artists in this selection.', fill: cssVar('--ink-2'), fontSize: 14, fontFamily: cssVar('--font-ui') } }] : [],
    series: [{ type: 'bar', data: none ? [] : [...count], barMaxWidth: 24, itemStyle: { color: cssVar('--series'), borderRadius: [4, 4, 0, 0] } }],
  }, { click: (p) => { const m = months[p.dataIndex]; tapGate(`disc:${m.a}`, p, () => act.setRange(Math.max(m.a, v.minDay), Math.min(m.b, v.maxDay))); } });
  act.setTable('discover', () => ({ columns: ['Month', 'New artists'], rows: months.map((m, i) => [{ text: m.label, onClick: () => act.setRange(Math.max(m.a, v.minDay), Math.min(m.b, v.maxDay)), title: 'Show this month' }, fmtInt(count[i])]) }));
  finds.sort((x, y) => valOf(msBy[y], plBy[y]) - valOf(msBy[x], plBy[x]));
  const u = durUnit(finds.length ? msBy[finds[0]] : 0);
  grid(document.getElementById('l-finds'), {
    id: 'finds', label: 'Biggest finds', noun: ['artist', 'artists'], keys: finds.slice(0, 8), compact: true, presorted: true, nocount: true, pageSize: 8,
    columns: [
      { id: 'name', kind: 'text', primary: true, label: 'Artist', fmt: (k) => ad.name(k), sub: (k) => `first played ${fmtDay(v.artistFirst[k])}`, swatch: (k) => S.colorOf.get(k) || 0 },
      isPlays() ? { id: 'plays', kind: 'bar', label: 'Plays', get: (k) => plBy[k], fmt: (k) => fmtInt(plBy[k]) } : { id: 'ms', kind: 'bar', label: 'Time', unit: u.name, get: (k) => msBy[k], fmt: (k) => u.fmt(msBy[k]) },
    ],
    onOpen: (k, o) => (o.page ? act.go('artist', k) : act.open('artist', k)),
    empty: 'No new artists in this selection.',
  });
}
