// Apache ECharts (vendored, web/vendor) set up to match the page: colours and type come from the CSS variables,
// so light and dark each get their own validated steps. Every tooltip is built with escaped text.
import * as echarts from '../vendor/echarts.esm.min.mjs';

export { echarts };
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
export const esc = (s) => echarts.format.encodeHTML(String(s ?? ''));
export const TEST = new URLSearchParams(location.search).has('test');

const charts = new Map();
let themeKey = '';

export function palette() {
  return Array.from({ length: 8 }, (_, i) => css(`--cat-${i + 1}`));
}
export function ramp() { return Array.from({ length: 8 }, (_, i) => css(`--ramp-${i}`)); }

function base() {
  const ink = css('--ink'), ink2 = css('--ink-2'), line = css('--line'), axis = css('--axis'), surface = css('--surface');
  const font = css('--font-num');
  return {
    animation: !TEST && !matchMedia('(prefers-reduced-motion: reduce)').matches,
    animationDuration: 300, animationDurationUpdate: 300,
    aria: { enabled: true },
    color: palette(),
    textStyle: { fontFamily: font, color: ink2, fontSize: 12 },
    grid: { left: 8, right: 12, top: 28, bottom: 8, containLabel: true },
    tooltip: {
      backgroundColor: surface, borderColor: line, borderWidth: 1, padding: [8, 10],
      textStyle: { color: ink, fontFamily: font, fontSize: 12 }, extraCssText: 'box-shadow: 0 10px 30px rgba(0,0,0,.35); border-radius: 10px; max-width: 340px; white-space: normal;',
      confine: true,
    },
    xAxis: { axisLine: { lineStyle: { color: axis } }, axisTick: { lineStyle: { color: axis } }, axisLabel: { color: ink2 }, splitLine: { lineStyle: { color: line } } },
    yAxis: { axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: ink2 }, splitLine: { lineStyle: { color: line } } },
    legend: { textStyle: { color: ink2, fontFamily: font }, inactiveColor: css('--ink-3'), icon: 'roundRect', itemWidth: 12, itemHeight: 8, itemGap: 14 },
  };
}

// Merge chart-specific options over the shared base (axes may be arrays).
function merge(opt) {
  const b = base();
  const out = { ...b, ...opt };
  // Axes and legends come from the base only when the chart has them (a treemap or calendar has neither).
  for (const k of ['xAxis', 'yAxis', 'legend']) if (!opt[k]) delete out[k];
  for (const k of ['xAxis', 'yAxis']) {
    if (!opt[k]) continue;
    const m = (x) => ({ ...b[k], ...x, axisLabel: { ...b[k].axisLabel, ...(x.axisLabel || {}) }, axisLine: { ...b[k].axisLine, ...(x.axisLine || {}) }, splitLine: { ...b[k].splitLine, ...(x.splitLine || {}) } });
    out[k] = Array.isArray(opt[k]) ? opt[k].map(m) : m(opt[k]);
  }
  if (opt.tooltip) out.tooltip = { ...b.tooltip, ...opt.tooltip };
  if (opt.legend) out.legend = { ...b.legend, ...opt.legend, textStyle: { ...b.legend.textStyle, ...(opt.legend.textStyle || {}) } };
  return out;
}

export function chart(host, opt, events = {}) {
  const key = document.documentElement.dataset.theme;
  if (key !== themeKey) { for (const c of charts.values()) c.dispose(); charts.clear(); themeKey = key; }
  sweep();
  let c = charts.get(host);
  if (!c || c.isDisposed()) { c = echarts.init(host, null, { renderer: 'canvas' }); charts.set(host, c); }
  c.off('click'); c.off('datazoom'); c.off('legendselectchanged');
  if (Math.abs(c.getWidth() - host.clientWidth) > 1 || Math.abs(c.getHeight() - host.clientHeight) > 1) c.resize();
  c.setOption(merge(opt), { notMerge: true });
  for (const [ev, fn] of Object.entries(events)) c.on(ev, fn);
  return c;
}
// Pages and the side panel rebuild their chart hosts: dispose the charts whose host has left the page.
function sweep() { for (const [h, c] of charts) if (!h.isConnected) { c.dispose(); charts.delete(h); } }
export function resizeAll() {
  sweep();
  for (const [h, c] of charts) if (!c.isDisposed() && (Math.abs(c.getWidth() - h.clientWidth) > 1 || Math.abs(c.getHeight() - h.clientHeight) > 1)) c.resize();
}
export const chartCount = () => charts.size;

// Tooltip body: [[title], [value, label], ...] -> escaped HTML (values lead, labels follow). Classes only, no inline
// styles, so the page's Content Security Policy can forbid inline styles. slot: categorical slot (1-8) for the key.
export function tipHtml(lines, slot) {
  return lines.map(([v, l], i) => {
    if (i === 0 && !l) return `<div class="tt-h">${esc(v)}</div>`;
    const sw = i === 1 && slot ? `<span class="tt-k c${slot}"></span>` : '';
    return `<div class="tt-r">${sw}<b>${esc(v)}</b> <span>${esc(l || '')}</span></div>`;
  }).join('');
}
