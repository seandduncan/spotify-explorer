// The hero: every day of the selected range as a column, every hour as a row, coloured by how much you listened,
// with each column's total as a bar underneath. Drag across it to zoom into a date range. Hand-drawn on canvas
// because it is ~4,000 x 24 cells and has to redraw on every filter change.
import { civil, MONTHS, fmtDay, hourName } from './data.js';

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function lut() {
  const stops = Array.from({ length: 8 }, (_, i) => hexToRgb(css(`--ramp-${i}`) || '#000000'));
  const out = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(t)), f = t - k;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = stops[k][c] + (stops[k + 1][c] - stops[k][c]) * f;
  }
  return out;
}

export function spectrogram(host, { v, idx, a, b, metric, thr, fmtValue, onRange, onHour, tipLines, tip, announce }) {
  const W = Math.max(300, host.clientWidth);
  const narrow = W < 640;
  const L = narrow ? 34 : 46, R = 6, rowH = narrow ? 6 : 8, H1 = rowH * 24, GAP = 8, H2 = narrow ? 40 : 56, AX = 22;
  const H = H1 + GAP + H2 + AX;
  const pw = W - L - R;
  const days = b - a + 1;
  const ncol = Math.max(1, Math.min(days, Math.floor(pw)));
  const colOf = (d) => Math.floor(((d - a) * ncol) / days);
  const colDays = (c) => [a + Math.ceil((c * days) / ncol), a + Math.ceil(((c + 1) * days) / ncol) - 1];
  // aggregate
  const cell = new Float64Array(ncol * 24), tot = new Float64Array(ncol), cellMs = new Float64Array(ncol * 24), cellPl = new Uint32Array(ncol * 24);
  const plays = metric === 'plays';
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], d = v.day[i];
    if (d < a || d > b) continue;
    const c = colOf(d), k = c * 24 + v.hour[i], m = v.ms[i];
    cellMs[k] += m; if (m >= thr) cellPl[k]++;
  }
  for (let k = 0; k < cell.length; k++) { cell[k] = plays ? cellPl[k] : cellMs[k]; tot[(k / 24) | 0] += cell[k]; }
  // scale: square root, capped at the 99th percentile of non-empty cells so one marathon day doesn't wash everything out
  const nz = []; for (const x of cell) if (x > 0) nz.push(x);
  nz.sort((x, y) => x - y);
  const cap = nz.length ? nz[Math.min(nz.length - 1, Math.floor(nz.length * 0.99))] : 1;
  const totMax = Math.max(1, ...tot);

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const wrap = document.createElement('div'); wrap.className = 'spec';
  const cv = document.createElement('canvas');
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  cv.style.width = `${W}px`; cv.style.height = `${H}px`;
  cv.tabIndex = 0;
  cv.setAttribute('role', 'img');
  cv.setAttribute('aria-label', `Listening by day and hour, ${fmtDay(a)} to ${fmtDay(b)}. Use the left and right arrow keys to move through the days, and Enter to zoom in.`);
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);

  // heat raster drawn at native resolution then scaled up without smoothing
  const img = new ImageData(ncol, 24), L8 = lut(), empty = hexToRgb(css('--spec-empty') || '#000000');
  for (let c = 0; c < ncol; c++) for (let h = 0; h < 24; h++) {
    const x = cell[c * 24 + h], o = (h * ncol + c) * 4;
    if (x <= 0) { img.data[o] = empty[0]; img.data[o + 1] = empty[1]; img.data[o + 2] = empty[2]; }
    else { const t = Math.min(255, Math.max(20, Math.round(Math.sqrt(Math.min(1, x / cap)) * 255))); img.data[o] = L8[t * 3]; img.data[o + 1] = L8[t * 3 + 1]; img.data[o + 2] = L8[t * 3 + 2]; }
    img.data[o + 3] = 255;
  }
  const off = document.createElement('canvas'); off.width = ncol; off.height = 24; off.getContext('2d').putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, L, 0, pw, H1);

  const ink2 = css('--ink-2'), grid = css('--line'), bar = css('--series'), font = css('--font-num') || 'sans-serif';
  ctx.font = `500 11px ${font}`;
  ctx.fillStyle = ink2; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (const h of [0, 6, 12, 18]) ctx.fillText(hourName(h).replace(' ', '').toLowerCase(), L - 6, h * rowH + rowH / 2);
  // totals strip
  const y0 = H1 + GAP + H2;
  ctx.strokeStyle = grid; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(L, y0 + 0.5); ctx.lineTo(L + pw, y0 + 0.5); ctx.stroke();
  ctx.fillStyle = bar;
  const cw = pw / ncol;
  for (let c = 0; c < ncol; c++) {
    if (!tot[c]) continue;
    const h = Math.max(1, (tot[c] / totMax) * (H2 - 4));
    const x = L + c * cw, w = Math.max(1, cw - (cw > 4 ? 1 : 0));
    ctx.fillRect(x, y0 - h, w, h);
  }
  ctx.fillStyle = ink2; ctx.textAlign = 'right'; ctx.textBaseline = 'top';
  ctx.fillText(fmtValue(totMax), L - 6, H1 + GAP);
  // x labels: years, else months, else days; never overlapping
  const ticks = [];
  for (let d = a; d <= b; d++) {
    const cd = civil(d);
    if (days > 1000 ? cd.m === 1 && cd.d === 1 : days > 70 ? cd.d === 1 : true) ticks.push([d, days > 1000 ? String(cd.y) : days > 70 ? (cd.m === 1 ? `${MONTHS[0]} ${cd.y}` : MONTHS[cd.m - 1]) : `${MONTHS[cd.m - 1]} ${cd.d}`]);
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  let last = -Infinity;
  for (const [d, label] of ticks) {
    const x = L + ((d - a) / days) * pw;
    const w = ctx.measureText(label).width;
    if (x - last < 12 || x + w > W) continue;
    ctx.strokeStyle = grid; ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, y0); ctx.lineTo(Math.round(x) + 0.5, y0 + 5); ctx.stroke();
    ctx.fillStyle = ink2; ctx.fillText(label, x + 3, H - 6);
    last = x + w;
  }

  // interaction layer
  const sel = document.createElement('div'); sel.className = 'spec-sel';
  const cur = document.createElement('div'); cur.className = 'spec-cur';
  wrap.append(cv, sel, cur);
  const colAt = (e) => { const r = cv.getBoundingClientRect(); return Math.min(ncol - 1, Math.max(0, Math.floor(((e.clientX - r.left - L) / pw) * ncol))); };
  const rowAt = (e) => { const r = cv.getBoundingClientRect(); const y = e.clientY - r.top; return y < H1 ? Math.min(23, Math.max(0, Math.floor(y / rowH))) : -1; };
  const place = (el, c0, c1) => { el.style.left = `${L + c0 * cw}px`; el.style.width = `${Math.max(2, (c1 - c0 + 1) * cw)}px`; el.style.display = 'block'; };
  const info = (c, h) => {
    const [d0, d1] = colDays(c);
    const range = d0 === d1 ? fmtDay(d0) : `${fmtDay(d0)} – ${fmtDay(d1)}`;
    if (h < 0) {
      let ms = 0, pl = 0; for (let k = 0; k < 24; k++) { ms += cellMs[c * 24 + k]; pl += cellPl[c * 24 + k]; }
      return tipLines(range, ms, pl);
    }
    return tipLines(`${range}, ${hourName(h)}`, cellMs[c * 24 + h], cellPl[c * 24 + h]);
  };
  let drag = null, moved = false;
  cv.addEventListener('pointermove', (e) => {
    const c = colAt(e);
    if (drag != null) { if (c !== drag) moved = true; place(sel, Math.min(drag, c), Math.max(drag, c)); }
    place(cur, c, c);
    tip(e, info(c, rowAt(e)));
  });
  cv.addEventListener('pointerleave', () => { cur.style.display = 'none'; tip(null, null); });
  cv.addEventListener('pointerdown', (e) => {
    const r = cv.getBoundingClientRect();
    if (e.clientX - r.left < L) { const h = rowAt(e); if (h >= 0) onHour(h); return; }
    drag = colAt(e); moved = false; cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointerup', (e) => {
    if (drag == null) return;
    const c = colAt(e), c0 = Math.min(drag, c), c1 = Math.max(drag, c);
    drag = null; sel.style.display = 'none'; tip(null, null);
    const x = colDays(c0)[0], y = colDays(c1)[1];
    if (moved || x !== y) onRange(x, y);
  });
  // keyboard
  let kc = ncol - 1;
  cv.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      kc = Math.max(0, Math.min(ncol - 1, kc + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)));
      place(cur, kc, kc);
      const lines = info(kc, -1);
      announce(lines.map(l => l.filter(Boolean).join(' ')).join(', '));
      const r = cv.getBoundingClientRect();
      tip({ clientX: r.left + L + (kc + 0.5) * cw, clientY: r.top + H1 }, lines);
    } else if (e.key === 'Enter') {
      const [x, y] = colDays(kc); if (x !== y) onRange(x, y);
    } else if (e.key === 'Escape') { cur.style.display = 'none'; tip(null, null); }
  });
  cv.addEventListener('blur', () => { cur.style.display = 'none'; tip(null, null); });
  host.replaceChildren(wrap);
  // table view data
  return {
    columns: ['Dates', 'Total', ...Array.from({ length: 24 }, (_, h) => hourName(h))],
    rows: Array.from({ length: ncol }, (_, c) => { const [d0, d1] = colDays(c); return [d0 === d1 ? fmtDay(d0) : `${fmtDay(d0)} – ${fmtDay(d1)}`, fmtValue(tot[c]), ...Array.from({ length: 24 }, (_, h) => fmtValue(cell[c * 24 + h]))]; }),
  };
}
