// Overview: one sentence that says what happened, the day-by-hour picture, the top five of each kind (each linking to
// its page), and how taste moved over time.
import { S, act, totals, isPlays, valOf, valText, playsLabel, tipFor, shortVal, unitFor, buckets, timeLabels, cssVar, words, cap, rangeName, pct, durUnit, slotFor, topArtists, colouredKeys, isPicked } from './core.js';
import { el, fmtInt, fmtDuration, tip, tapGate } from './charts.js';
import { summary, ranked, fmtDay } from './data.js';
import { spectrogram } from './spectrogram.js';
import { grid } from './table.js';
import { timeline } from './timeline.js';
import { chart, tipHtml, esc, palette } from './viz.js';

export const overviewPage = {
  mount(root) {
    const lists = el('div', { class: 'cols3 tops' });
    for (const dk of ['artist', 'album', 'song']) {
      const col = el('section', { class: 'card', 'aria-labelledby': `ov-h-${dk}` });
      const head = el('div', { class: 'chead' });
      const link = el('a', { href: `#/${dk}s`, class: 'more', id: `ov-more-${dk}` }, 'View all');
      head.append(el('h2', { id: `ov-h-${dk}` }, ''), link);
      col.append(head, el('div', { id: `ov-${dk}` }));
      lists.append(col);
    }
    const spec = el('section', { class: 'card', 'aria-labelledby': 'ov-h-spec' });
    const sh = el('div', { class: 'chead' }); sh.append(el('h2', { id: 'ov-h-spec' }, 'Every day, hour by hour'), el('p', { class: 'ramp-key', 'aria-hidden': 'true' }));
    sh.lastChild.append(el('span', {}, 'Less'), el('span', { class: 'ramp-bar' }), el('span', { id: 'speccap' }, 'More'));
    spec.append(sh, el('p', { class: 'hint', id: 'spechint' }), el('div', { id: 'spectrogram', class: 'spec-host' }), tableView('spectrogram', 'Day and hour table'));
    const taste = el('section', { class: 'card', 'aria-labelledby': 'ov-h-taste' });
    const th = el('div', { class: 'chead' });
    const seg = el('div', { class: 'seg sm', id: 'tasteMode', role: 'group', 'aria-label': 'Show as' });
    for (const [v, l] of [['abs', 'Amount'], ['share', 'Share of listening'], ['multi', 'Each artist']]) { const b = el('button', { type: 'button', 'data-v': v, 'aria-pressed': String((S.tasteMode || 'abs') === v), 'data-fk': `tasteMode:${v}` }, l); b.onclick = () => { S.tasteMode = v; seg.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); renderTaste(); }; seg.append(b); }
    th.append(el('h2', { id: 'ov-h-taste' }, 'How your taste moved'), seg);
    taste.append(th, el('p', { class: 'hint', id: 'tasteHint' }), el('div', { id: 'taste', class: 'chart-host tall' }), el('div', { id: 'tasteMulti', class: 'multi hide' }), tableView('taste', 'Taste over time table'));
    root.replaceChildren(
      el('div', { class: 'hero' }),
      el('div', { id: 'ovEmpty', class: 'hide' }),
      spec, lists, taste,
    );
    root.firstChild.append(el('p', { id: 'headline', class: 'headline', tabindex: '-1' }), el('p', { id: 'subline', class: 'subline' }));
  },
  update() {
    // Nothing in scope: say why and offer ways out, instead of drawing empty charts.
    const none = !S.idx.length, page = document.getElementById('page');
    for (const c of page.children) if (c.id !== 'ovEmpty') c.classList.toggle('hide', none);
    document.getElementById('ovEmpty').classList.toggle('hide', !none);
    if (none) { document.getElementById('ovEmpty').replaceChildren(act.emptyState('plays')); return; }
    renderHero(); renderSpectrogram();
    const w = words();
    for (const dk of ['artist', 'album', 'song']) {
      document.getElementById(`ov-h-${dk}`).textContent = `Top ${w[`${dk}s`]}`;
      const a = document.getElementById(`ov-more-${dk}`); a.textContent = `View all ${w[`${dk}s`]}`;
      topFive(dk);
    }
    renderTaste();
  },
  resize() { renderSpectrogram(); },
};

export function tableView(key, label) {
  const d = el('details', { class: 'tbl', 'data-for': key });
  d.append(el('summary', {}, 'Show as a table'), el('div', { class: 'tbl-body', tabindex: '0', role: 'region', 'aria-label': label }));
  return d;
}

function subject() {
  const v = S.v, f = S.f;
  const one = (d) => { const s = f.sets[d]; return s && s.size === 1 ? [...s][0] : null; };
  const others = Object.values(f.sets).filter(s => s.size).length + Object.values(f.not).filter(s => s.size).length;
  if (others === 1) {
    if (one('artist') != null) return v.dims.artist.name(one('artist'));
    if (one('album') != null) return v.dims.album.full(one('album'));
    if (one('song') != null) return v.dims.song.full(one('song'));
  }
  const kinds = [...f.kinds].sort().map(k => ['music', 'podcasts', 'audiobooks'][k]);
  const what = kinds.length === 1 ? kinds[0] : kinds.length === 2 ? `${kinds[0]} and ${kinds[1]}` : 'music, podcasts and audiobooks';
  return others ? `${what} matching your filters` : what;
}

function renderHero() {
  const v = S.v, idx = S.idx, s = summary(v, idx, S.thr), [a, b] = S.span;
  const hours = s.ms / 3.6e6;
  const h1 = Math.round(hours * 10) / 10, mins = Math.round(s.ms / 60000);
  const amount = isPlays() ? `${fmtInt(s.plays)} ${s.plays === 1 ? 'play' : 'plays'}` : h1 >= 10 ? `${fmtInt(hours)} hours` : mins >= 60 ? `${h1.toFixed(1)} ${h1 === 1 ? 'hour' : 'hours'}` : mins ? `${fmtInt(mins)} ${mins === 1 ? 'minute' : 'minutes'}` : `${fmtInt(Math.round(s.ms / 1000))} seconds`;
  const rn = rangeName(a, b), range = rn === 'All time' ? `from ${fmtDay(a)} to ${fmtDay(b)}` : /^\d{4}$/.test(rn) ? `in ${rn}` : a === b ? `on ${rn}` : `from ${rn.replace(/ to /, ' to ')}`;
  const H = document.getElementById('headline');
  if (!idx.length) { H.textContent = 'Nothing matches these filters.'; document.getElementById('subline').textContent = 'Remove a filter or widen the time range.'; return; }
  const g = totals('artist'), top = ranked(g, S.metric)[0], w = words();
  const tot = valOf(s.ms, s.plays) || 1;
  // Longest run of consecutive days, and the biggest day.
  const per = new Map(), perPl = new Map();
  for (let j = 0; j < idx.length; j++) { const i = idx[j]; per.set(v.day[i], (per.get(v.day[i]) || 0) + v.ms[i]); if (v.ms[i] >= S.thr) perPl.set(v.day[i], (perPl.get(v.day[i]) || 0) + 1); }
  let best = null, bestVal = -1, bestMs = 0, streak = 0, run = 0, prev = null, sEnd = null;
  for (const d of [...per.keys()].sort((x, y) => x - y)) {
    const ms = per.get(d), val = isPlays() ? (perPl.get(d) || 0) : ms; if (val > bestVal) { bestVal = val; bestMs = ms; best = d; }
    run = prev != null && d === prev + 1 ? run + 1 : 1; prev = d; if (run > streak) { streak = run; sEnd = d; }
  }
  H.textContent = `${amount} of ${subject()} ${range}.`;
  const days = b - a + 1;
  const parts = [];
  if (s.artists > 1) parts.push(`${fmtInt(s.artists)} ${w.artists}, ${fmtInt(s.songs)} ${w.songs}. ${v.dims.artist.name(top)} led with ${pct(valOf(g.ms[top], g.plays[top]) / tot)}.`);
  parts.push(isPlays() ? `${fmtDuration(s.ms)} listened.` : `${fmtInt(s.plays)} ${playsLabel(s.plays)}.`);
  if (days > 1) parts.push(`You listened on ${fmtInt(s.days)} of ${fmtInt(days)} days${s.days > 1 ? `, ${fmtDuration(s.ms / s.days)} a day on average` : ''}.`);
  if (streak > 2) parts.push(`Longest streak ${fmtInt(streak)} days, to ${fmtDay(sEnd)}.`);
  if (best != null && days > 6) parts.push(`Biggest day ${fmtDay(best)}: ${isPlays() ? `${fmtInt(bestVal)} plays` : fmtDuration(bestMs)}.`);
  parts.push(`${pct(s.rows ? s.skips / s.rows : 0)} of streams skipped.`);
  document.getElementById('subline').textContent = parts.join(' ');
}

function renderSpectrogram() {
  const [a, b] = S.span;
  const t = spectrogram(document.getElementById('spectrogram'), {
    v: S.v, idx: S.idx, a, b, metric: S.metric, thr: S.thr, fmtValue: shortVal,
    onRange: (x, y) => act.setRange(Math.max(x, S.v.minDay), Math.min(y, S.v.maxDay)),
    onHour: (h) => act.toggle('hour', h), tip, tipLines: tipFor,
    announce: (msg) => { document.getElementById('announce').textContent = msg; },
    onLayout: ({ perCol, height, cap: c }) => {
      document.getElementById('speccap').textContent = `${isPlays() ? `${fmtInt(c)} ${c === 1 ? 'play' : 'plays'}` : fmtDuration(c)} or more in an hour${Math.round(perCol) > 1 ? ` of ${Math.round(perCol)} days` : ''}`;
      const n = Math.round(perCol);
      document.getElementById('spechint').textContent = `Each column is ${n > 1 ? `${n} days` : 'a day'} and each row an hour, in ${S.tz.replace(/_/g, ' ')} time. The bars underneath are each column's total. Drag across to zoom in; click an hour label to filter by it.`;
      document.getElementById('spectrogram').style.minHeight = `${height}px`;
    },
  });
  act.setTable('spectrogram', t);
}

function topFive(dk) {
  const d = S.v.dims[dk], g = totals(dk), w = words();
  const keys = ranked(g, S.metric).slice(0, 5);
  const u = durUnit(keys.length ? g.ms[keys[0]] : 0);
  grid(document.getElementById(`ov-${dk}`), {
    id: `ov-${dk}`, label: `Top ${w[`${dk}s`]}`, noun: [w[dk], w[`${dk}s`]], keys, compact: true, presorted: true, pageSize: 5, nocount: true,
    columns: [
      { id: 'rank', kind: 'rank', label: '#' },
      { id: 'name', kind: 'text', primary: true, label: cap(w[dk]), fmt: (k) => d.name(k), sub: d.sub ? (k) => d.sub(k) : null, swatch: (k) => slotFor(dk, k) },
      isPlays() ? { id: 'plays', kind: 'bar', label: 'Plays', get: (k) => g.plays[k], fmt: (k) => fmtInt(g.plays[k]) }
        : { id: 'ms', kind: 'bar', label: 'Time', unit: u.name, get: (k) => g.ms[k], fmt: (k) => u.fmt(g.ms[k]) },
    ],
    onOpen: (k, o) => (o.page ? act.go(dk, k) : act.open(dk, k)),
    onFilter: (k) => act.toggle(dk, k),
    stepping: () => S.route.sel?.[0]?.dk === dk,
    empty: `No ${w[`${dk}s`]} in this selection.`,
  });
}

function slotOf(k) { return S.colorOf.get(k) || 0; }
export function renderTaste() {
  const v = S.v, idx = S.idx, [a, b] = S.span;
  const { g, list, keyOf } = buckets(a, b);
  const ad = v.dims.artist, w = words();
  // the coloured artists of this scope: the ones you picked, else the top eight (music only); podcasts-only scopes
  // fall back to the top shows, in grey
  const picked = isPicked('artist'), mine = picked ? colouredKeys('artist') : topArtists();
  const top = mine.length ? mine : ranked(totals('artist'), S.metric).slice(0, 8);
  const pos = new Map(top.map((k, i) => [k, i]));
  const n = list.length, ser = top.map(() => new Float64Array(n)), total = new Float64Array(n);
  const plays = isPlays();
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], k = keyOf(i); if (k < 0 || k >= n) continue;
    const x = plays ? (v.ms[i] >= S.thr ? 1 : 0) : v.ms[i];
    const p = pos.get(ad.col[i]); if (p !== undefined) ser[p][k] += x;
    total[k] += x;
  }
  const share = S.tasteMode === 'share';
  const rest = new Float64Array(n); for (let k = 0; k < n; k++) { let t = 0; for (const s of ser) t += s[k]; rest[k] = total[k] - t; }
  let maxStack = 0; for (let k = 0; k < n; k++) { const t = total[k] - rest[k]; if (t > maxStack) maxStack = t; }
  const u = unitFor(maxStack), few = n < 3;
  const norm = (arr) => [...arr].map((x, k) => (!total[k] ? null : share ? (x / total[k]) * 100 : x / u.div));
  const pal = palette(), other = cssVar('--other'), page = cssVar('--surface');
  // Artists outside the all-time top eight have no colour of their own: rather than several greys nobody can tell
  // apart, they are folded into one "Other top artists" band (named in its tooltip).
  const ss = [], greyIdx = [];
  top.forEach((k, i) => { if (slotOf(k)) ss.push({ name: ad.name(k), key: k, slot: slotOf(k), color: pal[slotOf(k) - 1], data: norm(ser[i]) }); else greyIdx.push(i); });
  ss.sort((x, y) => x.slot - y.slot); // the palette's validated neighbour order
  if (greyIdx.length) {
    const sum = new Float64Array(n); for (const i of greyIdx) for (let k = 0; k < n; k++) sum[k] += ser[i][k];
    ss.push({ name: greyIdx.length === 1 ? ad.name(top[greyIdx[0]]) : `Other top ${w.artists} (${greyIdx.map(i => ad.name(top[i])).join(', ')})`, key: greyIdx.length === 1 ? top[greyIdx[0]] : null, slot: 0, color: cssVar('--other-2'), data: norm(sum) });
  }
  const fmtY = share ? (x) => (x > 0 && x < 1 ? '<1%' : `${Math.round(x)}%`) : u.fmt;
  const fmtTip = share ? fmtY : (x) => valText(x * u.div, x);
  const host = document.getElementById('taste'), multi = document.getElementById('tasteMulti');
  const many = S.tasteMode === 'multi';
  host.classList.toggle('hide', many); multi.classList.toggle('hide', !many);
  const who = picked && mine.length ? `The ${w.artists} you picked to colour` : `Your eight most-listened ${w.artists} in this selection, by time`;
  document.getElementById('tasteHint').textContent = many
    ? `${who}, one chart each, all on the same scale so the shapes compare. Click a name to open that ${w.artist}; drag across bars to zoom.`
    : `${who}, stacked over time. Each keeps its colour on every page${picked ? '' : ' while it stays in your top eight'}${greyIdx.length ? '; the rest share one grey band' : ''}. ${matchMedia('(pointer: coarse)').matches ? 'Tap a band to read it, tap again' : 'Click a band'} to open that ${w.artist}.`;
  if (many) { multiples(multi, top, ser, total, list, g); tasteTable(ss, list, g, fmtTip, fmtY, share, total, rest, u, v); return; }
  const narrow = host.clientWidth < 600;
  host.style.height = narrow ? `${300 + 22 * Math.ceil((ss.length + (share ? 1 : 0)) / 2)}px` : '';
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', top.length ? `Stacked chart of your top ${ss.length} ${w.artists} over time, led by ${ss.slice(0, 3).map(x => x.name).join(', ')}. The table below has the numbers.` : 'No listening in this selection.');
  chart(host, {
    aria: { enabled: false },
    legend: { type: narrow ? 'plain' : 'scroll', top: 0, left: 0, right: 0, data: [...ss.map(s => s.name), ...(share ? ['Everyone else'] : [])], selectedMode: false, textStyle: { width: narrow ? 130 : 160, overflow: 'truncate' } },
    grid: { top: narrow ? 22 * Math.ceil((ss.length + (share ? 1 : 0)) / 2) + 16 : 40, left: 8, right: 16, bottom: 8, containLabel: true },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: cssVar('--ink-2'), type: 'solid', width: 1 } },
      formatter: (ps) => {
        const k = ps[0].dataIndex; if (!total[k]) return tipHtml([[list[k].label], ['No listening']]);
        const rows = ps.filter(p => p.seriesIndex < ss.length && p.value > 0).sort((x, y) => y.value - x.value);
        return tipHtml([[list[k].label]]) + rows.map(p => `<div class="tt-r"><span class="tt-k c${ss[p.seriesIndex].slot || 9}"></span><b>${esc(fmtTip(p.value))}</b> <span>${esc(p.seriesName.length > 40 ? `${p.seriesName.slice(0, 39)}…` : p.seriesName)}</span></div>`).join('')
          + `<div class="tt-r"><span class="tt-k c9"></span><b>${esc(share ? fmtY(total[k] ? (rest[k] / total[k]) * 100 : 0) : fmtTip(rest[k] / u.div))}</b> <span>everyone else</span></div>`;
      },
    },
    xAxis: { type: 'category', data: list.map(x => x.label), boundaryGap: few, axisLabel: few ? { interval: 0 } : timeLabels(list, g), axisTick: { show: false } },
    yAxis: { type: 'value', max: share ? 100 : null, axisLabel: { formatter: fmtY } },
    series: [...ss.map(s => few
      ? { name: s.name, type: 'bar', stack: 'all', data: s.data, barMaxWidth: 64, itemStyle: { color: s.color, borderColor: page, borderWidth: 1 } }
      : { name: s.name, type: 'line', stack: 'all', symbol: 'none', data: s.data, lineStyle: { width: 1, color: page }, areaStyle: { color: s.color, opacity: 0.9 }, itemStyle: { color: s.color }, triggerLineEvent: true }),
    ...(share ? [few
      ? { name: 'Everyone else', type: 'bar', stack: 'all', data: norm(rest), barMaxWidth: 64, itemStyle: { color: other }, silent: true }
      : { name: 'Everyone else', type: 'line', stack: 'all', symbol: 'none', data: norm(rest), lineStyle: { width: 1, color: page }, areaStyle: { color: other, opacity: 0.5 }, itemStyle: { color: other }, silent: true }] : [])],
  }, { click: (p) => { const s = ss[p.seriesIndex]; if (s && s.key != null) tapGate(`taste:${s.key}`, p, () => act.open('artist', s.key)); } });
  tasteTable(ss, list, g, fmtTip, fmtY, share, total, rest, u, v);
}

function tasteTable(ss, list, g, fmtTip, fmtY, share, total, rest, u, v) {
  act.setTable('taste', () => ({
    columns: [g === 'day' ? 'Day' : g === 'week' ? 'Week' : 'Month', ...ss.map(s => s.name), 'Everyone else'],
    rows: list.map((x, k) => [{ text: x.label, onClick: () => act.setRange(Math.max(x.a, v.minDay), Math.min(x.b, v.maxDay)), title: 'Zoom to this period' },
      ...ss.map(s => fmtTip(s.data[k] ?? 0)), share ? fmtY(total[k] ? (rest[k] / total[k]) * 100 : 0) : fmtTip(rest[k] / u.div)]),
  }));
}

// Small multiples: one small timeline per top artist, all on the same scale (the largest bar of any of them), so the
// shapes compare honestly; each is named above its bars and drawn in its own colour.
function multiples(host, top, ser, total, list, g) {
  const v = S.v, ad = v.dims.artist, plays = isPlays();
  let max = 0; for (const s of ser) for (const x of s) if (x > max) max = x;
  const u = unitFor(plays ? 0 : max), fmt = (x) => (plays ? `${fmtInt(x)} plays` : u.fmt(x / u.div));
  const cells = top.map((k, i) => {
    const sum = ser[i].reduce((x, y) => x + y, 0);
    const cell = el('div', { class: 'mcell' }), head = el('p', { class: 'mhead' });
    const b = el('button', { type: 'button', class: 'link', 'data-fk': `multi:${k}` }, ad.name(k));
    b.onclick = () => act.open('artist', k);
    head.append(el('span', { class: `sw${slotOf(k) ? ` c${slotOf(k)}` : ''}`, 'aria-hidden': 'true' }), b, el('span', { class: 'mval' }, plays ? `${fmtInt(sum)} plays` : fmtDuration(sum)));
    const tl = el('div', { class: 'tl-host sm', id: `multi-${i}` });
    cell.append(head, tl);
    return [cell, tl, k, i];
  });
  host.replaceChildren(...cells.map(c => c[0]));
  for (const [, tl, k, i] of cells) {
    timeline(tl, {
      list, g, total: ser[i], part: ser[i], scale: 'own', slot: slotOf(k), partName: ad.name(k), key: false, max: max || 1, height: 84, label: `${ad.name(k)} by ${g}, on the same scale as the others`,
      fmt, bounds: S.span,
      tipLines: (j) => [[list[j].label], [plays ? fmtInt(ser[i][j]) : fmtDuration(ser[i][j]), plays ? playsLabel() : 'listened'], ...(total[j] > 0 ? [[pct(ser[i][j] / total[j]), 'of all listening']] : []), ['Drag across bars to pick a range, or click one to zoom']],
      onRange: (x, y) => act.setRange(x, y),
    });
  }
}
