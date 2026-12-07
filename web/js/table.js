// Data table in the DRUIDS manner: a toolbar with the count, a filter box and a download; sortable headers;
// the name column flexes and number columns are fixed, one unit per column; in-cell bars; whole rows open the
// side panel; row actions sit dimmed until the row is hovered or focused. The table is one tab stop: ↑/↓ move
// between rows (and step the open panel along), Enter opens, Shift+Enter opens the full page, f filters, - excludes.
import { el, sparkline, fmtInt } from './charts.js';
import { act } from './core.js';

const st = new WeakMap();

export function grid(host, o) {
  let s = st.get(host);
  if (!s || s.id !== o.id) { s = { id: o.id, q: '', shown: o.pageSize || 100, focusKey: null }; st.set(host, s); }
  const cols = o.columns.filter(c => !c.hidden);
  // sort, then filter: a row keeps its rank when the filter box narrows the list
  let keys = o.keys;
  const q = s.q.trim().toLowerCase();
  const sc = cols.find(c => c.id === o.sort?.col) || null;
  if (sc && !o.presorted) {
    const dir = o.sort.dir === 'asc' ? 1 : -1, get = sc.get;
    const vals = new Map(); for (const k of keys) vals.set(k, get(k));
    keys = [...keys].sort((x, y) => {
      const a = vals.get(x), b = vals.get(y);
      if (a == null && b == null) return 0; if (a == null) return 1; if (b == null) return -1;
      return (typeof a === 'string' ? a.localeCompare(b) : a - b) * dir || (o.tie ? o.tie(x, y) * -dir : 0);
    });
  }
  const rankOf = new Map(); keys.forEach((k, i) => rankOf.set(k, i + 1));
  // Grouped: rows gather under a heading row per group, groups in their own order, the sort kept inside each.
  if (o.group) { const gOf = new Map(keys.map(k => [k, o.group.order(o.group.of(k))])); keys = [...keys].sort((x, y) => gOf.get(x) - gOf.get(y)); }
  if (q && o.search) { const out = []; for (const k of keys) if (o.search(k).toLowerCase().includes(q)) out.push(k); keys = out; }
  const total = keys.length, shown = Math.min(total, s.shown);
  const showKeys = keys.slice(0, shown);

  // toolbar
  const bar = el('div', { class: 'gtool' });
  const count = el('p', { class: 'gcount' }, q
    ? `${fmtInt(total)} of ${fmtInt(o.keys.length)} ${o.keys.length === 1 ? o.noun[0] : o.noun[1]} match`
    : `${fmtInt(total)} ${total === 1 ? o.noun[0] : o.noun[1]}`);
  bar.append(count);
  if (o.search) {
    const box = el('input', { type: 'search', class: 'gfilter', placeholder: o.filterLabel || 'Filter', 'aria-label': o.filterLabel || 'Filter', 'data-fk': `${o.id}:filter`, spellcheck: 'false', autocomplete: 'off' });
    box.value = s.q;
    let t; box.oninput = () => { clearTimeout(t); t = setTimeout(() => { s.q = box.value; s.shown = o.pageSize || 100; grid(host, o); const b = host.querySelector('.gfilter'); b.focus(); b.setSelectionRange(b.value.length, b.value.length); act.say(host.querySelector('.gcount')?.textContent || ''); }, 120); };
    box.onkeydown = (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); host.querySelector('tbody .gopen')?.focus(); } };
    bar.append(box);
  }
  if (o.extraTools) bar.append(...o.extraTools);
  if (o.csv) {
    const b = el('button', { type: 'button', class: 'btn sm quiet', 'data-fk': `${o.id}:csv` }, 'Download CSV');
    b.onclick = () => downloadCsv(o.csv, o.columns.filter(c => !c.hidden || c.csv), keys);
    bar.append(b);
  }

  const t = el('table', { class: `grid${o.compact ? ' compact' : ''}`, 'aria-label': o.label, 'aria-rowcount': String(total + 1) });
  const cg = el('colgroup');
  for (const c of cols) { const ce = el('col', { class: `w-${c.kind}${c.cls ? ` ${c.cls}` : ''}` }); cg.append(ce); }
  if (o.actions) cg.append(el('col', { class: 'w-act k-act' }));
  t.append(cg);
  const hr = el('tr');
  for (const c of cols) {
    const th = el('th', { scope: 'col', class: `k-${c.kind}${c.cls ? ` ${c.cls}` : ''}`, title: c.title || null });
    if (sc === c) th.setAttribute('aria-sort', o.sort.dir === 'asc' ? 'ascending' : 'descending');
    if (c.get && o.onSort && c.sortable !== false) {
      const b = el('button', { type: 'button', class: 'gsort', 'data-fk': `${o.id}:sort:${c.id}` }, c.label);
      if (sc === c) b.append(el('span', { class: 'arrow', 'aria-hidden': 'true' }, o.sort.dir === 'asc' ? '↑' : '↓'));
      b.onclick = () => { const dir = sc === c ? (o.sort.dir === 'asc' ? 'desc' : 'asc') : (c.kind === 'text' ? 'asc' : 'desc'); act.say(`Sorted by ${c.label}, ${dir === 'asc' ? 'ascending' : 'descending'}.`); o.onSort(c.id, dir); };
      th.append(b);
    } else th.textContent = c.label;
    if (c.unit) th.append(el('span', { class: 'unit' }, ` ${c.unit}`));
    hr.append(th);
  }
  if (o.actions) { const th = el('th', { scope: 'col', class: 'k-act' }); th.append(el('span', { class: 'sr' }, 'Actions')); hr.append(th); }
  const thead = el('thead'); thead.append(hr); t.append(thead);

  // bar scales: the largest value in the rows that pass the filter
  const maxOf = new Map();
  for (const c of cols) if (c.kind === 'bar') { let m = 0; for (const k of keys) { const x = c.get(k) || 0; if (x > m) m = x; } maxOf.set(c, m || 1); }
  const chMax = new Map();
  for (const c of cols) if (c.kind === 'change') { let m = 0; for (const k of showKeys) { const x = c.get(k); if (typeof x === 'number' && Math.abs(x) > m) m = Math.abs(x); } chMax.set(c, Math.max(0.25, Math.min(2, m))); }

  const tb = el('tbody');
  const focusTo = (tr) => {
    if (!tr) return;
    tb.querySelectorAll('[tabindex="0"]').forEach(x => { x.tabIndex = -1; });
    tr.querySelectorAll('button').forEach(x => { x.tabIndex = 0; });
    s.focusKey = +tr.dataset.k;
    tr.querySelector('.gopen')?.focus();
    tr.scrollIntoView({ block: 'nearest' });
  };
  let lastG;
  showKeys.forEach((k, r) => {
    if (o.group) {
      const gk = o.group.of(k);
      if (gk !== lastG) {
        lastG = gk; const h = o.group.head(gk);
        // one cell per column, so the columns that drop on narrow screens drop here too; sums sit under their column
        const ghr = el('tr', { class: 'ghead' });
        for (const c of cols) {
          const cell = el(c.primary ? 'th' : 'td', { class: `k-${c.kind}${c.cls ? ` ${c.cls}` : ''}` });
          if (c.primary) { cell.setAttribute('scope', 'colgroup'); cell.title = h.name; cell.append(el('span', { class: `sw${h.slot ? ` c${h.slot}` : ''}`, 'aria-hidden': 'true' }), el('span', { class: 'gh1' }, h.name), el('span', { class: 'gh2' }, h.note)); }
          else if (h.vals?.[c.id] != null) cell.append(el('span', { class: c.kind === 'bar' ? 'cv' : null }, h.vals[c.id]));
          ghr.append(cell);
        }
        if (o.actions) ghr.append(el('td', { class: 'k-act' }));
        tb.append(ghr);
      }
    }
    const tr = el('tr', { 'data-k': k, class: o.selected === k ? 'sel' : null });
    if (o.selected === k) tr.setAttribute('aria-current', 'true');
    cols.forEach((c, ci) => {
      const td = el('td', { class: `k-${c.kind}${c.cls ? ` ${c.cls}` : ''}` });
      if (c.kind === 'rank') td.textContent = String(rankOf.get(k) ?? r + 1);
      else if (c.primary) {
        const b = el('button', { type: 'button', class: 'gopen', tabindex: -1, 'data-fk': `${o.id}:row:${k}` });
        const sw = c.swatch?.(k);
        if (sw !== undefined) b.append(el('span', { class: `sw${sw ? ` c${sw}` : ''}`, 'aria-hidden': 'true' }));
        const nm = el('span', { class: 'gname' }); nm.append(el('span', { class: 'g1' }, c.fmt(k)));
        if (c.sub) { const sub = c.sub(k); if (sub) nm.append(el('span', { class: 'g2' }, sub)); }
        b.append(nm);
        b.setAttribute('aria-label', `${c.fmt(k)}${c.sub?.(k) ? `, ${c.sub(k)}` : ''}. ${o.openHint || 'Open details'}`);
        b.onclick = (e) => { e.stopPropagation(); b.focus({ preventScroll: true }); o.onOpen?.(k, { page: e.shiftKey }); };
        td.append(b);
      } else if (c.kind === 'bar') {
        const x = c.get(k) || 0;
        const wrap = el('span', { class: 'cbar' }); const fill = el('i'); fill.style.width = `${Math.max(x > 0 ? 2 : 0, (x / maxOf.get(c)) * 100)}%`; wrap.append(fill);
        td.append(wrap, el('span', { class: 'cv' }, c.fmt(k)));
      } else if (c.kind === 'change') {
        const x = c.get(k), m = chMax.get(c);
        const box = el('span', { class: 'chg', 'aria-hidden': 'true' });
        if (typeof x === 'number' && isFinite(x)) { const i = el('i', { class: x >= 0 ? 'up' : 'down' }); const w = Math.min(1, Math.abs(x) / m) * 50; i.style.width = `${w}%`; if (x >= 0) i.style.left = '50%'; else i.style.left = `${50 - w}%`; box.append(i); if (Math.abs(x) > 2) box.classList.add('over'); }
        td.append(box, el('span', { class: 'cv' }, c.fmt(k)));
      } else if (c.kind === 'spark') {
        td.append(sparkline(c.get(k)));
      } else {
        td.textContent = c.fmt ? c.fmt(k) : String(c.get(k) ?? '');
        if (c.sub) { const sub = c.sub(k); if (sub) td.append(el('span', { class: 'g2' }, sub)); }
      }
      tr.append(td);
    });
    if (o.actions) {
      const td = el('td', { class: 'k-act' });
      for (const a of o.actions(k)) {
        const b = el('button', { type: 'button', class: 'gact', tabindex: -1, 'aria-label': a.aria || a.label, 'data-fk': `${o.id}:${a.id}:${k}` }, a.label);
        b.onclick = (e) => { e.stopPropagation(); a.fn(k); };
        td.append(b);
      }
      tr.append(td);
    }
    tr.onclick = (e) => { if (e.target.closest('button, a, input')) return; tr.querySelector('.gopen')?.focus({ preventScroll: true }); o.onOpen?.(k, { page: e.shiftKey }); };
    tb.append(tr);
  });
  t.append(tb);
  // roving focus: the selected row (or the first) is the table's tab stop
  const start = tb.querySelector(`tr[data-k="${s.focusKey}"]`) || tb.querySelector('tr.sel') || tb.querySelector('tr[data-k]');
  if (start) start.querySelectorAll('button').forEach(x => { x.tabIndex = 0; });
  tb.addEventListener('focusin', (e) => { const tr = e.target.closest('tr'); if (tr && +tr.dataset.k !== s.focusKey) { tb.querySelectorAll('[tabindex="0"]').forEach(x => { if (!tr.contains(x)) x.tabIndex = -1; }); tr.querySelectorAll('button').forEach(x => { x.tabIndex = 0; }); s.focusKey = +tr.dataset.k; } });
  tb.addEventListener('keydown', (e) => {
    const tr = e.target.closest('tr'); if (!tr || e.target.tagName === 'INPUT') return;
    const k = +tr.dataset.k;
    const rows = () => tb.querySelectorAll('tr[data-k]'), near = (dir) => { let x = dir > 0 ? tr.nextElementSibling : tr.previousElementSibling; while (x && !x.dataset.k) x = dir > 0 ? x.nextElementSibling : x.previousElementSibling; return x; };
    const step = { ArrowDown: () => near(1), ArrowUp: () => near(-1), Home: () => rows()[0], End: () => { const r = rows(); return r[r.length - 1]; } }[e.key]?.();
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      if (!step) { if (e.key === 'ArrowDown') host.querySelector('.gmore button')?.focus(); return; }
      focusTo(step);
      if (o.stepping?.()) {
        // Holding the key: move the row at once, open the panel when the key settles.
        clearTimeout(s.stepT); const k2 = +step.dataset.k, go = () => o.onOpen?.(k2, { step: true });
        if (e.repeat) s.stepT = setTimeout(go, 120); else go();
      }
      return;
    }
    if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); o.onOpen?.(k, { page: true }); }
    else if ((e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey && o.onFilter) { e.preventDefault(); o.onFilter(k); }
    else if (e.key === '-' && o.onExclude) { e.preventDefault(); const nb = near(1) || near(-1); s.focusKey = nb ? +nb.dataset.k : null; o.onExclude(k); }
  });

  const out = o.nocount ? [] : [bar];
  if (!total) {
    out.push(o.empty instanceof Node ? o.empty : el('p', { class: 'empty' }, q ? `No ${o.noun[1]} match “${s.q}”.` : (o.empty || `No ${o.noun[1]} in this selection.`)));
  } else {
    const wrap = el('div', { class: 'gwrap scrollx' }); wrap.append(t); out.push(wrap);
  }
  if (total > shown) {
    const more = el('div', { class: 'gmore' });
    const b = el('button', { type: 'button', class: 'btn sm', 'data-fk': `${o.id}:more` }, `Show ${fmtInt(Math.min(o.pageSize || 100, total - shown))} more`);
    b.onclick = () => { s.shown += o.pageSize || 100; grid(host, o); host.querySelectorAll('tbody tr[data-k]')[shown]?.querySelector('.gopen')?.focus(); };
    more.append(el('span', { class: 'hint' }, `Showing 1 to ${fmtInt(shown)} of ${fmtInt(total)}`), b);
    out.push(more);
  }
  host.replaceChildren(...out);
  return { keys };
}

// CSV made in the browser and saved straight to disk: nothing is sent anywhere.
function downloadCsv(name, cols, keys) {
  // A cell that starts with = + - @ is prefixed with ' so a spreadsheet never runs it as a formula.
  const q = (x) => { let s = String(x ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^[+\-\u2212]?\d[\d.,]*%?$/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const use = cols.filter(c => c.kind !== 'spark' && c.kind !== 'rank' && (c.csv || c.fmt));
  const lines = [use.map(c => q(c.csvLabel || `${c.label}${c.unit ? ` (${c.unit})` : ''}`)).join(',')];
  for (const k of keys) lines.push(use.map(c => q(c.csv ? c.csv(k) : c.fmt(k))).join(','));
  const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
  const a = el('a', { href: url, download: `${name}.csv` }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
