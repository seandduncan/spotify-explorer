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

const NF = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const fmtInt = (x) => NF.format(Math.round(x));
// Every formatter rounds first and then picks the unit, so a value never shows as the top of one unit ("60 s",
// "1000K", "100.0 h") when it is really the start of the next.
export function compact(x) {
  const a = Math.abs(x);
  if (a >= 999500) return `${+(x / 1e6).toFixed(a >= 9.95e6 ? 0 : 1)}M`;
  if (a >= 9999.5) return `${+(x / 1e3).toFixed(0)}K`;
  if (a >= 999.5) return `${+(x / 1e3).toFixed(1)}K`;
  return fmtInt(x);
}
export function fmtDuration(ms) {
  // Non-breaking space between number and unit, so "1.5 h" never splits across lines.
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}\u00a0s`;
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}\u00a0min`;
  const h1 = Math.round(ms / 3.6e5) / 10;
  if (h1 < 100) return `${h1.toFixed(1)}\u00a0h`;
  return `${fmtInt(ms / 3.6e6)}\u00a0h`;
}

// On touch, the first tap on a chart mark reads it (its tooltip shows) and a second tap on the same mark filters.
// A mouse click filters straight away. ev may be a DOM event or an ECharts click (whose native event is ev.event.event).
let lastTap = null;
export function tapGate(key, ev, fn) {
  const pe = ev?.event?.event || ev;
  const touch = !!pe && (pe.pointerType === 'touch' || pe.pointerType === 'pen' || String(pe.type || '').startsWith('touch'));
  if (touch && lastTap !== key) { lastTap = key; return; }
  lastTap = null; fn();
}

// ---- tooltip (one shared) ----
let tipEl;
export function tip(evt, lines) {
  if (!tipEl) { tipEl = el('div', { class: 'tip', role: 'tooltip' }); document.body.append(tipEl); }
  if (!lines) { tipEl.style.display = 'none'; return; }
  tipEl.replaceChildren(...lines.map(([v, l], i) => {
    const row = el('div', { class: i === 0 && !l ? 'tt-h' : 'tt-r' });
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

export function stepOf(t) { return t > 0 ? Math.min(7, Math.max(1, Math.ceil(Math.sqrt(t) * 7))) : 0; }
const inkClass = (step) => {
  const dark = document.documentElement.dataset.theme === 'dark';
  return dark ? (step >= 5 ? 'ink-d' : 'ink-l') : (step >= 4 ? 'ink-l' : 'ink-d');
};

// Grid heatmap: rows x cols of values, labels, click on a cell.
export function heatmap(host, { rows, cols, colNames, values, fmt, tipLines, onCell, onRow, onCol, showValues = false, label, cornerLabel }) {
  const fk = host.id;
  const max = Math.max(1, ...values.flat());
  const table = el('table', { class: 'heat' });
  const head = el('tr'); const corner = el('th', { scope: 'col' }); corner.append(el('span', { class: 'sr' }, cornerLabel || 'Row')); head.append(corner);
  const hdr = (text, cls, scope, fn, aria) => {
    const th = el('th', { class: cls, scope });
    if (fn) { const b = el('button', { type: 'button', class: 'hbtn', tabindex: -1, 'aria-label': aria, 'data-fk': `${fk}:${scope}:${text}` }, text); b.onclick = fn; th.append(b); } else th.textContent = text;
    return th;
  };
  cols.forEach((c, j) => { const th = hdr(c, 'colh', 'col', onCol && (() => onCol(j)), `Filter by ${colNames ? colNames[j] : c}`); if (!c && colNames) th.append(el('span', { class: 'sr' }, colNames[j])); head.append(th); });
  const thead = el('thead'); thead.append(head); table.append(thead);
  const body = el('tbody'); table.append(body);
  rows.forEach((r, i) => {
    const tr = el('tr');
    tr.append(hdr(r, 'rowh', 'row', onRow && (() => onRow(i)), `Filter by ${r}`));
    cols.forEach((c, j) => {
      const v = values[i][j], t = v / max;
      const td = el('td', { tabindex: i === 0 && j === 0 ? 0 : -1, 'data-fk': `${fk}:${i}:${j}` });
      td.dataset.r = i; td.dataset.c = j;
      const step = stepOf(t);
      td.className = `r${step}`;
      if (showValues && v) { td.textContent = fmt(v); td.classList.add(inkClass(step)); }
      td.addEventListener('pointermove', (e) => tip(e, tipLines(i, j)));
      td.addEventListener('pointerleave', () => tip(null, null));
      const readout = () => tipLines(i, j).map(x => x.filter(Boolean).join(' ')).join(', ');
      td.setAttribute('aria-label', `${rows[i]}, ${colNames ? colNames[j] : cols[j]}`);
      td.addEventListener('focus', () => { td.setAttribute('aria-label', readout()); const b = td.getBoundingClientRect(); tip({ clientX: b.right, clientY: b.bottom }, tipLines(i, j)); });
      td.addEventListener('blur', () => tip(null, null));
      if (onCell && v) { td.classList.add('click'); td.onclick = (e) => tapGate(`${fk}:${i}:${j}`, e, () => onCell(i, j)); td.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') tip(e, tipLines(i, j)); }); td.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onCell(i, j); } }; }
      tr.append(td);
    });
    body.append(tr);
  });
  // One tab stop per table; arrow keys move between cells.
  table.setAttribute('aria-label', label || 'Heatmap');
  // Arrows can also step onto the row and column names (row -1 / column -1), which filter by a whole row or column.
  const at = (r, c) => (r < 0 ? (c < 0 ? null : head.cells[c + 1]?.querySelector('button')) : c < 0 ? body.rows[r]?.cells[0]?.querySelector('button') : body.rows[r]?.cells[c + 1]);
  table.addEventListener('keydown', (e) => {
    const cur = e.target.closest('td, .hbtn'); if (!cur) return;
    const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key]; if (!d) return;
    e.preventDefault();
    let r0, c0;
    if (cur.tagName === 'TD') { r0 = +cur.dataset.r; c0 = +cur.dataset.c; }
    else { const th = cur.closest('th'); if (th.scope === 'col') { r0 = -1; c0 = th.cellIndex - 1; } else { r0 = th.parentElement.sectionRowIndex; c0 = -1; } }
    let r = Math.max(onCol ? -1 : 0, Math.min(rows.length - 1, r0 + d[0])), c = Math.max(onRow ? -1 : 0, Math.min(cols.length - 1, c0 + d[1]));
    if (r < 0 && c < 0) { r = r0; c = c0; }
    const next = at(r, c); if (!next || next === cur) return;
    table.querySelectorAll('[tabindex="0"]').forEach(x => { x.tabIndex = -1; });
    next.tabIndex = 0; next.focus();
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
    const btn = el('button', { type: 'button', 'data-fk': `${host.id}:${it.key}`, 'aria-pressed': String(!!it.active), 'aria-label': `${it.name}${it.sub ? `, ${it.sub}` : ''}: ${it.valueText}${it.note ? `, ${it.note}` : ''}. ${it.active ? 'Remove this filter' : 'Filter to this'}` });
    const rank = el('span', { class: 'rank' }, String(i + 1));
    const nm = el('span', { class: 'nm' });
    nm.append(el('span', { class: 'n1' }, it.name));
    if (it.sub) nm.append(el('span', { class: 'n2' }, it.sub));
    const val = el('span', { class: 'val' }, it.valueText);
    const spark = it.spark ? sparkline(it.spark) : null;
    const track = el('span', { class: 'track' });
    const fill = el('span', { class: 'fill' }); fill.style.width = `${(it.value / max) * 100}%`;
    track.append(fill);
    btn.append(...[rank, nm, spark, val, track].filter(Boolean));
    btn.onclick = (e) => onPick(it.key, e);
    if (tipLines) {
      btn.addEventListener('pointermove', (e) => tip(e, tipLines(it)));
      btn.addEventListener('pointerleave', () => tip(null, null));
      btn.addEventListener('focus', () => { if (!btn.matches(':focus-visible')) return; const b = btn.getBoundingClientRect(); tip({ clientX: b.right - 140, clientY: b.bottom - 4 }, tipLines(it)); });
      btn.addEventListener('blur', () => tip(null, null));
    }
    li.append(btn); ol.append(li);
  });
  host.replaceChildren(ol);
}

// Tiny trend line (one value per year). The peak year is marked.
export function sparkline(vals) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'spark'); svg.setAttribute('viewBox', '0 0 64 22'); svg.setAttribute('aria-hidden', 'true');
  if (!vals || vals.length < 2) return svg;
  const max = Math.max(1, ...vals), n = vals.length;
  const pts = vals.map((v, i) => [2 + (i * 60) / (n - 1), 20 - (v / max) * 18]);
  svg.append(sv('path', { d: pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('') }));
  let mi = 0; vals.forEach((v, i) => { if (v > vals[mi]) mi = i; });
  svg.append(sv('circle', { cx: pts[mi][0], cy: pts[mi][1], r: 2.5 }));
  return svg;
}

// Plain table from {columns, rows} for the "Show as a table" views.
export function dataTable(host, { columns, rows, text = [] }, fk = host.id) {
  const isNum = (i) => i > 0 && !text.includes(i);
  const t = el('table', { class: 'dtable' });
  const hr = el('tr'); columns.forEach((c, i) => hr.append(el('th', { scope: 'col', class: isNum(i) ? 'num' : null }, c)));
  const th = el('thead'); th.append(hr); t.append(th);
  const tb = el('tbody');
  for (const r of rows) {
    const tr = el('tr');
    r.forEach((x, i) => {
      const ri = tb.children.length;
      const td = el('td', { class: isNum(i) ? 'num' : null });
      if (x && typeof x === 'object') { const b = el('button', { type: 'button', class: 'tlink', title: x.title || null, 'aria-label': x.title ? `${x.text}: ${x.title}` : null, 'data-fk': `tbl:${fk}:${ri}:${i}` }, x.text); b.onclick = x.onClick; td.append(b); }
      else td.textContent = String(x);
      tr.append(td);
    });
    tb.append(tr);
  }
  t.append(tb); host.replaceChildren(t);
}
