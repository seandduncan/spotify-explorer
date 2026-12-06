// The shell: import, pages and routing, the time range, filters, side panel, search, settings and keyboard.
import { loadDataset, saveDataset, clearDataset } from './store.js';
import { derive, mask, groupBy, ranked, summary, emptyFilters, civil, daysFrom, isoDay, parseIso, KIND_NAMES, DOW, hourName } from './data.js';
import { el, tip, dataTable, fmtInt, fmtDuration } from './charts.js';
import { echarts, resizeAll, TEST } from './viz.js';
import { S, act, $, store, DEFAULT_TZ, FALLBACK_TZ, ENT, refresh, assignColors, rangeName, words, cap, fromTo, shortDay } from './core.js';
import { overviewPage } from './overview.js';
import { explorePage } from './explore.js';
import { yearsPage } from './years.js';
import { habitsPage } from './habits.js';
import { playsPage } from './plays.js';
import { wrappedPage } from './wrappedpage.js';
import { renderDetail } from './detail.js';
import { renderFacets } from './facets.js';

// ---------- pages ----------
const PAGES = {
  overview: { title: 'Overview', page: overviewPage },
  artists: { title: 'Artists', page: explorePage('artist') },
  albums: { title: 'Albums', page: explorePage('album') },
  songs: { title: 'Songs', page: explorePage('song') },
  years: { title: 'Years', page: yearsPage },
  habits: { title: 'Habits', page: habitsPage },
  plays: { title: 'Plays', page: playsPage },
  wrapped: { title: 'Wrapped', page: wrappedPage, nofilters: true },
};
const DETAIL = new Set(['artist', 'album', 'song']);
const detailPage = (dk) => ({
  mount(root) { root.replaceChildren(el('div', { class: 'dpage', id: 'dpage' })); },
  update() { renderDetail($('dpage'), dk, S.route.id, { compact: false }); },
});
let mounted = null; // which page (and theme) is in the DOM
let current = null;

// ---------- theme ----------
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  $('themeSeg').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === t)));
}
setTheme(['dark', 'light'].includes(store.get('theme')) ? store.get('theme') : (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
$('themeSeg').querySelectorAll('button').forEach(b => { b.onclick = () => { setTheme(b.dataset.v); store.set('theme', b.dataset.v); if (S.v) render({ quiet: true, keepPanel: true, fk: `theme:${b.dataset.v}` }); }; b.dataset.fk = `theme:${b.dataset.v}`; });

// ---------- controls ----------
function wireSeg(host, get, set) {
  host.querySelectorAll('button').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.v === get()));
    b.onclick = () => { set(b.dataset.v); host.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); };
  });
}
wireSeg($('metric'), () => S.metric, (v) => { S.metric = v; store.set('metric', v); if (S.route.sort && ['ms', 'plays'].includes(S.route.sort.col)) S.route.sort = null; render({ announce: true, keepPanel: true }); });
$('thr').value = String(S.thr);
$('thr').onchange = () => { S.thr = +$('thr').value; store.set('thr', S.thr); render({ announce: true, keepPanel: true }); };
const zones = (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [DEFAULT_TZ]);
for (const z of [S.tz, FALLBACK_TZ, 'UTC']) if (!zones.includes(z)) zones.unshift(z);
$('tz').replaceChildren(...zones.map(z => el('option', { value: z }, z.replace(/_/g, ' '))));
$('tz').value = S.tz;
$('tz').onchange = () => { S.tz = $('tz').value; store.set('tz', S.tz); busy('Recomputing local times…'); setTimeout(() => { S.v = derive(S.ds, S.tz); refresh(); busy(); render({ announce: true, keepPanel: true }); }, 20); };

// Table views render only when opened.
document.addEventListener('toggle', (e) => { const d = e.target; if (d.matches?.('details.tbl') && d.open) fillTable(d); }, true);
function fillTable(d) { let t = S.tables[d.dataset.for]; if (typeof t === 'function') t = S.tables[d.dataset.for] = t(); if (t) dataTable(d.querySelector('.tbl-body'), t, d.dataset.for); }
act.setTable = (key, t) => { S.tables[key] = t; const d = document.querySelector(`details.tbl[data-for="${key}"]`); if (d?.open) fillTable(d); };

// ---------- popovers (time range, settings) ----------
let openPop = null;
function pop(btn, box, fill) {
  const show = !openPop || openPop.box !== box;
  closePop(false);
  if (!show) return;
  fill?.();
  box.classList.remove('hide'); btn.setAttribute('aria-expanded', 'true');
  if (box.id === 'settings') {
    const r = btn.getBoundingClientRect(), h = box.offsetHeight;
    box.style.left = `${Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, r.left))}px`;
    box.style.top = `${r.top > h + 16 ? r.top - h - 8 : Math.min(innerHeight - h - 8, r.bottom + 8)}px`;
  }
  openPop = { btn, box };
  (box.querySelector('[aria-pressed="true"]') || box.querySelector('button, select, input') || box).focus();
}
function closePop(focus = true) {
  if (!openPop) return false;
  const { btn, box } = openPop; openPop = null;
  box.classList.add('hide'); btn.setAttribute('aria-expanded', 'false');
  if (focus) btn.focus();
  return true;
}
document.addEventListener('pointerdown', (e) => { if (openPop && !openPop.box.contains(e.target) && !openPop.btn.contains(e.target)) closePop(false); });
document.addEventListener('focusin', (e) => { if (openPop && !openPop.box.contains(e.target) && !openPop.btn.contains(e.target)) closePop(false); });
$('settingsBtn').onclick = () => pop($('settingsBtn'), $('settings'));
$('trange').onclick = () => pop($('trange'), $('tpop'), fillTimePop);

// ---------- time range ----------
function fillTimePop() {
  const v = S.v, [a, b] = fromTo(), box = $('tpop');
  const cur = rangeName(a, b);
  const opt = (label, fn, on) => { const x = el('button', { type: 'button', class: 'topt', 'aria-pressed': String(!!on), 'data-fk': `tpop:${label}` }, label); x.onclick = () => { closePop(); fn(); }; return x; };
  const quick = el('div', { class: 'tquick' });
  quick.append(
    opt('All time', () => setRange(null, null), cur === 'All time'),
    opt('Last 30 days', () => setRange(v.maxDay - 29, null), S.f.to == null && S.f.from === v.maxDay - 29),
    opt('Last 90 days', () => setRange(v.maxDay - 89, null), S.f.to == null && S.f.from === v.maxDay - 89),
    opt('Last 12 months', () => setRange(v.maxDay - 364, null), S.f.to == null && S.f.from === v.maxDay - 364),
  );
  const years = el('div', { class: 'tyears', role: 'group', 'aria-label': 'Years' });
  for (let y = v.y1; y >= v.y0; y--) years.append(opt(String(y), () => setRange(daysFrom(y, 1, 1), daysFrom(y, 12, 31)), cur === String(y)));
  const custom = el('form', { class: 'tcustom' });
  const f = el('label', { class: 'field sm' }, 'From '), t = el('label', { class: 'field sm' }, 'To ');
  const fi = el('input', { type: 'date', min: isoDay(v.minDay), max: isoDay(v.maxDay) }), ti = el('input', { type: 'date', min: isoDay(v.minDay), max: isoDay(v.maxDay) });
  fi.value = isoDay(a); ti.value = isoDay(b); f.append(fi); t.append(ti);
  const go = el('button', { type: 'submit', class: 'btn sm primary' }, 'Apply');
  custom.append(f, t, go);
  custom.onsubmit = (e) => { e.preventDefault(); const x = parseIso(fi.value), y = parseIso(ti.value); if (x == null || y == null) { say('Enter both dates.'); return; } closePop(); setRange(x, y); };
  box.replaceChildren(quick, el('h3', {}, 'Year'), years, el('h3', {}, 'Dates'), custom);
}
// Step by the length of the current range: a year to the next year, a run of months by as many months, otherwise by days.
function stepPlan(dir) {
  const v = S.v, [a, b] = fromTo();
  if (S.f.from == null && S.f.to == null) return null;
  const ca = civil(a), cb = civil(b), L = b - a + 1;
  const mEnd = (y, m) => daysFrom(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1;
  const yStart = (ca.m === 1 && ca.d === 1) || a === v.minDay, yEnd = (cb.m === 12 && cb.d === 31) || b === v.maxDay;
  let na, nb;
  if (yStart && yEnd && ca.y === cb.y) { const y = ca.y + dir; na = daysFrom(y, 1, 1); nb = daysFrom(y, 12, 31); }
  else if ((ca.d === 1 || a === v.minDay) && (b === mEnd(cb.y, cb.m) || b === v.maxDay) && L > 26) {
    const months = (cb.y - ca.y) * 12 + cb.m - ca.m + 1;
    const m0 = ca.y * 12 + ca.m - 1 + dir * months, m1 = m0 + months - 1;
    na = daysFrom(Math.floor(m0 / 12), (m0 % 12) + 1, 1); nb = mEnd(Math.floor(m1 / 12), (m1 % 12) + 1);
  } else { na = a + dir * L; nb = b + dir * L; }
  if (nb < v.minDay || na > v.maxDay) return null;
  return [na, nb];
}
function step(dir) { const p = stepPlan(dir); if (p) setRange(p[0], p[1]); }
$('tprev').onclick = () => step(-1);
$('tnext').onclick = () => step(1);
function renderTime() {
  const [a, b] = fromTo(), name = rangeName(a, b);
  $('tlabel').textContent = name;
  $('tsub').textContent = name === 'All time' ? `${shortDay(a)} to ${shortDay(b)}` : /^\d{4}$/.test(name) || a === b ? '' : `${fmtInt(b - a + 1)} days`;
  $('trange').setAttribute('aria-label', `Time range: ${name}. Change`);
  for (const [id, dir] of [['tprev', -1], ['tnext', 1]]) {
    const p = stepPlan(dir), btn = $(id);
    btn.disabled = !p;
    const lab = p ? `${dir < 0 ? 'Previous' : 'Next'} period: ${rangeName(Math.max(p[0], S.v.minDay), Math.min(p[1], S.v.maxDay))}` : `${dir < 0 ? 'Previous' : 'Next'} period`;
    btn.setAttribute('aria-label', lab); btn.title = `${lab} (${dir < 0 ? '[' : ']'})`;
  }
}

// ---------- import ----------
function busy(msg) { $('busy').textContent = msg || ''; $('busy').classList.toggle('hide', !msg); }
let worker = null;
function importFiles(files) {
  if (!files || !files.length) return;
  worker?.terminate();
  const w = worker = new Worker(new URL('./ingest-worker.js', import.meta.url), { type: 'module' });
  const stepMsg = (m) => { $('progress').textContent = m; busy(m); };
  const fail = (msg) => {
    w.terminate();
    if (worker === w) worker = null;
    if (S.ds) { busy(msg); setTimeout(() => { if ($('busy').textContent === msg) busy(); }, 15000); } else { busy(); $('progress').textContent = msg; $('welcome').classList.remove('hide'); }
  };
  stepMsg('Reading your export…');
  w.onmessage = async (e) => {
    const m = e.data;
    if (worker !== w) return;
    if (m.type === 'progress') stepMsg(m.msg);
    else if (m.type === 'error') fail(m.msg);
    else if (m.type === 'done') {
      w.terminate(); worker = null;
      const keep = S.ds ? S.saved : $('remember').checked;
      if (keep) await remember(m.data); else { await clearDataset().catch(() => {}); S.saved = false; }
      const replacing = !!S.ds;
      if (worker) return; // a newer import started while this one was saving
      if (replacing) history.replaceState(null, '', location.pathname + location.search); // a different export: old filters don't apply
      start(m.data, true);
    }
  };
  w.onerror = (e) => { e.preventDefault(); fail('That file could not be read. Choose the my_spotify_data.zip export, or the JSON files inside it.'); };
  w.postMessage({ files: [...files] });
}
$('file').onchange = (e) => importFiles(e.target.files);
$('file2').onchange = (e) => { importFiles(e.target.files); e.target.value = ''; };
$('importBtn').onclick = () => { closePop(false); $('file2').click(); };
const drop = $('drop');
for (const t of ['dragenter', 'dragover']) drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.remove('over'); importFiles(e.dataTransfer.files); });
addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); importFiles(e.dataTransfer.files); } });
async function remember(ds) {
  busy(`Saving ${fmtInt(ds.n)} plays in this browser…`);
  try { await saveDataset(ds); S.saved = true; } catch (err) { S.saved = false; console.warn('Could not save dataset', err); }
  busy(); footer();
}
function footer() {
  $('savednote').textContent = S.saved
    ? 'Your listening history is saved in this browser only. It has never been uploaded.'
    : 'Your listening history lives only in this tab. Nothing was uploaded or saved, and closing the tab clears it.';
  $('forget').classList.toggle('hide', !S.saved); $('saveNow').classList.toggle('hide', !!S.saved);
}
$('saveNow').onclick = async () => { await remember(S.ds); if (S.saved) { $('forget').focus(); say('Saved in this browser.'); } };
$('forget').onclick = async () => {
  const b = $('forget');
  if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Press again to remove it from this browser'; say('Press again to remove your listening history from this browser.'); setTimeout(() => { delete b.dataset.armed; b.textContent = 'Remove it from this browser'; }, 5000); return; }
  await clearDataset(); S.saved = false; try { sessionStorage.setItem('removed', '1'); } catch { /* storage off */ }
  history.replaceState(null, '', location.pathname); location.reload();
};

// A short id for a dataset, kept in the URL so a link (or Back) from one export is never applied to another.
const dsId = (ds) => { let h = 2166136261 >>> 0; for (const x of [ds.n, ds.cols.end[0], ds.cols.end[ds.n - 1], ds.dims.artists.length, ds.dims.songs.length]) { h ^= x >>> 0; h = Math.imul(h, 16777619) >>> 0; } return h.toString(36).slice(0, 5); };
function start(ds, fresh = false) {
  S.ds = ds; S.id = dsId(ds); S.w = null; searchIndex = null; footer(); busy('Working out local times…');
  setTimeout(() => {
    S.v = derive(ds, S.tz);
    assignColors();
    readHash(); refresh();
    document.body.classList.add('loaded');
    $('wmain').classList.add('hide'); $('app').classList.remove('hide');
    mounted = null;
    busy(); render({ quiet: true });
    if (fresh) afterRender(() => { $('ptitle').focus({ preventScroll: true }); say(`Loaded. ${$('headline')?.textContent || ''}`); });
  }, 20);
}

// ---------- URL: #/page[/id]?filters ----------
function hashFor(route = S.route, f = S.f) {
  const o = {};
  if (f.from != null) o.from = isoDay(f.from);
  if (f.to != null) o.to = isoDay(f.to);
  const k = [...f.kinds].sort().join(''); if (k !== '0') o.k = k;
  for (const [d, set] of Object.entries(f.sets)) if (set.size) o[d] = [...set].join('.');
  for (const [d, set] of Object.entries(f.not)) if (set.size) o[`-${d}`] = [...set].join('.');
  if (route.sort) o.sort = `${route.sort.col}.${route.sort.dir}`;
  if (route.sel?.length) o.sel = route.sel.map(s => `${s.dk}.${s.key}`).join(',');
  if (Object.keys(o).some(x => f.sets[x] || x[0] === '-' || x === 'sel') || route.id != null) o.d = S.id;
  const q = new URLSearchParams(o).toString();
  const path = route.page === 'overview' ? '/' : `/${route.page}${route.id != null ? `/${route.id}` : ''}`;
  return `#${path}${q ? `?${q}` : ''}`;
}
let push = false;
function writeHash() {
  const h = hashFor();
  if (location.hash === h || (location.hash === '' && h === '#/')) return;
  if (push) history.pushState(null, '', h); else history.replaceState(null, '', h);
}
function readHash() {
  const raw = location.hash.slice(1);
  let path = '/', qs = raw;
  if (raw.startsWith('/')) { const i = raw.indexOf('?'); path = i < 0 ? raw : raw.slice(0, i); qs = i < 0 ? '' : raw.slice(i + 1); }
  const p = new URLSearchParams(qs), f = emptyFilters();
  const sameData = !p.has('d') || p.get('d') === S.id;
  const ids = (val, d) => val.split('.').filter(x => /^\d+$/.test(x)).map(Number).filter(x => x < S.v.dims[d].size);
  for (const [key, val] of p) {
    if (key === 'from') f.from = parseIso(val);
    else if (key === 'to') f.to = parseIso(val);
    else if (key === 'k') f.kinds = new Set([...val].map(Number).filter(x => x >= 0 && x < 3));
    else if (sameData && Object.hasOwn(S.v.dims, key) && key !== 'kind') f.sets[key] = new Set(ids(val, key));
    else if (sameData && key[0] === '-' && Object.hasOwn(S.v.dims, key.slice(1)) && key !== '-kind') f.not[key.slice(1)] = new Set(ids(val, key.slice(1)));
  }
  if (!f.kinds.size) f.kinds.add(0);
  if (f.from != null && f.to != null && f.from > f.to) [f.from, f.to] = [f.to, f.from];
  if (f.from != null && f.from <= S.v.minDay) f.from = null;
  if (f.to != null && f.to >= S.v.maxDay) f.to = null;
  if ((f.from != null && f.from > S.v.maxDay) || (f.to != null && f.to < S.v.minDay)) { f.from = null; f.to = null; }
  S.f = f;
  const [, page = '', id] = path.split('/');
  const route = { page: 'overview', id: null, sel: [], sort: null };
  if (PAGES[page]) route.page = page;
  else if (DETAIL.has(page) && sameData && /^\d+$/.test(id || '') && +id < S.v.dims[page].size) { route.page = page; route.id = +id; }
  const so = p.get('sort'); if (so && /^[a-z0-9]+\.(asc|desc)$/.test(so)) { const [col, dir] = so.split('.'); route.sort = { col, dir }; }
  if (sameData) for (const s of (p.get('sel') || '').split(',')) {
    const [dk, key] = s.split('.');
    if (dk === 'year' && /^\d{4}$/.test(key || '') && +key >= S.v.y0 && +key <= S.v.y1) route.sel.push({ dk, key: +key });
    else if (DETAIL.has(dk) && /^\d+$/.test(key || '') && +key < S.v.dims[dk].size) route.sel.push({ dk, key: +key });
  }
  S.route = route;
}
let lastSeen = '';
const onNav = () => { if (!S.v || location.hash === lastSeen) return; readHash(); render({ quiet: true, announce: true, fromHistory: true }); };
addEventListener('hashchange', onNav);
addEventListener('popstate', onNav);

// ---------- actions ----------
function toggle(dim, key) {
  const set = S.f.sets[dim] || (S.f.sets[dim] = new Set());
  if (set.has(key)) set.delete(key); else set.add(key);
  if (S.f.not[dim]) S.f.not[dim].delete(key);
  render({ keepPanel: true });
}
function exclude(dim, key) {
  const set = S.f.not[dim] || (S.f.not[dim] = new Set());
  if (set.has(key)) set.delete(key); else set.add(key);
  if (S.f.sets[dim]) S.f.sets[dim].delete(key);
  render({ keepPanel: true });
}
function setRange(a, b) {
  const v = S.v;
  if (a != null && b != null && a > b) [a, b] = [b, a];
  if (a != null && a > v.maxDay) a = v.maxDay;
  if (b != null && b < v.minDay) b = v.minDay;
  if (a != null && a <= v.minDay) a = null;
  if (b != null && b >= v.maxDay) b = null;
  S.f.from = a; S.f.to = b; render({ keepPanel: true });
}
// Open a page. Pages keep the time range and filters; sort, the table filter and the panel start fresh.
function go(page, id = null) {
  closePop(false);
  document.body.classList.remove('facets-open');
  S.route = { page, id, sel: [], sort: null };
  render({ nav: true });
}
// Open, step or drill into the side panel.
let panelReturn = null;
function open(dk, key, { push: drill = false, step: stepIt = false } = {}) {
  const was = S.route.sel?.length;
  if (!drill) panelReturn = document.activeElement?.dataset?.fk || panelReturn;
  S.route.sel = drill && was ? [...S.route.sel, { dk, key }] : [{ dk, key }];
  // Opened from a table row: focus stays on the row so ↑/↓ can step through the list with the panel following.
  const fromRow = !drill && document.activeElement?.closest?.('#main tbody');
  render({ quiet: true, panel: stepIt ? 'step' : fromRow ? 'keep' : 'focus', replace: stepIt });
  if (!stepIt && fromRow) afterRender(() => say(`${$('pTitle').textContent} is open in the side panel. Up and down arrows move through the list; Escape closes it.`));
}
function closePanel() {
  if (!S.route.sel?.length) return false;
  S.route.sel = [];
  render({ quiet: true, panel: 'closed', fk: panelReturn || 'main' });
  return true;
}
function backPanel() {
  if (!S.route.sel?.length) return false;
  if (S.route.sel.length === 1) return closePanel();
  S.route.sel = S.route.sel.slice(0, -1);
  render({ quiet: true, panel: 'focus' });
  return true;
}
Object.assign(act, { render, go, toggle, exclude, setRange, open, say });

// ---------- render ----------
// Every action goes through render(): the page dims at once, the change goes into history so Back undoes it,
// keyboard focus stays on the same item, and the result is announced.
let gen = 0, frame = 0, timer = 0, lastFilters = null, waiters = [], pendingOpts = {};
function filterKey() { return JSON.stringify([S.f.from, S.f.to, [...S.f.kinds].sort(), Object.entries(S.f.sets).filter(([, x]) => x.size).map(([k, x]) => [k, [...x].sort()]), Object.entries(S.f.not).filter(([, x]) => x.size).map(([k, x]) => [k, [...x].sort()])]); }
function afterRender(fn) { if (S.pending) waiters.push(fn); else fn(); }
function render(opts = {}) {
  if (!S.v) return;
  S.pending = true;
  const ae = document.activeElement;
  const fk = opts.fk ?? pendingOpts.fk ?? (ae?.dataset?.fk || (ae?.closest?.('#chips') ? 'chips' : ae?.closest?.('.search') ? 'q' : null));
  pendingOpts = { ...pendingOpts, ...opts, fk };
  $('app').classList.add('dimmed');
  const my = ++gen;
  cancelAnimationFrame(frame); clearTimeout(timer);
  frame = requestAnimationFrame(() => { timer = setTimeout(() => {
    if (my !== gen) return;
    const o = pendingOpts; pendingOpts = {};
    const before = lastFilters;
    push = !o.fromHistory && !o.replace && (lastFilters != null) && (!o.quiet || o.nav || o.panel === 'focus' || o.panel === 'closed');
    renderNow(o);
    push = false;
    $('app').classList.remove('dimmed');
    S.pending = false;
    const now = filterKey();
    if (o.nav) { $('ptitle').focus({ preventScroll: true }); scrollTo(0, 0); say($('ptitle').textContent); }
    else if (o.panel === 'focus') $('pTitle').focus({ preventScroll: true });
    else if (o.fk && (o.panel === 'closed' || !document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected)) {
      const f = o.fk;
      let t = f === 'chips' ? ($('chips').querySelector('button') || $('q')) : f === 'q' ? $('q') : f === 'main' ? $('main') : document.querySelector(`[data-fk="${CSS.escape(f)}"]`);
      if (!t) { const host = document.getElementById(f.split(':')[0]); t = host?.querySelector('[tabindex="0"], button') || $('ptitle'); }
      const heat = t.closest?.('table.heat');
      if (heat) heat.querySelectorAll('[tabindex="0"]').forEach(x => { if (x !== t) x.tabIndex = -1; });
      t.focus({ preventScroll: o.panel !== 'closed' });
    }
    if (o.announce && (o.quiet || before === now)) say(`${$('ptitle').textContent}. ${$('tlabel').textContent}.`);
    else if (!o.quiet && before != null && before !== now) say(S.idx.length ? `${fmtInt(S.idx.length)} streams match. ${$('tlabel').textContent}.` : 'Nothing matches these filters.');
    const w = waiters; waiters = []; for (const fn of w) fn();
  }, 0); });
}
// A trailing no-break space alternates so a repeated message is still a change the screen reader announces.
let flip = false;
function say(msg) { flip = !flip; $('announce').textContent = msg + (flip ? '\u00a0' : ''); }

function renderNow(o = {}) {
  refresh();
  writeHash(); lastSeen = location.hash;
  lastFilters = filterKey();
  const r = S.route, key = `${r.page}/${r.id ?? ''}|${document.documentElement.dataset.theme}`;
  const entry = PAGES[r.page] || { title: '', page: detailPage(r.page) };
  if (mounted !== key) { current = entry.page; current.mount($('page')); mounted = key; document.body.dataset.page = r.page; }
  renderShell(entry);
  current.update();
  renderPanel(o);
  renderNav();
}

function renderShell(entry) {
  const r = S.route, w = words(), crumbs = $('crumbs');
  if (DETAIL.has(r.page)) {
    const d = S.v.dims[r.page];
    $('ptitle').textContent = d.name(r.id);
    const a = el('a', { href: hashFor({ page: ENT[r.page].page, id: null, sel: [], sort: null }) }, cap(w[`${r.page}s`]));
    crumbs.replaceChildren(a, el('span', { 'aria-hidden': 'true' }, ' / '));
    if (d.sub) {
      const owner = r.page === 'album' ? S.ds.trackCols.albumArtist[r.id] : S.ds.trackCols.songArtist[r.id];
      crumbs.append(el('a', { href: hashFor({ page: 'artist', id: owner, sel: [], sort: null }) }, d.sub(r.id)), el('span', { 'aria-hidden': 'true' }, ' / '));
    }
    document.title = `${d.name(r.id)} – Listening History`;
    // page actions
    let bar = $('page').querySelector('.dactions');
    if (!bar) { bar = el('div', { class: 'dactions' }); $('page').prepend(bar); }
    const on = S.f.sets[r.page]?.has(r.id), off = S.f.not[r.page]?.has(r.id);
    const fb = el('button', { type: 'button', class: 'btn sm', 'data-fk': 'dpage:filter' }, on ? `Remove ${w[r.page]} filter` : `Filter everything by this ${w[r.page]}`);
    fb.onclick = () => toggle(r.page, r.id);
    const xb = el('button', { type: 'button', class: 'btn sm quiet', 'data-fk': 'dpage:exclude' }, off ? `Stop hiding this ${w[r.page]}` : `Hide this ${w[r.page]} everywhere`);
    xb.onclick = () => exclude(r.page, r.id);
    bar.replaceChildren(fb, xb);
  } else {
    const t = ['artists', 'albums', 'songs'].includes(r.page) ? cap(w[r.page]) : entry.title;
    $('ptitle').textContent = t; crumbs.replaceChildren();
    document.title = `${t} – Listening History`;
  }
  renderTime();
  renderChips();
  document.body.classList.toggle('nofilters', !!entry.nofilters);
  if (!entry.nofilters) renderFacets($('facetList'));
}

function renderNav() {
  const r = S.route, here = DETAIL.has(r.page) ? ENT[r.page].page : r.page;
  for (const a of $('nav').querySelectorAll('a')) {
    const p = a.dataset.page;
    a.href = hashFor({ page: p, id: null, sel: [], sort: null });
    if (p === here) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    a.textContent = ['artists', 'albums', 'songs'].includes(p) ? cap(words()[p]) : PAGES[p].title;
  }
  $('brand').href = hashFor({ page: 'overview', id: null, sel: [], sort: null });
}
// In-page links keep the filters: handle them here instead of letting the hash change drop state.
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href^="#/"]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  const m = /^#\/([a-z]*)(?:\/(\d+))?/.exec(a.getAttribute('href')); if (!m) return;
  e.preventDefault(); go(m[1] || 'overview', m[2] != null ? +m[2] : null);
});

// Active filters as pills. The time range has its own control.
function renderChips() {
  const v = S.v, f = S.f, chips = [];
  if (!(f.kinds.size === 1 && f.kinds.has(0))) chips.push([`Type: ${[...f.kinds].sort().map(k => KIND_NAMES[k]).join(', ')}`, () => { f.kinds = new Set([0]); render(); }]);
  const nm = (d, k) => (d === 'dow' ? DOW[k] : d === 'hour' ? hourName(k) : v.dims[d].full ? v.dims[d].full(k) : v.dims[d].name(k));
  for (const [d, set] of Object.entries(f.sets)) for (const k of set) chips.push([`${v.dims[d].label}: ${nm(d, k)}`, () => { set.delete(k); render(); }]);
  for (const [d, set] of Object.entries(f.not)) for (const k of set) chips.push([`${v.dims[d].label} is not ${nm(d, k)}`, () => { set.delete(k); render(); }, true]);
  const host = $('chips');
  host.replaceChildren(...chips.map(([text, off, neg]) => {
    const b = el('button', { type: 'button', class: `chip${neg ? ' neg' : ''}`, title: `Remove: ${text}`, 'aria-label': `Remove filter ${text}` });
    b.append(el('span', {}, text), el('span', { class: 'x', 'aria-hidden': 'true' }, '×'));
    b.onclick = off; return b;
  }));
  if (chips.length) { const c = el('button', { type: 'button', class: 'link sm' }, 'Clear filters'); c.onclick = () => { const a = S.f.from, b = S.f.to; S.f = emptyFilters(); S.f.from = a; S.f.to = b; render(); }; host.append(c); }
  host.classList.toggle('empty', !chips.length);
  $('filtersBtn').textContent = chips.length ? `Filters (${chips.length})` : 'Filters';
}

// ---------- side panel ----------
function renderPanel(o) {
  const sel = S.route.sel || [], p = $('panel');
  document.body.classList.toggle('panel-open', !!sel.length);
  if (!sel.length) { p.classList.add('hide'); return; }
  p.classList.remove('hide');
  const top = sel[sel.length - 1], w = words();
  const nameOf = (s) => (s.dk === 'year' ? String(s.key) : S.v.dims[s.dk].name(s.key));
  const cr = $('pCrumbs'); cr.replaceChildren();
  sel.slice(0, -1).forEach((s, i) => {
    const b = el('button', { type: 'button', class: 'link sm', 'data-fk': `pcrumb:${i}` }, nameOf(s));
    b.onclick = () => { S.route.sel = sel.slice(0, i + 1); render({ quiet: true, panel: 'focus' }); };
    cr.append(b, el('span', { 'aria-hidden': 'true' }, ' / '));
  });
  $('pTitle').textContent = nameOf(top);
  const d = top.dk !== 'year' ? S.v.dims[top.dk] : null;
  $('pSub').textContent = top.dk === 'year' ? 'The whole year, with your other filters.' : `${cap(w[top.dk])}${d.sub ? ` by ${d.sub(top.key)}` : ''}, ${rangeName(...fromTo()).replace(/^All time$/, 'all time')}.`;
  const acts = $('pActions'); acts.replaceChildren();
  if (top.dk !== 'year') {
    const on = S.f.sets[top.dk]?.has(top.key);
    const pg = el('a', { class: 'btn sm primary', href: hashFor({ page: top.dk, id: top.key, sel: [], sort: null }), 'data-fk': 'panel:page' }, `Open ${w[top.dk]} page`);
    const fb = el('button', { type: 'button', class: 'btn sm', 'data-fk': 'panel:filter' }, on ? 'Remove filter' : `Filter by ${w[top.dk]}`);
    fb.onclick = () => toggle(top.dk, top.key);
    acts.append(pg, fb);
  }
  renderDetail($('pBody'), top.dk, top.key, { compact: true });
  if (o.panel) $('pBody').scrollTop = 0;
}
$('pClose').onclick = () => closePanel();

// ---------- search (ARIA 1.2 combobox) ----------
let searchIndex = null;
function buildSearch() {
  const v = S.v, out = [], tc = S.ds.trackCols;
  const all = mask(v, { ...emptyFilters(), kinds: new Set([0, 1, 2]) });
  for (const dk of ['artist', 'album', 'song']) {
    const d = v.dims[dk];
    const g = groupBy(v, all, d.col, d.size, 0);
    const kindOf = new Uint8Array(d.size), keyCol = dk === 'artist' ? tc.artist : dk === 'album' ? tc.album : tc.song;
    for (let t = 0; t < keyCol.length; t++) kindOf[keyCol[t]] = tc.kind[t];
    for (let k = 0; k < d.size; k++) out.push({ dk, k, kind: kindOf[k], text: (d.full ? d.full(k) : d.name(k)).toLowerCase(), ms: g.ms[k] });
  }
  out.sort((a, b) => b.ms - a.ms);
  return out;
}
let qHits = [], qActive = -1;
function qOpen(o) {
  $('qres').classList.toggle('hide', !o); $('q').setAttribute('aria-expanded', String(o));
  if (!o) { qActive = -1; $('q').removeAttribute('aria-activedescendant'); }
}
function qHighlight(i) {
  const opts = $('qres').querySelectorAll('[role=option]'); if (!opts.length) return;
  qActive = (i + opts.length) % opts.length;
  opts.forEach((x, k) => x.setAttribute('aria-selected', String(k === qActive)));
  $('q').setAttribute('aria-activedescendant', opts[qActive].id); opts[qActive].scrollIntoView({ block: 'nearest' });
}
function qPick(h) { $('q').value = ''; qOpen(false); S.f.kinds.add(h.kind); panelReturn = 'q'; open(h.dk, h.k); }
$('q').addEventListener('input', () => {
  const q = $('q').value.trim().toLowerCase(), box = $('qres');
  if (q.length < 2 || !S.v) { qOpen(false); $('qcount').textContent = ''; return; }
  searchIndex ||= buildSearch();
  qHits = []; for (const it of searchIndex) { if (it.text.includes(q)) { qHits.push(it); if (qHits.length >= 12) break; } }
  box.replaceChildren(...(qHits.length ? qHits.map((h, i) => {
    const d = S.v.dims[h.dk];
    const label = h.kind === 0 ? d.label : h.dk === 'song' ? (h.kind === 1 ? 'Episode' : 'Chapter') : (h.kind === 1 ? 'Podcast' : 'Audiobook');
    const x = el('div', { role: 'option', id: `qo-${i}`, class: 'qopt', 'aria-selected': 'false' });
    x.append(el('span', { class: 'qk' }, label), el('span', {}, d.full ? d.full(h.k) : d.name(h.k)), el('span', { class: 'qv' }, fmtDuration(h.ms)));
    x.addEventListener('pointerdown', (e) => e.preventDefault());
    x.onclick = () => qPick(h);
    return x;
  }) : [el('p', { class: 'empty' }, 'No artist, album or song matches.')]));
  qActive = -1; $('q').removeAttribute('aria-activedescendant');
  qOpen(true);
  $('qcount').textContent = qHits.length ? `${qHits.length} matches. Use the arrow keys to choose one.` : 'No matches.';
});
$('q').addEventListener('keydown', (e) => {
  const isOpen = !$('qres').classList.contains('hide');
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!isOpen && $('q').value.trim().length >= 2) $('q').dispatchEvent(new Event('input'));
    e.preventDefault(); qHighlight(qActive < 0 && e.key === 'ArrowUp' ? -1 : qActive + (e.key === 'ArrowDown' ? 1 : -1));
  } else if (e.key === 'Enter') {
    if (isOpen && qHits.length) { e.preventDefault(); qPick(qHits[Math.max(0, qActive)]); }
  } else if (e.key === 'Escape') {
    e.stopPropagation();
    if (isOpen) qOpen(false); else if ($('q').value) $('q').value = ''; else $('q').blur();
  }
});
$('q').closest('.search').addEventListener('focusout', (e) => { if (!e.currentTarget.contains(e.relatedTarget)) qOpen(false); });
document.addEventListener('click', (e) => { if (!e.target.closest('.search')) qOpen(false); });

// ---------- facets sheet (narrow screens) ----------
$('filtersBtn').onclick = () => {
  const on = !document.body.classList.contains('facets-open');
  document.body.classList.toggle('facets-open', on); $('filtersBtn').setAttribute('aria-expanded', String(on));
  if (on) $('facetList').querySelector('button')?.focus();
};
$('facetsDone').onclick = () => { document.body.classList.remove('facets-open'); $('filtersBtn').setAttribute('aria-expanded', 'false'); $('filtersBtn').focus(); };

// ---------- keyboard ----------
document.addEventListener('keydown', (e) => {
  if (!S.v || $('app').classList.contains('hide')) return;
  const t = e.target, typing = t.matches?.('input, textarea, select, [contenteditable]');
  if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('q').focus(); $('q').select(); return; }
  if (e.key === 'Escape') {
    if (closePop()) { e.preventDefault(); return; }
    if (document.body.classList.contains('facets-open')) { $('facetsDone').click(); e.preventDefault(); return; }
    if (typing && t.value) return;
    if (backPanel()) e.preventDefault();
    return;
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '/') { e.preventDefault(); const f = $('page').querySelector('.gfilter'); if (f) { f.focus(); f.select(); } else $('q').focus(); }
  else if (e.key === '[') { e.preventDefault(); step(-1); }
  else if (e.key === ']') { e.preventDefault(); step(1); }
});

let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (S.v) { current?.resize?.(); resizeAll(); } }, 150); });
addEventListener('scroll', () => { tip(null, null); $('top').classList.toggle('scrolled', scrollY > 4); }, { passive: true });
addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' && !e.target.closest?.('#spectrogram')) tip(null, null); }, { passive: true });
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--toph', `${Math.ceil(e.target.getBoundingClientRect().height)}px`)).observe($('top'));

// ---------- boot ----------
(async () => {
  const ds = await loadDataset();
  if (ds && ds.version === 2) { S.saved = true; start(ds); }
  else {
    if (ds) clearDataset().catch(() => {});
    $('welcome').classList.remove('hide');
    try { if (sessionStorage.getItem('removed')) { sessionStorage.removeItem('removed'); $('progress').textContent = 'Removed. Your listening history is no longer stored in this browser.'; } } catch { /* storage off */ }
  }
})();
// Test hook (only with ?test): access to state for the test suite.
if (TEST) window.__LHE = {
  S, render: renderNow, schedule: render, setRange, toggle, go, open,
  option: (id) => echarts.getInstanceByDom(document.getElementById(id))?.getOption(),
  stats() {
    const v = S.v, idx = S.idx, s = summary(v, idx, S.thr), ad = v.dims.artist;
    const g = groupBy(v, idx, ad.col, ad.size, S.thr);
    const years = {}; for (let j = 0; j < idx.length; j++) { const i = idx[j]; years[v.year[i]] = (years[v.year[i]] || 0) + v.ms[i]; }
    const dh = new Array(168).fill(0); for (let j = 0; j < idx.length; j++) { const i = idx[j]; if (v.ms[i] >= S.thr) dh[v.dow[i] * 24 + v.hour[i]]++; }
    return { rows: s.rows, ms: s.ms, plays: s.plays, artists: s.artists, years, dh, top: ranked(g, 'ms').slice(0, 5).map(k => ad.name(k)) };
  },
};
