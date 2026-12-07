import {
  $, S, badgeFor, dev, fmtAdded, fmtBytes, h, nav, poster, queue, statusOf, toast, view,
} from './core.js';

export function card(item, recent) {
  const p = poster(item);
  const b = badgeFor(item);
  if (b) p.append(b);
  let sub = item.year || '';
  if (item.type === 'show' && item.episodes != null) sub = `${item.unwatched} unwatched of ${item.episodes}`;
  if (item.type === 'movie' && (item.size || recent)) {
    sub = [recent ? item.addedAt && fmtAdded(item.addedAt) : item.year, item.size && fmtBytes(item.size)]
      .filter(Boolean).join(' · ');
  }
  if (item.inLibrary === false) sub = 'Not in your library';
  p.append(h('span', { class: 'tick' }));
  const el = h('button', { class: 'card', type: 'button', onclick: e => cardClick(item, el, e) },
    p, h('div', { class: 't' }, item.title), h('div', { class: 's' }, sub));
  el.dataset.rk = item.ratingKey || '';
  el.item = item;
  return el;
}

// One selection at a time, for the tab it was started on. S.pick.busy locks it
// while its copy request runs.
const MAX_PICK = 100;  // the server takes at most 200 titles per request
const pickable = i => !!i.ratingKey && (i.type === 'show' || !i.copy || i.copy === 'failed');
export const picking = () => (S.pick && S.pick.tab === S.tab ? S.pick : null);

function whyNot(i) {
  if (!i.ratingKey) return 'Not in your Plex library';
  return ({ done: `Already on ${dev()}`, queued: 'Already queued', downloading: 'Copying now' })[i.copy] || statusOf(i.copy)[0];
}

function addPicks(items) {
  const p = S.pick;
  for (const i of items) {
    if (p.items.has(i.ratingKey)) continue;
    if (p.items.size >= MAX_PICK) return false;
    p.items.set(i.ratingKey, i);
  }
  return true;
}

function cardClick(item, el, e) {
  const p = picking();
  if (!p) return item.ratingKey ? nav.openItem(item.ratingKey) : toast('Not in your Plex library, nothing to copy');
  if (p.busy) return;
  if (!pickable(item)) return toast(whyNot(item));
  const cards = [...view.querySelectorAll('.card')];
  const from = e.shiftKey && p.last ? cards.findIndex(c => c.dataset.rk === p.last) : -1;
  if (from >= 0) {
    const to = cards.indexOf(el);
    const range = cards.slice(Math.min(from, to), Math.max(from, to) + 1).map(c => c.item).filter(pickable);
    if (!addPicks(range)) toast(`Select at most ${MAX_PICK} titles at a time`);
  } else if (p.items.has(item.ratingKey)) {
    p.items.delete(item.ratingKey);
  } else if (!addPicks([item])) {
    toast(`Select at most ${MAX_PICK} titles at a time`);
  }
  p.last = item.ratingKey;
  paintPick();
}

// After a load: refresh the selected titles that came back and drop those that
// can no longer be copied. A complete list (the Watchlist) also drops the ones
// that are not in it any more.
export function reconcile(items, complete) {
  const p = picking();
  if (!p || p.busy) return;
  const seen = new Map(items.filter(i => i.ratingKey).map(i => [i.ratingKey, i]));
  let dropped = 0;
  for (const rk of [...p.items.keys()]) {
    const now = seen.get(rk);
    if (now && pickable(now)) p.items.set(rk, now);
    else if (now || complete) { p.items.delete(rk); dropped++; }
  }
  if (dropped) toast(dropped === 1 ? '1 selected title is no longer available and was unselected'
    : `${dropped} selected titles are no longer available and were unselected`);
}

export function pickToggle() {
  return h('button', {
    class: 'btn small pick-toggle', type: 'button',
    onclick: () => {
      const p = picking();
      if (p && p.busy) return;
      S.pick = p ? null : { tab: S.tab, items: new Map(), last: null, mode: 'unwatched', busy: false };
      paintPick();
    },
  }, 'Select');
}

function pickSummary(p) {
  const all = [...p.items.values()];
  const movies = all.filter(i => i.type !== 'show');
  const shows = all.length - movies.length;
  if (!all.length) return 'No titles selected';
  const parts = [];
  if (movies.length) {
    const bytes = movies.reduce((a, i) => a + (i.size || 0), 0);
    const some = movies.some(i => i.size == null) ? 'at least ' : '';
    parts.push(`${movies.length} movie${movies.length === 1 ? '' : 's'} · ${some}${fmtBytes(bytes)}`);
  }
  if (shows) parts.push(`${shows} show${shows === 1 ? '' : 's'}`);
  return parts.join(' + ');
}

function selectShown() {
  const items = [...view.querySelectorAll('.card')].map(c => c.item).filter(pickable);
  if (!addPicks(items)) toast(`Selected the first ${MAX_PICK}; copy them, then select the rest`);
  paintPick();
}

async function pickCopy() {
  const p = picking();
  if (!p || p.busy || !p.items.size) return;
  p.busy = true;
  paintPick();
  const r = await queue([...p.items.keys()], p.mode, p.tab === 'watchlist' ? 'watchlist' : 'browse');
  p.busy = false;
  if (S.pick !== p) return;  // tab switched or a new selection started: only the toast applies
  if (r) { S.pick = null; nav.render(); }
  else paintPick();
}

// Repaints the Select button, the cards and the action bar from S.pick.
export function paintPick() {
  const p = picking();
  const busy = !!(p && p.busy);
  for (const t of view.querySelectorAll('.pick-toggle')) {
    t.classList.toggle('on', !!p);
    t.setAttribute('aria-pressed', String(!!p));
    t.disabled = busy;
  }
  for (const s of view.querySelectorAll('.lib-select')) s.disabled = busy;
  for (const c of view.querySelectorAll('.card')) {
    const on = !!p && p.items.has(c.dataset.rk);
    c.classList.toggle('picking', !!p);
    c.classList.toggle('picked', on);
    c.classList.toggle('off', !!p && !pickable(c.item));
    if (p) c.setAttribute('aria-pressed', String(on));
    else c.removeAttribute('aria-pressed');
  }
  const slot = $('.pick-slot', view);
  if (!slot) return;
  if (!p) return slot.replaceChildren();
  const shows = [...p.items.values()].some(i => i.type === 'show');
  const mode = shows ? h('div', { class: 'seg', role: 'group', 'aria-label': 'Episodes of selected shows' },
    [['unwatched', 'Unwatched episodes'], ['all', 'All episodes']].map(([v, label]) => h('button', {
      type: 'button', class: v === p.mode ? 'on' : null, 'aria-pressed': String(v === p.mode), disabled: busy,
      onclick: () => { p.mode = v; paintPick(); },
    }, label))) : null;
  const n = p.items.size;
  slot.replaceChildren(h('div', { class: 'files-actions' },
    h('div', { class: 'grow small' }, pickSummary(p)), mode,
    h('button', { class: 'btn small', disabled: busy, onclick: selectShown }, 'Select all shown'),
    h('button', { class: 'btn small', disabled: busy || !n, onclick: () => { p.items.clear(); p.last = null; paintPick(); } }, 'Clear'),
    h('button', { class: 'btn small', disabled: busy, onclick: () => { S.pick = null; paintPick(); } }, 'Cancel'),
    h('button', { class: 'btn primary', disabled: busy || !n, onclick: pickCopy },
      busy ? 'Queuing...' : n ? `Copy ${n} to ${dev()}` : 'Select titles to copy')));
}
