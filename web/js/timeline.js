// Listening over the selected range as bars, the way an explorer shows events over time. Drag across bars to set
// the page's time range (Back undoes it); click or press Enter on a bar to zoom to it. Totals are grey; the part
// that belongs to the open or hovered row is drawn over them in the series colour (same unit, one axis).
import { tip, tapGate } from './charts.js';
import { civil, MONTHS } from './data.js';

const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); return e; };

// It redraws itself when its host changes width (the side panel opening, a window resize). bounds clamps a zoom to
// the range on show, since week buckets can run past it. slot colours the part as the entity's own colour.
export function timeline(host, o) {
  const api = { o, setPart(p, slot) { o.part = p; if (slot !== undefined) o.slot = slot; api.draw(true); } };
  api.draw = (partOnly) => draw(host, o, api, partOnly);
  draw(host, o, api);
  host._tlro?.disconnect();
  let lastW = host.clientWidth;
  const ro = host._tlro = new ResizeObserver(() => {
    if (!host.isConnected) { ro.disconnect(); return; }
    const w = host.clientWidth; if (!w || Math.abs(w - lastW) < 2) return;
    lastW = w; const had = host.contains(document.activeElement);
    draw(host, o, api); if (had) host.querySelector('.tl-wrap')?.focus({ preventScroll: true });
  });
  ro.observe(host);
  return api;
}
function draw(host, o, api, partOnly) {
  if (partOnly && api.parts) { api.parts.replaceChildren(); api.parts.setAttribute('class', `tl-part${o.slot ? ` c${o.slot}` : ''}`); if (o.part) for (let i = 0; i < o.list.length; i++) { const b = api.rect(i, o.part[i]); if (b) api.parts.append(b); } return; }
  const { list, g, total, part = null, fmt, tipLines, label, height = 112, bounds } = o;
  const onRange = (x, y) => o.onRange(bounds ? Math.max(bounds[0], x) : x, bounds ? Math.min(bounds[1], y) : y);
  const W = Math.max(240, host.clientWidth || 600), AX = 20, TOP = 16, H = height, PH = H - AX - TOP;
  const n = list.length, max = Math.max(1e-9, ...total);
  const step = W / n, gap = step >= 6 ? 2 : step >= 3 ? 1 : 0, bw = Math.max(1, step - gap);
  const svg = sv('svg', { class: 'tl', width: W, height: H, viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
  const grid = sv('line', { x1: 0, x2: W, y1: TOP, y2: TOP, class: 'tl-grid' }); svg.append(grid);
  const maxT = sv('text', { x: 0, y: TOP - 4, class: 'tl-max' }); maxT.textContent = fmt(max); svg.append(maxT);
  svg.append(sv('line', { x1: 0, x2: W, y1: TOP + PH + 0.5, y2: TOP + PH + 0.5, class: 'tl-base' }));
  const bars = sv('g', { class: 'tl-tot' }), parts = sv('g', { class: `tl-part${o.slot ? ` c${o.slot}` : ''}` });
  const r = Math.min(2, bw / 2);
  const rect = (i, val, cls) => {
    if (!(val > 0)) return null;
    const h = Math.max(1, (val / max) * PH), x = i * step + gap / 2;
    return sv('path', { d: roundTop(x, TOP + PH - h, bw, h, r), class: cls });
  };
  api.rect = rect; api.parts = parts;
  for (let i = 0; i < n; i++) { const b = rect(i, total[i]); if (b) bars.append(b); }
  if (part) for (let i = 0; i < n; i++) { const b = rect(i, part[i]); if (b) parts.append(b); }
  svg.append(bars, parts);
  // time axis: labels where a year (or month) starts, spaced at least 44px apart
  let lastX = -1e9;
  for (let i = 0; i < n; i++) {
    const c = civil(list[i].a), first = g === 'month' ? c.m === 1 : g === 'week' ? c.d <= 7 && (c.m === 1 || n <= 80) : g === 'year' ? true : c.d === 1 || i === 0;
    if (!first) continue;
    const x = i * step + gap / 2;
    if (x - lastX < 44 || x > W - 24) continue;
    lastX = x;
    const t = sv('text', { x, y: H - 4, class: 'tl-ax' });
    t.textContent = g === 'month' || g === 'year' || (g === 'week' && c.m === 1) ? String(c.y) : g === 'week' ? MONTHS[c.m - 1] : c.d === 1 ? MONTHS[c.m - 1] : `${MONTHS[c.m - 1]} ${c.d}`;
    svg.append(t, sv('line', { x1: x, x2: x, y1: TOP + PH, y2: TOP + PH + 4, class: 'tl-tick' }));
  }
  const sel = sv('rect', { class: 'tl-sel', y: TOP, height: PH, x: 0, width: 0, visibility: 'hidden' });
  const cur = sv('rect', { class: 'tl-cur', y: TOP, height: PH, x: 0, width: bw, visibility: 'hidden' });
  svg.append(sel, cur);

  const wrap = document.createElement('div');
  wrap.className = 'tl-wrap';
  wrap.tabIndex = 0;
  wrap.dataset.fk = `${host.id}:tl`;
  wrap.setAttribute('role', 'slider');
  wrap.setAttribute('aria-roledescription', 'timeline');
  wrap.setAttribute('aria-label', `${label}. Left and right arrows read each bar; Enter zooms to it.`);
  wrap.setAttribute('aria-valuemin', '1'); wrap.setAttribute('aria-valuemax', String(n)); wrap.setAttribute('aria-valuenow', String(n)); wrap.setAttribute('aria-valuetext', `${n} bars, ${list[0]?.label || ''} to ${list[n - 1]?.label || ''}`);
  wrap.append(svg);
  const at = (e) => Math.max(0, Math.min(n - 1, Math.floor((e.clientX - svg.getBoundingClientRect().left) / step)));
  const show = (i, e) => {
    cur.setAttribute('x', String(i * step + gap / 2)); cur.setAttribute('visibility', 'visible');
    if (e) tip(e, tipLines(i));
  };
  let down = null, ki = -1;
  wrap.addEventListener('pointerdown', (e) => { if (e.button) return; down = { i: at(e), x: e.clientX, id: e.pointerId, type: e.pointerType }; });
  wrap.addEventListener('pointermove', (e) => {
    const i = at(e); show(i, e);
    if (down && Math.abs(e.clientX - down.x) > 6) {
      if (!wrap.hasPointerCapture(down.id)) try { wrap.setPointerCapture(down.id); } catch { /* gone */ }
      const lo = Math.min(down.i, i), hi = Math.max(down.i, i);
      sel.setAttribute('x', String(lo * step)); sel.setAttribute('width', String((hi - lo + 1) * step)); sel.setAttribute('visibility', 'visible');
      down.moved = true;
    }
  });
  wrap.addEventListener('pointerup', (e) => {
    if (!down) return;
    const d = down; down = null; const i = at(e);
    sel.setAttribute('visibility', 'hidden');
    if (d.moved) { const lo = Math.min(d.i, i), hi = Math.max(d.i, i); tip(null, null); onRange(list[lo].a, list[hi].b); return; }
    if (!(total[i] > 0)) return;
    tapGate(`tl:${host.id}:${i}`, e, () => { tip(null, null); onRange(list[i].a, list[i].b); });
  });
  wrap.addEventListener('pointercancel', () => { down = null; sel.setAttribute('visibility', 'hidden'); });
  wrap.addEventListener('pointerleave', () => { if (!down) { cur.setAttribute('visibility', 'hidden'); tip(null, null); } });
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      ki = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : Math.max(0, Math.min(n - 1, (ki < 0 ? (e.key === 'ArrowLeft' ? n : -1) : ki) + (e.key === 'ArrowRight' ? 1 : -1)));
      const b = svg.getBoundingClientRect();
      show(ki, { clientX: b.left + ki * step + bw, clientY: b.top + TOP + 8 });
      const lines = tipLines(ki);
      wrap.setAttribute('aria-valuenow', String(ki + 1));
      wrap.setAttribute('aria-valuetext', lines.filter(x => !/^(Drag|Click)/.test(x[0] || '')).map(x => x.filter(Boolean).join(' ')).join(', '));
    } else if (e.key === 'Enter' && ki >= 0) { e.preventDefault(); tip(null, null); onRange(list[ki].a, list[ki].b); }
    else if (e.key === 'Escape' && (ki >= 0 || down)) { e.stopPropagation(); down = null; sel.setAttribute('visibility', 'hidden'); cur.setAttribute('visibility', 'hidden'); tip(null, null); ki = -1; }
  });
  wrap.addEventListener('blur', () => { cur.setAttribute('visibility', 'hidden'); tip(null, null); ki = -1; });
  host.replaceChildren(wrap);
}
function roundTop(x, y, w, h, r) {
  r = Math.min(r, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
