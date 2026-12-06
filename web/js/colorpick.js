// "Choose colours": a popover that picks which values of the colour-by field get the eight colours. It lists the
// field's values in what you are looking at, biggest first with their share, ticked when coloured. Ticking or
// unticking applies at once (the page redraws behind it); the picks are kept for this export, on every page.
// Keyboard: the search box, then one tab stop for the list (arrows move, Space ticks), then the buttons. Escape or
// Done closes it and puts focus back on the button that opened it. It sits in the tab order as if it came right after
// that button: Shift+Tab from the search box goes back to the button, Tab from Done goes on to the control after it;
// either way it closes, as it does when focus or a click goes anywhere else (like the time and settings popovers).
// It opens under the timeline (not over it), so the bars it recolours stay in view; on phones it is a bottom sheet.
import { S, act, totals, isPlays, valOf, pct, fieldColors, isPicked, togglePick, setPicks, words, COLOR_FIELDS } from './core.js';
import { el } from './charts.js';

const ROWS = 150;
let box = null, cur = null; // cur: { fk, field, q, rank, total, active }

export const nouns = (f) => {
  const w = words();
  return { artist: [w.artist, w.artists], album: [w.album, w.albums], song: [w.song, w.songs], platform: ['platform', 'platforms'], device: ['device', 'devices'], country: ['country', 'countries'] }[f] || ['value', 'values'];
};
// Elements Tab stops at, in order (visible, enabled, not taken out of the tab order).
const tabbable = (root) => [...root.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')].filter(x => x.tabIndex >= 0 && !x.disabled && x.getClientRects().length && !x.closest('.hide, [hidden], [inert]'));
const anchor = () => (cur ? document.querySelector(`[data-fk="${CSS.escape(cur.fk)}"]`) : null);
export const pickerOpenFor = (fk) => !!cur && cur.fk === fk;

function ensureBox() {
  if (box) return box;
  box = el('div', { id: 'cpop', class: 'pop cpop hide', role: 'dialog', 'aria-labelledby': 'cpop-h' });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') {
      const fs = tabbable(box), first = fs[0], last = fs[fs.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); close(true); }
      else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); const a = anchor(); close(false);
        const all = tabbable(document.body).filter(x => !box.contains(x)), i = all.indexOf(a);
        (all[i + 1] || a)?.focus();
      }
    }
  });
  document.body.append(box);
  // Closes when you click or tab away from it (but not when the click is on the button that opened it).
  document.addEventListener('pointerdown', (e) => { if (cur && !box.contains(e.target) && !anchor()?.contains(e.target)) close(false); }, true);
  document.addEventListener('focusin', (e) => { if (cur && !box.contains(e.target) && !anchor()?.contains(e.target)) close(false); });
  // Going to another page (Back, a link) takes the button away: close with it.
  const gone = () => setTimeout(() => { if (cur && !S.pending && !anchor()) close(false); }, 300);
  addEventListener('popstate', gone); addEventListener('hashchange', gone);
  addEventListener('resize', () => { if (cur) place(); });
  return box;
}

export function openPicker(btn, field) {
  ensureBox();
  if (cur && cur.fk === btn.dataset.fk) { close(true); return; }
  cur = { fk: btn.dataset.fk, field, q: '', active: null };
  rank();
  build();
  box.classList.remove('hide'); btn.setAttribute('aria-expanded', 'true');
  place(true);
  box.querySelector('.cp-find').focus({ preventScroll: true });
}
function close(focus) {
  if (!cur) return;
  const a = anchor(); cur = null;
  box.classList.add('hide');
  if (a) { a.setAttribute('aria-expanded', 'false'); if (focus) a.focus(); }
}
// Under the timeline the button belongs to, right-aligned with the button, so the bars stay visible while you tick.
// On phones the CSS makes it a bottom sheet. When it opens, the page scrolls (if it must) so the timeline and the
// popover are both in view, keeping the timeline's top in view first (on phones its key and bars, above the sheet).
const sheet = () => matchMedia('(max-width: 640px)').matches;
function place(opening) {
  const a = anchor(); if (!a) return;
  const head = a.closest('.tl-head'), host = head?.parentElement?.nextElementSibling?.classList.contains('tl-host') ? head.parentElement.nextElementSibling : null;
  if (sheet()) { box.style.left = ''; box.style.top = ''; }
  else {
    const r = a.getBoundingClientRect(), below = (host || a).getBoundingClientRect(), vw = document.documentElement.clientWidth, w = box.offsetWidth;
    box.style.left = `${Math.max(8, Math.min(vw - w - 8, r.right - w)) + scrollX}px`;
    box.style.top = `${below.bottom + 6 + scrollY}px`;
  }
  if (!opening) return;
  // what stays stuck at the top of the window (the header; on narrow screens the page tabs too)
  let bar = 0;
  for (const t of document.querySelectorAll('#side, #top')) { const r = t.getBoundingClientRect(); if (/sticky|fixed/.test(getComputedStyle(t).position) && r.height < innerHeight / 2 && r.top <= 1) bar = Math.max(bar, r.bottom); }
  // on a phone the bars matter more than the controls above them, which may scroll away under the header
  const top = (sheet() ? host || a : head || a).getBoundingClientRect().top;
  const need = sheet() ? (host || a).getBoundingClientRect().bottom + 8 - box.getBoundingClientRect().top : box.getBoundingClientRect().bottom + 8 - innerHeight;
  const dy = Math.min(Math.max(0, need), top - bar - 8);
  if (dy > 0) scrollBy(0, dy);
  else if (top < bar) scrollBy(0, top - bar - 8);
}
// After the page redraws: keep the popover on its (new) button with fresh numbers, or close it if the button is gone.
export function syncPicker() {
  if (!cur) return;
  const a = anchor();
  if (!a || a.closest('.hide') || cur.field !== (S.tlBy === 'none' ? 'artist' : S.tlBy)) { close(false); return; }
  a.setAttribute('aria-expanded', 'true');
  rank(); status(); fill(); place();
}

// The field's values in scope, biggest first by the current measure (Time or Plays).
function rank() {
  const g = totals(cur.field), keys = [];
  let total = 0;
  for (let k = 0; k < g.any.length; k++) if (g.any[k]) { keys.push(k); total += valOf(g.ms[k], g.plays[k]); }
  keys.sort((a, b) => valOf(g.ms[b], g.plays[b]) - valOf(g.ms[a], g.plays[a]) || a - b);
  cur.rank = keys; cur.g = g; cur.total = total || 1;
}

function build() {
  const [one, many] = nouns(cur.field), label = COLOR_FIELDS.find(x => x[0] === cur.field)?.[1] || '';
  const find = el('input', { type: 'search', class: 'cp-find', placeholder: `Find ${/^[aeiou]/.test(one) ? 'an' : 'a'} ${one}`, 'aria-label': `Find ${one}`, autocomplete: 'off', spellcheck: 'false' });
  let t = 0;
  find.oninput = () => { clearTimeout(t); t = setTimeout(() => { cur.q = find.value.trim().toLowerCase(); fill(); act.say(box.querySelector('.cp-more').textContent || `${box.querySelectorAll('.cp-row').length} shown`); }, 120); };
  find.onkeydown = (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); rows()[0]?.focus(); } };
  const list = el('div', { class: 'cp-list', role: 'group', 'aria-label': `${label} values` });
  list.addEventListener('keydown', (e) => {
    const rs = rows(), i = rs.indexOf(document.activeElement);
    if (i < 0) return;
    let j = null;
    if (e.key === 'ArrowDown') j = Math.min(rs.length - 1, i + 1);
    else if (e.key === 'ArrowUp') { if (i === 0) { e.preventDefault(); box.querySelector('.cp-find').focus(); return; } j = i - 1; }
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = rs.length - 1;
    else if (e.key === 'Enter') { e.preventDefault(); rs[i].click(); return; }
    if (j == null) return;
    e.preventDefault(); rove(rs[j]); rs[j].focus(); rs[j].scrollIntoView({ block: 'nearest' });
  });
  const reset = el('button', { type: 'button', class: 'btn sm cp-reset' }, 'Reset to automatic');
  reset.onclick = () => { setPicks(cur.field, null); act.say(`Colours back to automatic: the biggest eight ${many} here.`); after(); box.querySelector('.cp-find').focus(); };
  const none = el('button', { type: 'button', class: 'btn sm quiet cp-none' }, 'Untick all');
  none.onclick = () => { setPicks(cur.field, []); act.say(`Every ${one} is grey now. Tick up to eight to colour them.`); after(); };
  const done = el('button', { type: 'button', class: 'btn sm primary cp-done' }, 'Done');
  done.onclick = () => close(true);
  const foot = el('div', { class: 'cp-foot' }); foot.append(reset, none, done);
  box.setAttribute('aria-label', `Choose colours for ${label.toLowerCase()}`);
  box.replaceChildren(el('h2', { id: 'cpop-h' }, 'Choose colours'), el('p', { class: 'cp-hint', id: 'cpop-hint' }), find, list, el('p', { class: 'cp-more' }), foot);
  box.setAttribute('aria-describedby', 'cpop-hint');
  status(); fill();
}
const rows = () => [...box.querySelectorAll('.cp-row input')];
function rove(input) { for (const x of rows()) x.tabIndex = x === input ? 0 : -1; cur.active = input ? +input.dataset.k : null; }

function status() {
  const [, many] = nouns(cur.field), n = fieldColors(cur.field).size, picked = isPicked(cur.field);
  box.querySelector('.cp-hint').textContent = picked
    ? `${n} of 8 picked. They keep their colours on every page; everything else is grey.`
    : `Automatic: the biggest ${many} here are coloured. Tick another to swap it in for the smallest, or untick all to start from none.`;
  box.querySelector('.cp-reset').disabled = !picked;
  box.querySelector('.cp-none').disabled = picked && !n;
}

function fill() {
  const v = S.v, d = v.dims[cur.field], cm = fieldColors(cur.field), g = cur.g, q = cur.q, full = isPicked(cur.field) && cm.size >= 8;
  const list = box.querySelector('.cp-list'), had = list.contains(document.activeElement) ? cur.active : null, top = list.scrollTop;
  const name = (k) => d.name(k), text = d.full ? (k) => d.full(k).toLowerCase() : (k) => d.name(k).toLowerCase();
  const shown = [], seen = new Set();
  let matches = 0;
  for (const k of cur.rank) { if (q && !text(k).includes(q)) continue; matches++; if (shown.length < ROWS) { shown.push(k); seen.add(k); } }
  // coloured values are always listed, even when they are further down or have nothing in this selection
  for (const k of [...cm.keys()].sort((a, b) => cm.get(a) - cm.get(b))) if (!seen.has(k) && (!q || text(k).includes(q))) { shown.push(k); seen.add(k); }
  const out = shown.map((k) => {
    const slot = cm.get(k) || 0, on = !!slot, val = g.any[k] ? valOf(g.ms[k], g.plays[k]) : 0;
    const lab = el('label', { class: `cp-row${!on && full ? ' full' : ''}` });
    const box1 = el('input', { type: 'checkbox', 'data-k': k, tabindex: '-1' });
    box1.checked = on;
    if (!on && full) box1.setAttribute('aria-disabled', 'true');
    const share = g.any[k] ? pct(val / cur.total) : 'not in this selection';
    box1.setAttribute('aria-label', `${d.full ? d.full(k) : name(k)}, ${share}${on ? `, colour ${slot}` : ''}`);
    box1.addEventListener('click', (e) => {
      if (box1.getAttribute('aria-disabled') === 'true') { e.preventDefault(); act.say('Eight colours at most. Untick one first.'); return; }
    });
    box1.addEventListener('change', () => {
      cur.active = k;
      const r = togglePick(cur.field, k);
      const n = fieldColors(cur.field).size;
      act.say(r.on ? `${name(k)} coloured${r.out != null ? `, in place of ${name(r.out)}, which is grey now` : ''}. ${n} of 8 picked.` : r.on === null ? 'Eight colours at most. Untick one first.' : `${name(k)} back to grey. ${n} of 8 picked.`);
      after();
    });
    box1.addEventListener('focus', () => rove(box1));
    const nm = el('span', { class: 'cp-n' }); nm.append(el('span', { class: 'cp-n1' }, name(k)));
    if (d.sub) nm.append(el('span', { class: 'cp-n2' }, d.sub(k)));
    lab.append(box1, el('span', { class: `sw${slot ? ` c${slot}` : ''}`, 'aria-hidden': 'true' }), nm, el('span', { class: 'cp-v', 'aria-hidden': 'true' }, share));
    return lab;
  });
  list.replaceChildren(...out);
  if (!out.length) list.append(el('p', { class: 'cp-empty' }, `No ${nouns(cur.field)[1]} match.`));
  list.scrollTop = top;
  const [, many] = nouns(cur.field);
  box.querySelector('.cp-more').textContent = matches > ROWS ? `Showing the biggest ${ROWS} of ${matches.toLocaleString('en-US')} ${many}. Type to find others.` : '';
  const ins = rows(), keep = ins.find(x => +x.dataset.k === (had ?? cur.active)) || ins[0];
  rove(keep || null);
  if (had != null && keep) keep.focus({ preventScroll: true });
}
// After a change: update the popover now, then redraw the page behind it (which calls syncPicker again).
function after() {
  status(); fill();
  act.render({ quiet: true, keepPanel: true });
}
