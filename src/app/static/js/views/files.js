import {
  S, api, dev, errorPanel, fmtBytes, h, nav, post, toast, view,
} from '../core.js';

const MAX_SELECT = 500;  // the delete API's limit per request

function totalOf(entries) {
  return entries.reduce((a, e) => ({ size: a.size + e.size, files: a.files + e.files, complete: a.complete && e.complete }),
    { size: 0, files: 0, complete: true });
}
// A total that is only a lower bound always says so.
const amount = t => `${t.complete ? '' : 'at least '}${fmtBytes(t.size)}`;
const fileCount = t => `${t.files}${t.complete ? '' : '+'} file${t.files === 1 && t.complete ? '' : 's'}`;

function fileRow(e, boxes, toggle) {
  let cb = null;
  if (e.deletable) {
    cb = h('input', { type: 'checkbox', 'aria-label': `Select ${e.name}` });
    cb.onchange = () => toggle(e, cb.checked);
    boxes.set(e.path, cb);
  }
  const name = e.dir
    ? h('button', { class: 'linkish', type: 'button', onclick: () => { S.path = e.path; nav.render(); } }, e.name)
    : e.name;
  const meta = !e.dir ? fmtBytes(e.size)
    : !e.complete && !e.size && !e.files ? 'size not counted' : `${amount(e)} · ${fileCount(e)}`;
  return h('div', { class: 'row' }, cb,
    h('span', { class: `ico ${e.dir ? 'dir' : 'file'}` }),
    h('div', { class: 'main' },
      h('div', { class: 'title' }, name),
      h('div', { class: 'small muted' }, meta,
        e.partial ? [' ', h('span', { class: 'chip' }, 'partial download')] : null,
        e.link ? [' ', h('span', { class: 'chip' }, 'link')] : null)));
}

export async function renderFiles() {
  const rid = S.rid;
  const path = S.path;
  view.replaceChildren(h('div', { class: 'spinner' }));
  let d;
  try { d = await api(`/api/files?path=${encodeURIComponent(path)}`); }
  catch (e) {
    if (rid !== S.rid) return;
    if (e.code === 'missing' && path) { S.path = ''; return nav.render(); }
    return view.replaceChildren(errorPanel(e, nav.render));
  }
  if (rid !== S.rid) return;
  const entries = [...d.entries];
  const sel = new Map();
  const boxes = new Map();
  const summary = h('p', { class: 'muted small' });
  const list = h('div', { class: 'list' });
  const more = h('div', { class: 'more' });
  const delBtn = h('button', { class: 'btn danger' });

  const refresh = () => {
    for (const [p, cb] of boxes) cb.checked = sel.has(p);
    const t = totalOf([...sel.values()]);
    delBtn.textContent = sel.size ? `Delete ${sel.size} selected · ${amount(t)}` : 'Select items to delete';
    delBtn.disabled = !sel.size;
    const all = totalOf(entries);
    const free = d.disk ? ` · ${fmtBytes(d.disk.free)} free of ${fmtBytes(d.disk.total)}` : '';
    summary.textContent = (entries.length < d.total
      ? `Showing ${entries.length} of ${d.total} items · ${amount(all)} in those`
      : `${d.total} item${d.total === 1 ? '' : 's'} · ${amount(all)}`) + free;
  };
  const toggle = (e, on) => {
    if (on && !sel.has(e.path) && sel.size >= MAX_SELECT) toast(`Select at most ${MAX_SELECT} at a time`);
    else if (on) sel.set(e.path, e);
    else sel.delete(e.path);
    refresh();
  };
  const pickAll = () => {
    const all = entries.filter(e => e.deletable);
    sel.clear();
    all.slice(0, MAX_SELECT).forEach(e => sel.set(e.path, e));
    if (all.length > MAX_SELECT) toast(`Selected the first ${MAX_SELECT}; delete them, then select the rest`);
    refresh();
  };
  const paintMore = () => more.replaceChildren(entries.length < d.total
    ? h('button', { class: 'btn', onclick: loadMore }, 'Load more') : '');
  async function loadMore() {
    more.replaceChildren(h('div', { class: 'spinner' }));
    let p;
    try { p = await api(`/api/files?path=${encodeURIComponent(path)}&offset=${entries.length}&token=${d.token}`); }
    catch (e) {
      if (rid !== S.rid) return;
      if (e.code === 'changed') { toast('The folder changed, reloaded'); return nav.render(); }
      if (e.code === 'missing') { S.path = ''; return nav.render(); }
      return more.replaceChildren(errorPanel(e, loadMore));
    }
    if (rid !== S.rid) return;
    entries.push(...p.entries);
    d.disk = p.disk;
    const frag = document.createDocumentFragment();
    p.entries.forEach(e => frag.append(fileRow(e, boxes, toggle)));
    list.append(frag);
    paintMore();
    refresh();
  }
  delBtn.onclick = async () => {
    const items = [...sel.values()];
    const t = totalOf(items);
    const what = items.length === 1 ? `"${items[0].name}"` : `${items.length} items`;
    if (!confirm(`Delete ${what} from ${dev()}? ${amount(t)} in ${fileCount(t)}. `
      + 'Queued downloads inside are cancelled. This cannot be undone.')) return;
    delBtn.disabled = true;
    try {
      const r = await post('/api/files/delete', { paths: items.map(e => e.path) });
      toast(r.errors.length ? `Deleted ${r.deleted} of ${items.length}. ${r.errors[0].path}: ${r.errors[0].error}`
        : `Deleted ${r.deleted} item(s) · ${fmtBytes(r.bytes)} of data`);
    } catch (e) {
      toast(e.message);
      if (e.code !== 'missing') { delBtn.disabled = false; return; }
    }
    S.dirty = true;
    nav.refreshState();
    nav.render();
  };

  const parts = path ? path.split('/') : [];
  const crumbs = h('nav', { class: 'crumbs grow', 'aria-label': 'Folder' },
    parts.length ? h('button', { class: 'linkish', type: 'button', onclick: () => { S.path = ''; nav.render(); } }, 'Media')
      : h('span', {}, 'Media'),
    parts.map((p, i) => [h('span', { class: 'muted' }, '›'), i === parts.length - 1 ? h('span', {}, p)
      : h('button', {
        class: 'linkish', type: 'button', onclick: () => { S.path = parts.slice(0, i + 1).join('/'); nav.render(); },
      }, p)]));
  const frag = document.createDocumentFragment();
  entries.forEach(e => frag.append(fileRow(e, boxes, toggle)));
  list.append(frag);
  if (!entries.length) list.append(h('div', { class: 'empty' }, 'This folder is empty.'));
  const deletable = entries.some(e => e.deletable);
  refresh();
  paintMore();
  view.replaceChildren(...[
    h('div', { class: 'bar' }, crumbs,
      h('button', { class: 'btn small', onclick: () => nav.openResync(path) }, 'Re-sync from Plex'),
      h('button', { class: 'btn small', onclick: nav.render }, 'Refresh')),
    summary,
    parts.length ? null : h('p', { class: 'muted small' }, 'Library folders cannot be deleted here. Open one to delete what is inside.'),
    list, more,
    deletable ? h('div', { class: 'files-actions' },
      h('button', { class: 'btn small', onclick: pickAll }, 'All'),
      h('button', { class: 'btn small', onclick: () => { sel.clear(); refresh(); } }, 'None'),
      h('span', { class: 'grow' }), delBtn) : null,
  ].filter(Boolean));
}
