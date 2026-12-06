// Listening over the selected range as bars, the way an explorer shows events over time. Drag across bars to set
// the page's time range (Back undoes it); click or press Enter on a bar to zoom to it. Totals are grey; the part
// that belongs to the open or hovered row is drawn over them in the series colour (same unit, one axis).
import { tip, tapGate } from './charts.js';
import { civil, MONTHS } from './data.js';
import { S, act, store } from './core.js';

const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); return e; };

// It redraws itself when its host changes width (the side panel opening, a window resize). bounds clamps a zoom to
// the range on show, since week buckets can run past it. slot colours the part as the entity's own colour.
// max fixes the scale (small multiples share one). Options for colour:
// - part, slot, partName: the highlighted entity's series. scale 'share' draws it over the grey totals (its share of
//   all listening); scale 'own' draws it alone, scaled to its own largest bar, so a small part is still readable.
//   One unit and one axis either way; the top label always says what the axis tops out at.
// - stack: [{ slot, name, vals }] bands drawn instead of the grey totals when nothing is highlighted (slot 0 is the
//   grey "everyone else" band). The bands sum to the totals.
// A key above the bars names every colour on show, so colour is never the only cue.
export function timeline(host, o) {
  const api = { o, setPart(p, slot, name) { o.part = p; if (slot !== undefined) o.slot = slot; if (name !== undefined) o.partName = name; api.draw(o.scale !== 'own' && !o.stack); } };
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
// On its own scale, a split leaves out the grey rest so the coloured bands fill the height.
const bandsOf = (o) => (o.scale === 'own' ? o.stack.filter(x => x.slot) : o.stack);
function keyOf(o) {
  const items = [], own = o.part && o.scale === 'own';
  if (o.part) {
    items.push([o.slot ? `c${o.slot}` : 'cx', o.partName || 'Highlighted']);
    if (!own) items.push(['ctot', 'All listening']);
    else items.push([null, 'on its own scale']);
  } else if (o.stack) {
    for (const x of bandsOf(o)) items.push([x.slot ? `c${x.slot}` : 'ctot', x.name]);
    if (o.scale === 'own' && o.stack.some(x => !x.slot)) items.push([null, `own scale, without ${o.stack.find(x => !x.slot).name.toLowerCase()}`]);
  }
  else items.push(['ctot', o.totalName || 'All listening']);
  const p = document.createElement('p');
  p.className = 'tl-key';
  for (const [cls, name] of items) {
    const it = document.createElement('span'); it.className = cls ? 'tl-ki' : 'tl-ki note';
    if (cls) { const sw = document.createElement('span'); sw.className = `sw ${cls}`; sw.setAttribute('aria-hidden', 'true'); it.append(sw); }
    const t = document.createElement('span'); t.className = 'tl-kn'; t.textContent = name; it.append(t);
    p.append(it);
  }
  return p;
}
function draw(host, o, api, partOnly) {
  if (partOnly && api.parts) {
    api.parts.replaceChildren(); api.parts.setAttribute('class', `tl-part${o.slot ? ` c${o.slot}` : ''}`);
    if (o.part) for (let i = 0; i < o.list.length; i++) { const b = api.rect(i, o.part[i]); if (b) api.parts.append(b); }
    if (o.key !== false) host.querySelector('.tl-key')?.replaceWith(keyOf(o));
    return;
  }
  const { list, g, total, part = null, fmt, tipLines, label, height = 112, bounds } = o;
  const own = !!part && o.scale === 'own', stack = !part && o.stack ? bandsOf(o) : null;
  const onRange = (x, y) => o.onRange(bounds ? Math.max(bounds[0], x) : x, bounds ? Math.min(bounds[1], y) : y);
  const W = Math.max(240, host.clientWidth || 600), AX = 20, TOP = 16, H = height, PH = H - AX - TOP;
  const n = list.length;
  let max = o.max || Math.max(1e-9, ...(own ? part : total));
  if (stack && !o.max && stack.length < o.stack.length) { max = 1e-9; for (let i = 0; i < n; i++) { let t = 0; for (const x of stack) t += x.vals[i]; if (t > max) max = t; } }
  const step = W / n, gap = step >= 6 ? 2 : step >= 3 ? 1 : 0, bw = Math.max(1, step - gap);
  const svg = sv('svg', { class: `tl${own ? ' own' : ''}`, width: W, height: H, viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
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
  if (stack) {
    // Bands from the bottom up, each in its own group so CSS colours it; a 1px gap of page colour between bands.
    const base = new Float64Array(n), groups = stack.map(x => sv('g', { class: `tl-band ${x.slot ? `c${x.slot}` : 'c9'}` }));
    for (let i = 0; i < n; i++) {
      let top = -1; stack.forEach((x, j) => { if (x.vals[i] > 0) top = j; });
      stack.forEach((x, j) => {
        const val = x.vals[i]; if (!(val > 0)) return;
        const y0 = TOP + PH - (base[i] / max) * PH, h = (val / max) * PH; base[i] += val;
        const hh = j === top ? Math.max(1, h) : Math.max(0.5, h - 1), xx = i * step + gap / 2;
        groups[j].append(sv('path', { d: j === top ? roundTop(xx, y0 - h, bw, Math.max(1, h), r) : `M${xx},${y0}V${y0 - hh}H${xx + bw}V${y0}Z` }));
      });
    }
    svg.append(...groups);
  } else if (!own) for (let i = 0; i < n; i++) { const b = rect(i, total[i]); if (b) bars.append(b); }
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
  if (o.key === false) host.replaceChildren(wrap); else host.replaceChildren(keyOf(o), wrap);
}
function roundTop(x, y, w, h, r) {
  r = Math.min(r, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// The controls above a timeline. Both are view settings kept between visits and shared by every page:
// "Colour by" (explorer pages only) splits the bars by the top artists or by platform when no row is highlighted;
// "Scale" says whether a highlighted row (or the coloured bands) fill the height on their own scale, or sit inside
// all listening as their share of it.
export function tlControls(id, { by = true } = {}) {
  const box = document.createElement('div'); box.className = 'tl-head';
  const seg = (name, key, opts, fk) => {
    const wrap = document.createElement('div'); wrap.className = 'tl-ctl';
    const lab = document.createElement('span'); lab.id = `${id}-${key}-l`; lab.textContent = name;
    const g = document.createElement('div'); g.className = 'seg sm'; g.setAttribute('role', 'group'); g.setAttribute('aria-labelledby', lab.id);
    for (const [v, l] of opts) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = l; b.dataset.v = v; b.dataset.fk = `${fk}:${v}`;
      b.setAttribute('aria-pressed', String(S[key] === v));
      b.onclick = () => { if (S[key] === v) return; S[key] = v; store.set(key, v); act.render({ quiet: true, keepPanel: true, fk: b.dataset.fk }); };
      g.append(b);
    }
    wrap.append(lab, g); return wrap;
  };
  if (by) box.append(seg('Colour by', 'tlBy', [['none', 'None'], ['artist', 'Artist'], ['platform', 'Platform']], `${id}:by`));
  box.append(seg('Scale', 'tlScale', [['own', 'Own'], ['share', 'Share of all']], `${id}:scale`));
  return box;
}
