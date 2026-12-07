// Wrapped against your history: paste a "Your Top Songs" playlist and compare it with your own plays (see wrapped.js).
import { S, act, $, isPlays, cssVar } from './core.js';
import { el, fmtInt, barList, tapGate } from './charts.js';
import { civil, daysFrom, parseIso } from './data.js';
import { parseList, matchList, rankings, compare, cutoffLabel } from './wrapped.js';
import { chart, tipHtml } from './viz.js';
import { tableView } from './overview.js';

export const wrappedPage = {
  mount(root) {
    const card = el('section', { class: 'card', 'aria-labelledby': 'h-wrapped' });
    const head = el('div', { class: 'chead' }); head.append(el('h2', { id: 'h-wrapped' }, 'Compare a Wrapped list with your plays'));
    const hint = el('p', { class: 'hint' }, 'Spotify doesn’t let other sites read Wrapped, so bring the list yourself. In the Spotify desktop app, open your “Your Top Songs” playlist for a year, select all the songs, copy, and paste them here. Typed lines like “Song - Artist” work too. The list stays in this tab. This page uses Wrapped’s own rules, so the time range and filters above don’t apply here.');
    const form = el('div', { class: 'wform' });
    const l1 = el('label', { class: 'field' }, 'Year '); l1.append(el('select', { id: 'wYear' }));
    const l2 = el('label', { class: 'field' }, 'Wrapped counted plays until '); l2.append(el('input', { type: 'date', id: 'wEnd' }));
    const l3 = el('label', { class: 'wpaste' }); l3.append(el('span', {}, 'Your Top Songs list, in playlist order'), el('textarea', { id: 'wPaste', rows: '6', spellcheck: 'false', placeholder: 'https://open.spotify.com/track/…\nhttps://open.spotify.com/track/…' }));
    const btns = el('div', { class: 'wbtns' }); btns.append(el('button', { type: 'button', class: 'btn primary', id: 'wGo' }, 'Compare'), el('button', { type: 'button', class: 'link', id: 'wClear' }, 'Clear'));
    form.append(l1, l2, l3, btns);
    const outEl = el('div', { id: 'wOut', class: 'hide' });
    const detail = el('div', { class: 'cols2 wide-left', id: 'wDetail' });
    const c1 = el('div'); c1.append(el('h3', {}, 'Where Wrapped put each song, and where your plays put it'), el('div', { id: 'wChart', class: 'chart-host' }), tableView('wrapped', 'Wrapped comparison table'));
    const c2 = el('div'); c2.append(el('h3', {}, 'Your most-played songs missing from this list'), el('div', { id: 'l-wmissing', class: 'list', tabindex: '-1' }), el('h3', { class: 'mt' }, 'Ranked much higher by Wrapped than by your plays'), el('div', { id: 'l-whigher', class: 'list', tabindex: '-1' }));
    detail.append(c1, c2);
    outEl.append(el('p', { id: 'wSummary', class: 'wsum' }), detail);
    card.append(head, hint, form, outEl);
    root.replaceChildren(card);
    if (S.w?.text) $('wPaste').value = S.w.text;
    wrappedControls();
  },
  update() { renderWrapped(); },
};

export function wrappedControls() {
  const v = S.v, sel = $('wYear');
  // Only years with music in them can be compared.
  const has = new Set(); const kind = v.dims.kind.col; for (let i = 0; i < v.n; i++) if (kind[i] === 0) has.add(v.year[i]);
  const years = []; for (let y = v.y1; y >= v.y0; y--) if (has.has(y)) years.push(y);
  // the year in scope when one is picked, else the latest full year
  const fy = S.f.from != null ? civil(S.f.from).y : null;
  if (!S.w) S.w = { year: fy != null && years.includes(fy) && (S.f.to == null || civil(S.f.to).y === fy) ? fy : years.find(y => y < v.y1 || civil(v.maxDay).m === 12) ?? years[0], list: null };
  sel.replaceChildren(...years.map(y => el('option', { value: y }, String(y))));
  sel.value = String(S.w.year);
  // The end date is kept for the session, so coming back to this page doesn't reset it.
  const setEnd = (keep) => { $('wEnd').value = keep && S.w.end ? S.w.end : `${S.w.year}-11-15`; $('wEnd').min = `${S.w.year}-10-01`; $('wEnd').max = `${S.w.year}-12-31`; S.w.end = $('wEnd').value; };
  setEnd(true);
  sel.onchange = () => { S.w.year = +sel.value; setEnd(); renderWrapped(); };
  $('wEnd').onchange = () => { if (!parseIso($('wEnd').value)) setEnd(); S.w.end = $('wEnd').value; renderWrapped(); };
  $('wGo').onclick = () => {
    const list = parseList($('wPaste').value);
    S.w.list = list.length ? list : null; S.w.text = $('wPaste').value;
    renderWrapped();
    if (!list.length) { act.say('Paste the songs of a Your Top Songs playlist first.'); $('wPaste').focus(); return; }
    $('wSummary').tabIndex = -1; $('wSummary').focus(); // focus reads it; no separate announcement
  };
  $('wClear').onclick = () => { $('wPaste').value = ''; S.w.list = null; S.w.text = ''; renderWrapped(); $('wPaste').focus(); };
}
function renderWrapped() {
  const v = S.v, out = $('wOut');
  if (!S.w) wrappedControls();
  if (!S.w.list) { out.classList.add('hide'); return; }
  out.classList.remove('hide');
  const y = S.w.year, end = parseIso($('wEnd').value) ?? daysFrom(y, 11, 15);
  const R = rankings(v, y, end, S.thr, S.metric);
  const m = matchList(S.ds, S.w.list), c = compare(m, R), N = m.length, F = c.found;
  const sd = v.dims.song, art = (s) => sd.sub(s), pl = (n, one, many) => `${fmtInt(n)} ${n === 1 ? one : many}`;
  const notFound = c.unmatched ? ` ${pl(c.unmatched, 'line was', 'lines were')} not found in your export${m.some(x => x.song < 0 && x.id) ? '; for a link that isn’t found, typing “Song - Artist” instead usually works' : ''}.` : '';
  const extra = S.w.list.extra ? ` Only the first 100 lines were read.` : '';
  const ok = R.wTotal > 0 && F > 0;
  $('wDetail').classList.toggle('hide', !ok);
  if (!R.wTotal) $('wSummary').textContent = `Your export has no music plays between Jan 1 and ${cutoffLabel(end)}, ${y}. Pick another year.`;
  else if (!F) $('wSummary').textContent = `None of the ${pl(N, 'line', 'lines')} matched a song in your export. Paste the track links from the playlist, or type one “Song - Artist” per line.${extra}`;
  else {
    const fullBy = isPlays() ? `plays of ${S.thr / 1000}s or more` : 'listening time';
    const agree = c.rho == null ? '' : c.rho > 0.7 ? ' The two orders agree closely.' : c.rho > 0.4 ? ' The two orders broadly agree.' : ' The two orders differ a lot.';
    const gap = c.medianGap == null || F < 2 ? '' : c.medianGap === 0 ? ' Most songs sit exactly where Wrapped put them.' : ` A typical song sits ${+c.medianGap.toFixed(1)} ${c.medianGap === 1 ? 'place' : 'places'} from where Wrapped put it.`;
    $('wSummary').textContent = `Wrapped ${y} listed ${pl(N, 'song', 'songs')}; ${F} ${F === 1 ? 'is' : 'are'} in your export${c.dupes ? ` (${pl(c.dupes, 'line repeats', 'lines repeat')} a song listed above it, counted once)` : ''}. `
      + `Applying Wrapped's rules to your plays (Jan 1 to ${cutoffLabel(end)}, 30 seconds or more, private sessions left out), ${c.inTop} of ${F === 1 ? 'it makes' : 'them make'} your own top ${F}.`
      + gap + agree + (c.unranked ? ` ${pl(c.unranked, 'song has', 'songs have')} no qualifying plays in that window.` : '')
      + ` Over the whole of ${y} by ${fullBy}, ${c.yTop} ${c.yTop === 1 ? 'is' : 'are'} in your top ${F}.` + notFound + extra;
  }
  if (!ok) return;
  // Rank against rank: on the diagonal means Wrapped agrees with your play counts.
  const cap = Math.ceil((F + 10) / 10) * 10, M = Math.ceil((N + 1) / 10) * 10;
  const once = new Set(), pts = m.filter(x => x.song >= 0 && !once.has(x.song) && once.add(x.song)).map(x => { const wr = R.wRank.get(x.song); return { value: [x.rank, wr && wr < cap ? wr : cap], song: x.song, beyond: !wr || wr >= cap, wr }; });
  const host = $('wChart');
  host.setAttribute('role', 'img'); host.setAttribute('aria-label', `Each song's Wrapped rank against its rank by your plays under Wrapped's rules, ${y}. The table below has the numbers.`);
  chart(host, {
    aria: { enabled: false },
    grid: { top: 16, left: 8, right: 16, bottom: 28, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p) => { const d = pts[p.dataIndex]; if (p.seriesIndex !== 1 || !d) return ''; const s = d.song;
      return tipHtml([[`${sd.name(s)} · ${art(s)}`], [`#${d.value[0]}`, 'in Wrapped'], [d.wr ? `#${d.wr}` : 'not ranked', `by your plays (${fmtInt(R.wPl[s])} by ${cutoffLabel(end)})`], [R.yRank.get(s) ? `#${R.yRank.get(s)}` : 'not ranked', `for the whole year by ${isPlays() ? 'plays' : 'time'}`]]); } },
    xAxis: { type: 'value', name: 'Wrapped rank', nameLocation: 'middle', nameGap: 26, min: 0, max: M, interval: 10, axisLabel: { formatter: (x) => (x >= 1 ? `#${x}` : '') } },
    yAxis: { type: 'value', name: 'Rank by your plays', nameLocation: 'middle', nameGap: 44, min: 0, max: cap, interval: 10, inverse: true, axisLabel: { formatter: (x) => (x === cap ? `${cap}+` : x >= 1 ? `#${x}` : '') } },
    series: [
      { type: 'line', data: [[0, 0], [Math.min(M, cap), Math.min(M, cap)]], symbol: 'none', silent: true, lineStyle: { color: cssVar('--axis'), type: 'dashed', width: 1 }, tooltip: { show: false },
        endLabel: { show: true, formatter: 'same rank', color: cssVar('--ink-2'), fontSize: 12 } },
      { type: 'scatter', data: pts.map(d => ({ value: d.value, itemStyle: d.beyond ? { color: 'transparent', borderColor: cssVar('--series'), borderWidth: 1.5 } : { color: cssVar('--series') } })), symbolSize: 9 },
    ],
  }, { click: (p) => { const d = pts[p.dataIndex]; if (p.seriesIndex === 1 && d) tapGate(`w:${d.song}`, p, () => act.open('song', d.song)); } });
  act.setTable('wrapped', () => ({
    columns: ['Wrapped', 'Song', 'Artist', `By your plays to ${cutoffLabel(end)}`, 'Plays', `Whole year by ${isPlays() ? 'plays' : 'time'}`],
    rows: m.map(x => x.song < 0 ? [`#${x.rank}`, x.id ? `Track link ${x.id}` : (x.text || x.line), '', 'not found', '', '']
      : [`#${x.rank}`, { text: sd.name(x.song), onClick: () => act.open('song', x.song), title: 'Filter by this song' }, art(x.song), R.wRank.get(x.song) ? `#${R.wRank.get(x.song)}` : '–', fmtInt(R.wPl[x.song]), R.yRank.get(x.song) ? `#${R.yRank.get(x.song)}` : '–']),
    text: [1, 2],
  }));
  const set = S.f.sets.song;
  barList($('l-wmissing'), {
    items: c.missing.slice(0, 8).map(s => ({ key: s, name: sd.name(s), sub: `${art(s)} · your #${R.wRank.get(s)}`, value: R.wPl[s], valueText: pl(R.wPl[s], 'play', 'plays'), ms: R.wMs[s], plays: R.wPl[s], active: !!set && set.has(s) })),
    onPick: (k) => act.open('song', k), empty: 'Every song you played most is on this list.',
    tipLines: (it) => [[`${it.name}`], [it.valueText, `from Jan 1 to ${cutoffLabel(end)}`], ['Click to open this song']],
  });
  barList($('l-whigher'), {
    items: c.higher.slice(0, 5).map(x => ({ key: x.song, name: sd.name(x.song), sub: `${art(x.song)} · Wrapped #${x.rank}, your ${x.yours ? `#${x.yours}` : 'plays: none'}`, value: R.wPl[x.song] || 0, valueText: pl(R.wPl[x.song] || 0, 'play', 'plays'), ms: R.wMs[x.song], plays: R.wPl[x.song], active: !!set && set.has(x.song) })),
    onPick: (k) => act.open('song', k), empty: 'No song is more than 4 places higher in Wrapped than in your plays.',
    tipLines: (it) => [[`${it.name}`], [it.valueText, `from Jan 1 to ${cutoffLabel(end)}`], ['Click to open this song']],
  });
}

