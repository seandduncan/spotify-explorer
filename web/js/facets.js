// Facets in the DRUIDS manner: each group lists values with counts that follow Time/Plays. A group's counts ignore its
// own selection and respect every other filter, so you can see what picking another value would give. Clicking a
// value keeps only that value; the Include and Exclude buttons add to the selection or rule a value out.
import { S, act, store, isPlays, valOf, fmtAmount, pct } from './core.js';
import { el } from './charts.js';
import { mask, without, groupBy, KIND_NAMES, DOW, hourName } from './data.js';

const GROUPS = [
  ['kind', 'Type'], ['platform', 'Platform'], ['device', 'Device'], ['country', 'Country'],
  ['rstart', 'How plays started'], ['rend', 'How plays ended'], ['skipped', 'Skipped'], ['shuffle', 'Shuffle'],
  ['dow', 'Weekday'], ['hour', 'Hour of day'],
];
const open = new Set((() => { try { const x = JSON.parse(store.get('facetsOpen', 'null')); if (Array.isArray(x)) return x; } catch { /* corrupt */ } return ['kind', 'platform', 'skipped', 'shuffle']; })());
const more = new Set();

export function renderFacets(host) {
  const v = S.v, out = [];
  for (const [dk, title] of GROUPS) {
    const d = v.dims[dk];
    const idx = mask(v, without(S.f, dk));
    const g = groupBy(v, idx, d.col, d.size, S.thr);
    let keys = []; for (let k = d.ordered ? d.from : 0; k < d.size; k++) if (g.any[k]) keys.push(k);
    if (dk === 'kind' && keys.length < 2) continue; // only music: nothing to choose
    if (!keys.length && !(S.f.sets[dk]?.size || S.f.not[dk]?.size)) continue; // nothing here in this selection
    if (!d.ordered && dk !== 'kind') keys.sort((a, b) => valOf(g.ms[b], g.plays[b]) - valOf(g.ms[a], g.plays[a]));
    const inc = dk === 'kind' ? S.f.kinds : S.f.sets[dk], exc = S.f.not[dk];
    // shares are of the values you haven't ruled out
    const total = keys.reduce((t, k) => t + (exc?.has(k) ? 0 : valOf(g.ms[k], g.plays[k])), 0) || 1;
    const active = dk === 'kind' ? !(S.f.kinds.size === 1 && S.f.kinds.has(0)) : (inc?.size || exc?.size);
    const isOpen = open.has(dk) || active;
    const sec = el('section', { class: `facet${active ? ' active' : ''}` });
    const hb = el('button', { type: 'button', class: 'fhead', 'aria-expanded': String(!!isOpen), 'data-fk': `facet:${dk}` });
    hb.append(el('span', {}, title));
    if (active) hb.append(el('span', { class: 'fbadge' }, dk === 'kind' ? String(S.f.kinds.size) : String((inc?.size || 0) + (exc?.size || 0))));
    hb.onclick = () => { if (open.has(dk)) open.delete(dk); else open.add(dk); store.set('facetsOpen', JSON.stringify([...open])); renderFacets(host); host.querySelector(`[data-fk="facet:${dk}"]`)?.focus(); };
    sec.append(hb);
    if (isOpen) {
      const lim = more.has(dk) ? keys.length : 5;
      const ul = el('ul', { class: 'fvals', role: 'list' });
      for (const k of keys.slice(0, lim)) {
        const name = dk === 'kind' ? KIND_NAMES[k] : dk === 'dow' ? DOW[k] : dk === 'hour' ? hourName(k) : d.name(k);
        const on = !!inc?.has(k), off = !!exc?.has(k);
        const li = el('li', { class: `fv${on ? ' on' : ''}${off ? ' off' : ''}` });
        const main = el('button', { type: 'button', class: 'fpick', 'aria-pressed': String(on), 'data-fk': `facet:${dk}:${k}`, title: on ? (dk === 'kind' && S.f.kinds.size === 1 ? name : `Remove ${name}`) : off ? `Allow ${name}` : `Only ${name}` });
        const val = valOf(g.ms[k], g.plays[k]);
        main.append(el('span', { class: 'fbox', 'aria-hidden': 'true' }), el('span', { class: 'fname' }, name), el('span', { class: 'fcount' }, off ? '–' : fmtAmount(val)));
        const only = dk === 'kind' ? S.f.kinds.size === 1 : false;
        main.setAttribute('aria-label', `${name}, ${isPlays() ? `${fmtAmount(val)} plays` : fmtAmount(val)}, ${off ? '' : `${pct(val / total)}. `}${on ? (only ? 'Selected.' : 'Selected; press to remove.') : off ? 'Excluded; press to allow.' : 'Press to show only this.'}`);
        main.onclick = () => pick(dk, k, on);
        const acts = el('span', { class: 'facts' });
        const plus = el('button', { type: 'button', class: 'fact', 'aria-label': `${on ? 'Remove' : 'Include'} ${name}`, title: on ? `Remove ${name}` : `Include ${name} as well`, 'data-fk': `facet:${dk}:${k}:inc` }, on ? '×' : '+');
        plus.onclick = () => include(dk, k);
        acts.append(plus);
        if (dk !== 'kind') {
          const minus = el('button', { type: 'button', class: 'fact', 'aria-label': `${off ? 'Allow' : 'Exclude'} ${name}`, title: off ? `Allow ${name} again` : `Exclude ${name}`, 'data-fk': `facet:${dk}:${k}:exc` }, off ? '↺' : '−');
          minus.onclick = () => act.exclude(dk, k);
          acts.append(minus);
        }
        const bar = el('span', { class: 'fbar', 'aria-hidden': 'true' }); const i = el('i'); i.style.width = `${off ? 0 : (val / total) * 100}%`; bar.append(i);
        li.append(main, acts, bar);
        ul.append(li);
      }
      sec.append(ul);
      if (keys.length > 5) {
        const m = el('button', { type: 'button', class: 'link sm', 'data-fk': `facet:${dk}:more` }, more.has(dk) ? 'Show fewer' : `Show all ${keys.length}`);
        m.onclick = () => { if (more.has(dk)) more.delete(dk); else more.add(dk); renderFacets(host); host.querySelector(`[data-fk="facet:${dk}:more"]`)?.focus(); };
        sec.append(m);
      }
    }
    out.push(sec);
  }
  host.replaceChildren(...out);
}

// The value itself: not selected → only this; selected → remove it (others stay); excluded → allow it again.
function pick(dk, k, on) {
  if (dk === 'kind') {
    if (!on) { S.f.kinds = new Set([k]); act.render(); return; }
    include(dk, k); return;
  }
  if (S.f.not[dk]?.has(k)) { act.exclude(dk, k); return; }
  if (on) S.f.sets[dk].delete(k); else S.f.sets[dk] = new Set([k]);
  act.render();
}
function include(dk, k) {
  if (dk === 'kind') {
    if (S.f.kinds.has(k)) { if (S.f.kinds.size > 1) S.f.kinds.delete(k); else { act.say('At least one type stays on.'); return; } } else S.f.kinds.add(k);
    act.render(); return;
  }
  act.toggle(dk, k);
}
