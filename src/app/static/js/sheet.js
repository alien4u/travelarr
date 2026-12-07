import {
  $, MEDIA_VERSIONS, S, api, dev, errorPanel, fmtBytes, fmtTime, h, jobTitle, nav, pad,
  post, poster, queue, removedToast, statusOf, toast,
} from './core.js';

export function openSheet(...nodes) {
  $('#sheet-body').replaceChildren(...nodes.flat(Infinity).filter(n => n != null && n !== false));
  $('#sheet').hidden = false;
  document.body.style.overflow = 'hidden';
}

export function closeSheet() {
  S.sheetRid++;
  $('#sheet').hidden = true;
  document.body.style.overflow = '';
  if (S.dirty && ['watchlist', 'movies', 'tv'].includes(S.tab)) { S.dirty = false; nav.render(); }
}

const stillOpen = srid => srid === S.sheetRid && !$('#sheet').hidden;
function afterAction(srid, onOpen) {
  if (stillOpen(srid)) return onOpen();
  if (S.dirty && ['watchlist', 'movies', 'tv'].includes(S.tab)) { S.dirty = false; nav.render(); }
}

// version: the version choice for this title page and the copy it starts (the setting when unset)
export async function openItem(rk, version) {
  const srid = ++S.sheetRid;
  openSheet(h('div', { class: 'spinner' }));
  let d;
  try { d = await api(`/api/item/${rk}${version ? `?mediaVersion=${encodeURIComponent(version)}` : ''}`); }
  catch (e) {
    if (srid === S.sheetRid) openSheet(errorPanel(e, () => openItem(rk, version)));
    return;
  }
  if (srid !== S.sheetRid) return;
  d.mediaVersion = version || S.state.mediaVersion;
  const meta = [d.year, d.size ? fmtBytes(d.size) : null,
    d.type === 'show' ? `${d.episodes} episodes, ${d.unwatched} unwatched` : null].filter(Boolean).join(' · ');
  const head = h('div', { class: 'detail-head' }, poster(d, 220, 330),
    h('div', {}, h('h1', {}, d.title), h('div', { class: 'muted small' }, meta),
      h('p', { class: 'summary' }, d.summary || '')));
  const pick = h('select', { onchange: () => openItem(rk, pick.value) },
    ...MEDIA_VERSIONS.map(([v, text]) => h('option', { value: v, selected: v === d.mediaVersion }, text)));
  const canCopy = d.type === 'show' || !d.copy || d.copy === 'failed';
  const versions = d.versions > 1 && canCopy ? h('label', { class: 'small muted' }, 'Versions to copy ', pick) : null;
  openSheet(head, versions, d.type === 'show' ? showBody(d) : videoBody(d), historyBlock(d.history));
}

function videoBody(d) {
  const st = d.copy;
  const actions = h('div', { class: 'sticky-actions' });
  const active = (d.history || []).filter(j => j.status === 'queued' || j.status === 'downloading');
  if (!st || st === 'failed') {
    actions.append(h('button', {
      class: 'btn primary',
      onclick: async () => {
        const srid = S.sheetRid;
        await queue([d.ratingKey], 'all', 'browse', undefined, d.mediaVersion);
        afterAction(srid, () => openItem(d.ratingKey, d.mediaVersion));
      },
    }, `Copy to ${dev()} · ${fmtBytes(d.size)}`));
  } else {
    actions.append(h('span', { class: `chip ${st}` }, statusOf(st)[0]));
    if (active.length) actions.append(h('button', {
      class: 'btn small',
      onclick: async () => {
        const srid = S.sheetRid;
        try {
          for (const j of active) await post(`/api/jobs/${j.id}/cancel`);
          S.dirty = true;
          afterAction(srid, () => openItem(d.ratingKey));
        } catch (e) { toast(e.message); }
      },
    }, 'Cancel'));
  }
  const resync = resyncButton(d);
  if (resync) actions.append(resync);
  if (d.optimize && (!st || st === 'failed')) actions.append(optimizeControl(d));
  if (st === 'done') actions.append(h('button', {
    class: 'btn small danger',
    onclick: async () => {
      if (!confirm(`Delete "${d.title}" from ${dev()}?`)) return;
      const srid = S.sheetRid;
      try {
        const r = await post('/api/remove', { ratingKeys: [d.ratingKey], serverId: S.state.serverId });
        S.dirty = true;
        removedToast(r.results);
        afterAction(srid, () => openItem(d.ratingKey));
      } catch (e) { toast(e.message); }
    },
  }, `Remove from ${dev()}`));
  return h('div', {},
    (d.parts || []).map(p => h('div', { class: 'mono muted' }, `${dev()}: ${p.dest}`)),
    actions);
}

// Every version is above the cap: ask Plex to make one (its Optimize), then show its
// progress until the new version is there and the page can copy it.
function optimizeControl(d) {
  const o = d.optimize, server = S.state.serverName || 'Plex', serverId = S.state.serverId;
  const dv7 = o.dolbyVision === 7 && `This is Dolby Vision profile 7 (a UHD Blu-ray), and Plex's conversions `
    + 'of it have come out with no video. A 1080p release, or converting it with Tdarr or HandBrake, works better.';
  if (o.state === 'available') {
    const btn = h('button', {
      class: 'btn small', title: `Plex transcodes it on ${server} into a ${o.label} version beside the original`,
      onclick: async () => {
        if (dv7 && !confirm(`${dv7} Ask ${server} anyway?`)) return;
        const srid = S.sheetRid;
        btn.disabled = true;
        try {
          await post('/api/optimize', { ratingKey: d.ratingKey, mediaVersion: o.cap, serverId });
          toast(`Asked ${server} to make a ${o.label} version`);
        } catch (e) { toast(e.message); }
        afterAction(srid, () => openItem(d.ratingKey, d.mediaVersion));
      },
    }, `Make ${o.label} version on ${server}`);
    const notes = [dv7, o.noVideo && `The version ${server} made before has no video (its conversion failed), `
      + 'so it is never copied. Delete it in Plex (Settings › Optimized Versions) before making another.'];
    const all = document.createDocumentFragment();
    all.append(btn, ...notes.filter(Boolean).map(n => h('p', { class: 'small warn' }, n)));
    return all;
  }
  const text = p => `Making ${o.label} on ${server}${p == null ? ' (queued)' : ` · ${p}%`}`;
  const chip = h('span', { class: 'chip busy' }, text(o.progress));
  const shown = () => chip.isConnected && !$('#sheet').hidden && S.state.serverId === serverId;
  const poll = async () => {
    if (!shown()) return;
    if (document.hidden) { setTimeout(poll, 15000); return; }
    try {
      const n = await api(`/api/item/${d.ratingKey}?mediaVersion=${encodeURIComponent(o.cap)}`);
      if (!shown()) return;
      if (!n.optimize || n.optimize.state !== 'optimizing') return openItem(d.ratingKey, d.mediaVersion);
      chip.textContent = text(n.optimize.progress);
    } catch { /* try again next time */ }
    if (shown()) setTimeout(poll, 15000);
  };
  setTimeout(poll, 15000);
  return chip;
}

function showBody(d) {
  const eligible = e => !e.copy || e.copy === 'failed';
  const eps = d.seasons.flatMap(s => s.episodes);
  const sel = new Set(eps.filter(e => eligible(e) && !e.watched).map(e => e.ratingKey));
  const boxes = new Map();
  const seasonBoxes = [];
  const copyBtn = h('button', { class: 'btn primary' });
  const refresh = () => {
    let bytes = 0;
    for (const e of eps) if (sel.has(e.ratingKey)) bytes += e.size || 0;
    for (const [rk, cb] of boxes) cb.checked = sel.has(rk);
    for (const { cb, sEl } of seasonBoxes) {
      if (!sEl.length) { cb.checked = false; cb.indeterminate = false; continue; }
      const n = sEl.filter(e => sel.has(e.ratingKey)).length;
      cb.checked = n === sEl.length;
      cb.indeterminate = n > 0 && n < sEl.length;
    }
    copyBtn.textContent = sel.size ? `Copy ${sel.size} episode(s) · ${fmtBytes(bytes)}` : 'Select episodes';
    copyBtn.disabled = !sel.size;
  };
  copyBtn.onclick = async () => {
    const srid = S.sheetRid;
    copyBtn.disabled = true;
    await queue([d.ratingKey], 'all', 'browse', [...sel], d.mediaVersion);
    afterAction(srid, () => openItem(d.ratingKey, d.mediaVersion));
  };
  const pick = fn => () => { sel.clear(); eps.filter(e => eligible(e) && fn(e)).forEach(e => sel.add(e.ratingKey)); refresh(); };
  const onDevice = eps.filter(e => e.copy === 'done').length;
  const busy = eps.filter(e => e.copy === 'queued' || e.copy === 'downloading').length;

  const seasons = d.seasons.map(s => {
    const sEl = s.episodes.filter(eligible);
    const scb = h('input', { type: 'checkbox', disabled: !sEl.length });
    scb.onchange = () => { sEl.forEach(e => (scb.checked ? sel.add(e.ratingKey) : sel.delete(e.ratingKey))); refresh(); };
    seasonBoxes.push({ cb: scb, sEl });
    const done = s.episodes.filter(e => e.copy === 'done').length;
    const sTitle = s.title || `Season ${s.index}`;
    return h('div', { class: 'season' },
      h('label', { class: 'season-h' }, scb, sTitle,
        h('span', { class: 'muted small grow' }, `${s.episodes.length} ep${done ? ` · ${done} on ${dev()}` : ''}`)),
      s.episodes.map(e => {
        const cb = h('input', { type: 'checkbox', disabled: !eligible(e) });
        cb.onchange = () => { cb.checked ? sel.add(e.ratingKey) : sel.delete(e.ratingKey); refresh(); };
        boxes.set(e.ratingKey, cb);
        return h('label', { class: `ep${e.watched ? ' watched' : ''}` }, cb,
          h('span', { class: 'n' }, `E${pad(e.index)}`),
          h('span', { class: 'et' }, e.title),
          e.copy ? h('span', { class: `chip ${e.copy}` }, statusOf(e.copy)[0])
            : e.watched ? h('span', { class: 'chip' }, 'Watched') : null,
          h('span', { class: 'sz' }, fmtBytes(e.size)));
      }));
  });

  const removeBtn = onDevice || busy ? h('button', {
    class: 'btn small danger',
    onclick: async () => {
      if (!confirm(`Delete all ${onDevice} episode(s) of "${d.title}" from ${dev()}${busy ? ' and cancel the queued ones' : ''}?`)) return;
      const srid = S.sheetRid;
      try {
        const r = await post('/api/remove', { showKeys: [d.ratingKey], serverId: S.state.serverId });
        S.dirty = true;
        removedToast(r.results);
        afterAction(srid, () => openItem(d.ratingKey));
      } catch (e) { toast(e.message); }
    },
  }, `Remove show from ${dev()}`) : null;

  refresh();
  return h('div', {},
    h('div', { class: 'bar' },
      h('span', { class: 'muted small grow' }, [onDevice && `${onDevice} on ${dev()}`, busy && `${busy} queued`].filter(Boolean).join(' · ') || `Nothing on ${dev()} yet`),
      h('button', { class: 'btn small', onclick: pick(e => !e.watched) }, 'Unwatched'),
      h('button', { class: 'btn small', onclick: pick(() => true) }, 'All'),
      h('button', { class: 'btn small', onclick: pick(() => false) }, 'None')),
    seasons,
    h('div', { class: 'sticky-actions' }, copyBtn, resyncButton(d), removeBtn));
}

function resyncButton(d) {
  return d.nasFolder ? h('button', {
    class: 'btn small', onclick: () => openResync(d.nasFolder, () => openItem(d.ratingKey)),
  }, 'Re-sync from Plex') : null;
}

const RESYNC_ACT = ['upgraded', 'changed', 'absent'];

function resyncLine(i) {
  if (i.video) {
    const name = i.kind === 'upgraded' ? ` (${i.video.to.file})` : '';
    return `${i.versionChange ? 'other version' : 'new version'}: ${fmtBytes(i.video.from.size)} -> ${fmtBytes(i.video.to.size)}${name}`;
  }
  return (i.reason || i.kind).replace('the NAS', dev()) + (i.watched ? ' · watched' : '');
}

export async function openResync(path, back = closeSheet) {
  const srid = ++S.sheetRid;
  const head = h('div', { class: 'detail-head' }, h('div', {},
    h('h1', {}, `Re-sync ${path ? path.split('/').pop() : `everything on ${dev()}`}`),
    h('div', { class: 'muted small' }, `Compares the videos on ${dev()} with Plex.`)));
  const backBtn = h('button', { class: 'btn small', onclick: () => back() }, 'Back');
  openSheet(head, h('div', { class: 'spinner' }), h('p', { class: 'muted small' }, 'Checking...'));
  let d;
  try { d = await post('/api/resync/check', { path }); }
  catch (e) {
    if (srid === S.sheetRid) openSheet(head, errorPanel(e, () => openResync(path, back)), backBtn);
    return;
  }
  if (srid !== S.sheetRid) return;
  if (!d.checked && !d.items.length) {
    return openSheet(head, h('div', { class: 'empty' }, 'No videos from Plex in this folder.'), backBtn);
  }
  const act = d.items.filter(i => RESYNC_ACT.includes(i.kind));
  const rest = d.items.filter(i => !RESYNC_ACT.includes(i.kind));
  const sel = new Set(act.filter(i => !i.versionChange && !(i.kind === 'absent' && i.watched)).map(i => i.ratingKey));
  const btn = h('button', { class: 'btn primary' });
  const subs = h('input', { type: 'checkbox', checked: !act.length && !!d.unchanged });
  const paint = () => {
    const bytes = act.filter(i => sel.has(i.ratingKey)).reduce((a, i) => a + (i.videoBytes || 0), 0);
    btn.textContent = `Re-sync${bytes ? ` · ${fmtBytes(bytes)} of video` : ''}`;
    btn.disabled = !sel.size && !subs.checked;
  };
  subs.onchange = paint;
  btn.onclick = async () => {
    btn.disabled = true;
    btn.textContent = 'Queuing...';
    try {
      const r = await post('/api/resync/apply', { path, serverId: d.serverId, ratingKeys: [...sel], subtitles: subs.checked });
      const parts = [r.upgrades && `${r.upgrades} new version(s)`, r.redownloads && `${r.redownloads} to copy again`,
        r.copies && `${r.copies} to copy`, r.refreshes && `subtitles of ${r.refreshes}`].filter(Boolean);
      toast(parts.length ? `Queued ${parts.join(', ')}${r.videoBytes ? ` · ${fmtBytes(r.videoBytes)}` : ''}`
        : 'Nothing to sync any more');
      if (r.warning) setTimeout(() => toast(r.warning), 3600);
      S.dirty = true;
      nav.refreshState();
      afterAction(srid, () => back());
    } catch (e) { toast(e.message); if (stillOpen(srid)) paint(); }
  };
  const rows = act.map(i => {
    const cb = h('input', { type: 'checkbox', checked: sel.has(i.ratingKey) });
    cb.onchange = () => { cb.checked ? sel.add(i.ratingKey) : sel.delete(i.ratingKey); paint(); };
    return h('label', { class: 'ep rs' }, cb, h('span', { class: 'et' }, h('b', {}, i.label), ` · ${resyncLine(i)}`));
  });
  const others = rest.map(i => h('div', { class: 'ep rs muted' }, h('span', { class: 'n' }),
    h('span', { class: 'et' }, h('b', {}, i.label), ` · ${resyncLine(i)}`)));
  paint();
  openSheet(head,
    h('p', { class: 'muted small' }, [`${d.checked} checked`, act.length && `${act.length} video(s) to update`,
      d.unchanged && `${d.unchanged} up to date`,
      d.unverified && `${d.unverified} matched by name and size only (Plex did not send their bytes)`,
      rest.length && `${rest.length} not synced`].filter(Boolean).join(' · ')),
    act.length ? rows : h('div', { class: 'empty' }, rest.length ? 'No video needs an update.' : 'Every video is up to date.'),
    d.unchanged ? h('label', { class: 'ep rs' }, subs,
      h('span', { class: 'et' }, `Fetch subtitles again for the ${d.unchanged} up-to-date video(s)`)) : null,
    others.length ? [h('h3', {}, 'Not synced'), others] : null,
    h('div', { class: 'sticky-actions' }, btn, backBtn));
}

function historyBlock(jobs) {
  if (!jobs || !jobs.length) return null;
  return h('div', { class: 'panel', style: 'margin-top:18px' }, h('h2', {}, 'History'),
    h('div', { class: 'list' }, jobs.slice().reverse().slice(0, 15).map(j => h('div', { class: 'small' },
      h('span', { class: `chip ${j.status}` }, j.status), ' ', jobTitle(j), ' ',
      h('span', { class: 'muted' }, fmtTime(j.removed_at || j.finished_at || j.queued_at))))));
}
