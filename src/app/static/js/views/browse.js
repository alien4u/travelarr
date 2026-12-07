import {
  S, api, errorPanel, h, nav, onCleanup, queue, view,
} from '../core.js';
import {
  card, paintPick, pickToggle, picking, reconcile,
} from '../pick.js';

export async function renderWatchlist() {
  const rid = S.rid;
  view.replaceChildren(h('div', { class: 'spinner' }));
  let items;
  try { ({ items } = await api('/api/watchlist')); }
  catch (e) { if (rid === S.rid) view.replaceChildren(errorPanel(e, nav.render)); return; }
  if (rid !== S.rid) return;
  reconcile(items, true);
  const copyable = items.filter(i => i.ratingKey && !(typeof i.copy === 'string' && i.copy !== 'failed'));
  const copyAll = h('button', { class: 'btn small primary', disabled: !copyable.length }, 'Copy all (unwatched)');
  copyAll.onclick = async () => {
    if (!confirm(`Copy ${copyable.length} watchlist title(s)? Shows copy their unwatched episodes.`)) return;
    await queue(copyable.map(i => i.ratingKey), 'unwatched', 'watchlist');
    nav.render();
  };
  view.replaceChildren(
    h('div', { class: 'bar' },
      h('div', { class: 'grow muted small' }, `${items.length} on your Plex watchlist. Add titles from any Plex app, then refresh.`),
      h('button', { class: 'btn small', onclick: nav.render }, 'Refresh'), items.length ? pickToggle() : null, copyAll),
    items.length ? h('div', { class: 'grid' }, items.map(i => card(i)))
      : h('div', { class: 'empty' }, 'Your watchlist is empty.'),
    h('div', { class: 'pick-slot' }));
  paintPick();
}

export async function renderLibrary(type) {
  const rid = S.rid;
  view.replaceChildren(h('div', { class: 'spinner' }));
  try { if (!S.libs) S.libs = (await api('/api/libraries')).libraries; }
  catch (e) { if (rid === S.rid) view.replaceChildren(errorPanel(e, nav.render)); return; }
  if (rid !== S.rid) return;
  const libs = S.libs.filter(l => l.type === type);
  if (!libs.length) return view.replaceChildren(h('div', { class: 'empty' }, `No ${type === 'movie' ? 'movie' : 'TV'} libraries on this server.`));
  const key = libs.some(l => l.key === S.lib[type]) ? S.lib[type] : libs[0].key;
  S.lib[type] = key;
  const sel = libs.length > 1 ? h('select', {
    class: 'lib-select',
    onchange: e => {
      S.lib[type] = e.target.value;
      const p = picking();
      if (p) { p.items.clear(); p.last = null; }  // never keep titles from a library that is not on screen
      nav.render();
    },
  }, libs.map(l => h('option', { value: l.key, selected: l.key === key }, l.title))) : null;
  const search = h('input', { type: 'search', placeholder: `Search ${libs.find(l => l.key === key).title}`, value: S.q[type] || '' });
  const sort = S.sort[type] || 'title';
  const order = h('div', { class: 'seg', role: 'group', 'aria-label': 'Order' },
    [['title', 'A-Z'], ['recent', 'Recently added']].map(([v, label]) => h('button', {
      type: 'button', class: v === sort ? 'on' : null, 'aria-pressed': String(v === sort),
      onclick: () => { if (v !== sort) { S.sort[type] = v; nav.render(); } },
    }, label)));
  const grid = h('div', { class: 'grid' });
  const more = h('div', { class: 'more' });
  let start = 0, debounce = null;
  const size = 60;
  onCleanup(() => clearTimeout(debounce));

  async function load(reset) {
    if (rid !== S.rid) return;
    if (reset) { start = 0; grid.replaceChildren(); }
    more.replaceChildren(h('div', { class: 'spinner' }));
    const q = S.q[type] || '';
    let d;
    try { d = await api(`/api/library/${key}?start=${start}&size=${size}&sort=${sort}${q ? `&q=${encodeURIComponent(q)}` : ''}`); }
    catch (e) { if (rid === S.rid) more.replaceChildren(errorPanel(e, () => load(reset))); return; }
    if (rid !== S.rid || (S.q[type] || '') !== q) return;
    reconcile(d.items, false);
    const frag = document.createDocumentFragment();
    d.items.forEach(i => frag.append(card(i, sort === 'recent')));
    grid.append(frag);
    paintPick();
    start += d.items.length;
    more.replaceChildren();
    const hasMore = d.total == null ? d.items.length === size : start < d.total;
    if (hasMore) more.append(h('button', { class: 'btn', onclick: () => load(false) }, 'Load more'));
    if (!grid.children.length) more.append(h('div', { class: 'empty' }, q ? 'No matches.' : 'This library is empty.'));
  }
  search.oninput = () => {
    S.q[type] = search.value.trim();  // kept at once, so switching the order keeps what was typed
    clearTimeout(debounce);
    debounce = setTimeout(() => load(true), 350);
  };
  view.replaceChildren(h('div', { class: 'bar' }, sel, order, pickToggle(), h('div', { class: 'grow' }, search)),
    grid, more, h('div', { class: 'pick-slot' }));
  paintPick();
  load(true);
}
