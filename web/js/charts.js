// Small hand-written SVG/HTML charts. Labels always go in with textContent.
const NS = 'http://www.w3.org/2000/svg';
export const el = (tag, attrs = {}, text) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
const sv = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};

export const fmtInt = (x) => Math.round(x).toLocaleString('en-US');
export function compact(x) {
  const a = Math.abs(x);
  if (a >= 1e6) return `${+(x / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${+(x / 1e3).toFixed(0)}K`;
  if (a >= 1e3) return `${+(x / 1e3).toFixed(1)}K`;
  return fmtInt(x);
}
export function fmtDuration(ms) {
  const m = ms / 60000;
  if (m < 1) return `${Math.round(ms / 1000)}s`;
  if (m < 60) return `${Math.round(m)} min`;
  const h = m / 60;
  if (h < 100) return `${h.toFixed(1)} h`;
  return `${fmtInt(h)} h`;
}

// ---- tooltip (one shared) ----
let tipEl;
export function tip(evt, lines) {
  if (!tipEl) { tipEl = el('div', { class: 'tip', role: 'tooltip' }); document.body.append(tipEl); }
  if (!lines) { tipEl.style.display = 'none'; return; }
  tipEl.replaceChildren(...lines.map(([v, l], i) => {
    const row = el('div', { class: i === 0 && !l ? 'tip-h' : 'tip-r' });
    if (l) { row.append(el('b', {}, v), el('span', {}, l)); } else row.textContent = v;
    return row;
  }));
  tipEl.style.display = 'block';
  const r = tipEl.getBoundingClientRect();
  let x = evt.clientX + 14, y = evt.clientY + 14;
  if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = evt.clientY - r.height - 14;
  tipEl.style.left = `${Math.max(8, x)}px`; tipEl.style.top = `${Math.max(8, y)}px`;
}

function niceTicks(max, count = 4) {
  if (max <= 0) return [0];
  const raw = max / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(s => s * mag).find(s => s >= raw);
  const out = []; for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

// Bars along time, with a drag-to-select range. buckets: [{label, value, a, b}] (a..b = day range)
export function timeline(host, { buckets, fmt, tipLines, onRange, onPick, label }) {
  if (!buckets.length) { host.replaceChildren(el('p', { class: 'empty' }, 'No dates in this range.')); return; }
  const W = Math.max(320, host.clientWidth), H = 220, L = 44, R = 8, T = 12, B = 26;
  const pw = W - L - R, ph = H - T - B;
  const n = buckets.length;
  const max = Math.max(1, ...buckets.map(b => b.value));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': label || 'Listening over time' });
  for (const t of ticks) {
    const y = T + ph - (t / top) * ph;
    svg.append(sv('line', { x1: L, x2: W - R, y1: y, y2: y, class: t ? 'grid' : 'base' }));
    svg.append(sv('text', { x: L - 6, y: y + 4, class: 'tick', 'text-anchor': 'end' }, fmt(t)));
  }
  const slot = pw / Math.max(1, n), bw = Math.max(1, Math.min(24, slot - (slot > 4 ? 2 : slot > 2 ? 1 : 0)));
  const r = Math.min(4, bw / 2);
  let d = '';
  buckets.forEach((b, i) => {
    if (b.value <= 0) return;
    const h = Math.max(1, (b.value / top) * ph), x = L + i * slot + (slot - bw) / 2, y = T + ph - h;
    const rr = Math.min(r, h);
    d +=`M${x},${T + ph}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + bw - rr}Q${x + bw},${y} ${x + bw},${y + rr}V${T + ph}Z`;
  });
  svg.append(sv('path', { d, class: 'bar' }));
  // x labels: pick about 8 evenly spaced
  // x labels: majors (year starts, month starts) when they fit, else evenly spaced; never overlapping
  const room = 64;
  let cand = buckets.map((b, i) => i);
  const majors = cand.filter(i => buckets[i].major);
  if (majors.length >= 2) cand = majors;
  let last = -Infinity;
  for (const i of cand) {
    const x = L + i * slot + slot / 2;
    if (x - last < room || x > W - R - 20) continue;
    last = x;
    svg.append(sv('text', { x, y: H - 8, class: 'tick', 'text-anchor': 'middle' }, buckets[i].short || buckets[i].label));
  }
  const hl = sv('rect', { class: 'hover', y: T, height: ph, width: Math.max(slot, 2), x: -99 });
  const sel = sv('rect', { class: 'sel', y: T, height: ph, width: 0, x: -99 });
  svg.append(hl, sel);
  const hit = sv('rect', { x: L, y: T, width: pw, height: ph + B, fill: 'transparent', class: 'hit' });
  svg.append(hit);
  const at = (e) => { const p = svg.getBoundingClientRect(); return Math.min(n - 1, Math.max(0, Math.floor((e.clientX - p.left - L) / slot))); };
  let drag = null;
  hit.addEventListener('pointermove', (e) => {
    const i = at(e);
    hl.setAttribute('x', L + i * slot);
    if (drag != null) {
      const a = Math.min(drag, i), b = Math.max(drag, i);
      sel.setAttribute('x', L + a * slot); sel.setAttribute('width', (b - a + 1) * slot);
    }
    tip(e, tipLines(buckets[i]));
  });
  hit.addEventListener('pointerleave', () => { hl.setAttribute('x', -99); tip(null, null); });
  hit.addEventListener('pointerdown', (e) => { drag = at(e); hit.setPointerCapture(e.pointerId); });
  hit.addEventListener('pointerup', (e) => {
    if (drag == null) return;
    const i = at(e), a = Math.min(drag, i), b = Math.max(drag, i);
    drag = null; sel.setAttribute('width', 0); tip(null, null);
    if (a === b) onPick?.(buckets[a]); else onRange(buckets[a].a, buckets[b].b);
  });
  host.replaceChildren(svg);
}

// Sequential ramp (one hue, light -> dark in light mode; dim -> bright in dark mode).
const RAMP_L = ['#eef5fe', '#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
const RAMP_D = ['#1d2430', '#17304f', '#0f4a96', '#1757ac', '#2370cd', '#338ced', '#6aabf1', '#b6d5f8'];
const dark = () => document.documentElement.dataset.theme === 'dark';
export function rampColor(t) {
  const R = dark() ? RAMP_D : RAMP_L;
  if (!(t > 0)) return 'var(--cell-empty)';
  const i = Math.min(R.length - 1, Math.max(1, Math.round(Math.sqrt(t) * (R.length - 1))));
  return R[i];
}
export const inkOn = (t) => {
  const R = dark() ? RAMP_D : RAMP_L;
  const i = Math.round(Math.sqrt(Math.max(0, t)) * (R.length - 1));
  return dark() ? (i >= 6 ? '#0b0b0b' : '#efefef') : (i >= 4 ? '#ffffff' : '#191919');
};

// Grid heatmap: rows x cols of values, labels, click on a cell.
export function heatmap(host, { rows, cols, colNames, values, fmt, tipLines, onCell, onRow, onCol, cellW = 0, showValues = false, label }) {
  const max = Math.max(1, ...values.flat());
  const table = el('table', { class: 'heat' });
  const head = el('tr'); head.append(el('th'));
  const hdr = (text, cls, scope, fn, aria) => {
    const th = el('th', { class: cls, scope });
    if (fn) { const b = el('button', { type: 'button', class: 'hbtn', 'aria-label': aria }, text); b.onclick = fn; th.append(b); } else th.textContent = text;
    return th;
  };
  cols.forEach((c, j) => head.append(hdr(c, 'colh', 'col', onCol && (() => onCol(j)), `Filter by ${colNames ? colNames[j] : c}`)));
  const thead = el('thead'); thead.append(head); table.append(thead);
  const body = el('tbody'); table.append(body);
  rows.forEach((r, i) => {
    const tr = el('tr');
    tr.append(hdr(r, 'rowh', 'row', onRow && (() => onRow(i)), `Filter by ${r}`));
    cols.forEach((c, j) => {
      const v = values[i][j], t = v / max;
      const td = el('td', { tabindex: i === 0 && j === 0 ? 0 : -1, 'aria-label': tipLines(i, j).map(x => x.filter(Boolean).join(' ')).join(', ') });
      td.dataset.r = i; td.dataset.c = j;
      td.style.background = rampColor(t);
      if (cellW) td.style.minWidth = `${cellW}px`;
      if (showValues && v) { td.textContent = fmt(v); td.style.color = inkOn(t); }
      td.addEventListener('pointermove', (e) => tip(e, tipLines(i, j)));
      td.addEventListener('pointerleave', () => tip(null, null));
      td.addEventListener('focus', () => { const b = td.getBoundingClientRect(); tip({ clientX: b.right, clientY: b.bottom }, tipLines(i, j)); });
      td.addEventListener('blur', () => tip(null, null));
      if (onCell && v) { td.classList.add('click'); td.onclick = () => onCell(i, j); td.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onCell(i, j); } }; }
      tr.append(td);
    });
    body.append(tr);
  });
  // One tab stop per table; arrow keys move between cells.
  table.setAttribute('aria-label', label || 'Heatmap');
  table.addEventListener('keydown', (e) => {
    const td = e.target.closest('td'); if (!td) return;
    const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key]; if (!d) return;
    e.preventDefault();
    const r = Math.max(0, Math.min(rows.length - 1, +td.dataset.r + d[0])), c = Math.max(0, Math.min(cols.length - 1, +td.dataset.c + d[1]));
    const next = body.rows[r]?.cells[c + 1]; if (!next) return;
    td.tabIndex = -1; next.tabIndex = 0; next.focus();
  });
  host.replaceChildren(table);
}

// Ranked horizontal bars as an HTML list. items: [{key, name, sub, value, valueText, active}]
export function barList(host, { items, onPick, tipLines, empty = 'Nothing here for this selection.' }) {
  if (!items.length) { host.replaceChildren(el('p', { class: 'empty' }, empty)); return; }
  const max = Math.max(1, items[0].value);
  const ol = el('ol', { class: 'bars' });
  items.forEach((it, i) => {
    const li = el('li', { class: it.active ? 'on' : null });
    const btn = el('button', { type: 'button', 'aria-pressed': String(!!it.active), 'aria-label': `${it.name}${it.sub ? `, ${it.sub}` : ''}: ${it.valueText}. ${it.active ? 'Remove this filter' : 'Filter to this'}` });
    const rank = el('span', { class: 'rank' }, String(i + 1));
    const nm = el('span', { class: 'nm' });
    nm.append(el('span', { class: 'n1' }, it.name));
    if (it.sub) nm.append(el('span', { class: 'n2' }, it.sub));
    const val = el('span', { class: 'val' }, it.valueText);
    const track = el('span', { class: 'track' });
    const fill = el('span', { class: 'fill' }); fill.style.width = `${(it.value / max) * 100}%`;
    track.append(fill);
    btn.append(rank, nm, val, track);
    btn.onclick = (e) => onPick(it.key, e);
    if (tipLines) {
      btn.addEventListener('pointermove', (e) => tip(e, tipLines(it)));
      btn.addEventListener('pointerleave', () => tip(null, null));
    }
    li.append(btn); ol.append(li);
  });
  host.replaceChildren(ol);
}
