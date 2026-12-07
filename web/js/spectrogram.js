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

export function spectrogram(host, { v, idx, a, b, metric, thr, fmtValue, onRange, onHour, tipLines, tip, announce, onLayout }) {
  const W = Math.max(240, host.clientWidth);
  const narrow = W < 640;
  const L = narrow ? 34 : 46, R = 6, rowH = narrow ? 6 : 8, H1 = rowH * 24, GAP = 8, H2 = narrow ? 40 : 56, AX = 22;
  const H = H1 + GAP + H2 + AX;
  const days = b - a + 1;
  // Short ranges get columns at most 40px wide, so one day reads as a day rather than a wall of stripes.
  // Every column holds the same whole number of days, so the day totals underneath compare fairly.
  const maxPw = W - L - R, per = Math.max(1, Math.ceil(days / maxPw)), ncol = Math.ceil(days / per);
  const pw = Math.min(maxPw, ncol * 40);
  const colOf = (d) => Math.floor((d - a) / per);
  const colDays = (c) => [a + c * per, Math.min(b, a + c * per + per - 1)];
  // aggregate
  const cell = new Float64Array(ncol * 24), tot = new Float64Array(ncol), cellMs = new Float64Array(ncol * 24), cellPl = new Uint32Array(ncol * 24);
  const plays = metric === 'plays';
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], d = v.day[i];
    if (d < a || d > b) continue;
    const c = colOf(d), k = c * 24 + v.hour[i], m = v.ms[i];
    cellMs[k] += m; if (m >= thr) cellPl[k]++;
  }
  // The last column can cover fewer days than the others: its shades and bar are drawn as if it were a full column
  // (scaled by per / its days), so it doesn't look like a slump. Tooltips and the table give its real numbers.
  const fill = (c) => per / (colDays(c)[1] - colDays(c)[0] + 1);
  const raw = new Float64Array(ncol);
  for (let k = 0; k < cell.length; k++) { const c = (k / 24) | 0, x = plays ? cellPl[k] : cellMs[k]; raw[c] += x; cell[k] = x * fill(c); tot[c] += cell[k]; }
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
  cv.tabIndex = 0; cv.dataset.fk = 'spectrogram';
  cv.setAttribute('role', 'application');
  cv.setAttribute('aria-roledescription', 'day by hour chart');
  const perCol = per;
  cv.setAttribute('aria-label', `Listening by day and hour, ${fmtDay(a)} to ${fmtDay(b)}${perCol > 1 ? `, ${perCol} days per column` : ''}. Left and right arrows move through the days, up and down through the hours, Shift with an arrow selects a range, Home and End jump to the ends, Enter zooms in, H filters by the selected hour.`);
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
  ctx.font = `500 12px ${font}`;
  ctx.fillStyle = ink2; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (const h of [0, 6, 12, 18]) { ctx.textBaseline = h ? 'middle' : 'top'; ctx.fillText(hourName(h).replace(' ', '').toLowerCase(), L - 6, h ? h * rowH + rowH / 2 : 0); }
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
    const x = L + ((d - a) / (ncol * per)) * pw;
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
  let drag = null, moved = false, x0 = 0;
  cv.addEventListener('pointermove', (e) => {
    const c = colAt(e);
    if (drag != null) { if (Math.abs(e.clientX - x0) >= 8) moved = true; if (moved) place(sel, Math.min(drag, c), Math.max(drag, c)); }
    place(cur, c, c);
    tip(e, info(c, rowAt(e)));
  });
  // On touch the finger lifting fires pointerleave right after pointerup; keep the reading until the next tap or scroll.
  cv.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'mouse') return; cur.style.display = 'none'; tip(null, null); });
  cv.addEventListener('pointerdown', (e) => {
    const r = cv.getBoundingClientRect();
    if (e.clientX - r.left < L) { // hour labels: a mouse click filters by the hour, a tap only reads it
      const h = rowAt(e); if (h < 0) return;
      if (e.pointerType === 'mouse') onHour(h);
      else { let ms = 0, pl = 0; for (let c = 0; c < ncol; c++) { ms += cellMs[c * 24 + h]; pl += cellPl[c * 24 + h]; } tip(e, tipLines(`${hourName(h)}, all days shown`, ms, pl)); }
      return;
    }
    drag = colAt(e); moved = false; x0 = e.clientX; cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointerup', (e) => {
    if (drag == null) return;
    const c = colAt(e), c0 = Math.min(drag, c), c1 = Math.max(drag, c);
    drag = null; sel.style.display = 'none';
    if (!moved) { place(cur, c, c); tip(e, info(c, rowAt(e))); return; } // a tap or click only reads the value
    tip(null, null);
    onRange(colDays(c0)[0], colDays(c1)[1]);
  });
  // keyboard: arrows move (Shift extends a selection), Up/Down pick the hour, Home/End/PageUp/PageDown jump, Enter zooms
  let kc = ncol - 1, kh = -1, anchor = null;
  const show = () => {
    if (anchor != null) place(sel, Math.min(anchor, kc), Math.max(anchor, kc)); else sel.style.display = 'none';
    place(cur, kc, kc);
    const lines = anchor != null && anchor !== kc
      ? (() => { const c0 = Math.min(anchor, kc), c1 = Math.max(anchor, kc); return [[`Selected ${fmtDay(colDays(c0)[0])} to ${fmtDay(colDays(c1)[1])}`], ['Press Enter to zoom in']]; })()
      : info(kc, kh);
    announce(lines.map(l => l.filter(Boolean).join(' ')).join(', '));
    const r = cv.getBoundingClientRect();
    tip({ clientX: r.left + L + (kc + 0.5) * cw, clientY: r.top + (kh < 0 ? H1 : kh * rowH + rowH) }, lines);
  };
  cv.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -30, PageDown: 30, Home: -1e9, End: 1e9 }[e.key];
    if (step != null) {
      e.preventDefault();
      if (e.shiftKey) { if (anchor == null) anchor = kc; } else anchor = null;
      kc = Math.max(0, Math.min(ncol - 1, kc + step));
      show();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault(); kh = Math.max(-1, Math.min(23, kh + (e.key === 'ArrowUp' ? -1 : 1))); show();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (anchor != null && anchor !== kc) onRange(colDays(Math.min(anchor, kc))[0], colDays(Math.max(anchor, kc))[1]);
      else { const [x, y] = colDays(kc); onRange(x, y); }
    } else if ((e.key === 'h' || e.key === 'H') && kh >= 0) {
      e.preventDefault(); onHour(kh);
    } else if (e.key === 'Escape') { anchor = null; sel.style.display = 'none'; cur.style.display = 'none'; tip(null, null); }
  });
  cv.addEventListener('focus', () => { if (!cv.matches(':focus-visible')) return; show(); });
  cv.addEventListener('blur', () => { cur.style.display = 'none'; tip(null, null); });
  host.replaceChildren(wrap);
  onLayout?.({ perCol: per, height: H, cap });
  // table view data, built only when someone opens it
  return () => ({
    columns: ['Dates', 'Total', ...Array.from({ length: 24 }, (_, h) => hourName(h))],
    rows: Array.from({ length: ncol }, (_, c) => { const [d0, d1] = colDays(c); return [d0 === d1 ? fmtDay(d0) : `${fmtDay(d0)} – ${fmtDay(d1)}`, fmtValue(raw[c]), ...Array.from({ length: 24 }, (_, h) => fmtValue(plays ? cellPl[c * 24 + h] : cellMs[c * 24 + h]))]; }),
  });
}
