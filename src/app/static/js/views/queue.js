import {
  S, api, dev, errorPanel, fmtBytes, fmtEta, fmtRate, fmtTime, fmtWait, h, jobTitle,
  lostIcon, nav, onCleanup, post, removedToast, toast, view,
} from '../core.js';

function jobSig(j) {
  return JSON.stringify([
    j.id, j.status, j.phase, j.mode, j.size, j.queued_at, j.finished_at, j.removed_at,
    j.subs_done, j.subs_total, j.source, j.waiting, j.error, j.note, j.dest_rel,
    j.kind, j.show_title, j.season, j.episode, j.title, j.year, dev(),
  ]);
}

function reconcileRows(listEl, map, jobs, onAfter) {
  const keep = new Set(jobs.map(j => j.id));
  for (const [id, entry] of map) {
    if (!keep.has(id)) {
      entry.el.remove();
      map.delete(id);
    }
  }
  for (let i = 0; i < jobs.length; i++) {
    const j = jobs[i];
    const sig = jobSig(j);
    let entry = map.get(j.id);
    if (!entry || entry.sig !== sig) {
      const nextEl = jobRow(j, onAfter);
      if (entry && entry.el.parentNode === listEl) listEl.replaceChild(nextEl, entry.el);
      entry = { el: nextEl, sig };
      map.set(j.id, entry);
    }
    if (listEl.children[i] !== entry.el) listEl.insertBefore(entry.el, listEl.children[i] || null);
  }
}

export function renderQueue() {
  const rid = S.rid;
  let timer = null;
  let inFlight = false;
  let pending = false;
  let stopped = false;
  let isPaused = false;
  let curId = null;

  const spinnerEl = h('div', { class: 'spinner' });
  const errSlot = h('div', { hidden: true });

  const summaryEl = h('div', { class: 'grow muted small' });
  const pauseBtn = h('button', {
    class: 'btn small',
    onclick: async () => {
      pauseBtn.disabled = true;
      try {
        await post('/api/settings', { paused: !isPaused });
        nav.refreshState();
        trigger();
      } catch (e) { toast(e.message); }
      pauseBtn.disabled = false;
    },
  }, 'Pause');
  const pausedPanel = h('div', { class: 'panel warn', hidden: true }, 'Downloads are paused.');
  const workerErrText = document.createTextNode('');
  const workerErrPanel = h('div', { class: 'panel', hidden: true }, h('b', {}, 'Waiting: '), workerErrText);

  const curLost = lostIcon();
  curLost.hidden = true;
  const curTitleText = document.createTextNode('');
  const curBar = h('div', { style: 'width:0%' });
  const curLine = h('span', { class: 'grow' });
  const curCancel = h('button', {
    class: 'btn small',
    onclick: async () => {
      if (curId == null) return;
      curCancel.disabled = true;
      try {
        await post(`/api/jobs/${curId}/cancel`);
        nav.refreshState();
        trigger();
      } catch (e) {
        toast(e.message);
        curCancel.disabled = false;
      }
    },
  }, 'Cancel');
  const curErr = h('div', { class: 'small muted', hidden: true });
  const curPanel = h('div', { class: 'panel', hidden: true },
    h('div', { style: 'font-weight:600' }, curLost, curTitleText),
    h('div', { class: 'progress' }, curBar),
    h('div', { class: 'bar small muted', style: 'margin:0' }, curLine, curCancel),
    curErr);

  const failedList = h('div', { class: 'list' });
  const failedSec = h('div', { hidden: true }, h('h3', {}, 'Failed'), failedList);
  const queuedList = h('div', { class: 'list' });
  const queuedSec = h('div', { hidden: true }, h('h3', {}, 'Up next'), queuedList);
  const failedMap = new Map();
  const queuedMap = new Map();

  const bodyEl = h('div', { hidden: true },
    h('div', { class: 'bar' }, summaryEl, pauseBtn),
    pausedPanel, workerErrPanel, curPanel, failedSec, queuedSec);

  view.replaceChildren(h('div', {}, spinnerEl, errSlot, bodyEl));

  function schedule() {
    clearTimeout(timer);
    timer = null;
    if (!stopped && rid === S.rid && !document.hidden) timer = setTimeout(tick, 1500);
  }

  function trigger() {
    clearTimeout(timer);
    timer = null;
    if (stopped || rid !== S.rid || document.hidden) return;
    if (inFlight) { pending = true; return; }
    tick();
  }

  function paint(d) {
    const cur = d.current;
    const queued = d.jobs.filter(j => j.status === 'queued');
    const failed = d.jobs.filter(j => j.status === 'failed');
    const left = queued.reduce((a, j) => a + (j.size - j.bytes_done), 0) + (cur ? cur.size - cur.bytes : 0);

    isPaused = !!d.paused;
    pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
    summaryEl.textContent = (queued.length || cur)
      ? [`${queued.length + (cur ? 1 : 0)} file(s) to go`, fmtBytes(left), cur ? fmtRate(cur.speed) : null]
        .filter(Boolean).join(' · ') : 'Nothing queued.';
    pausedPanel.hidden = !isPaused;
    workerErrPanel.hidden = !d.workerError;
    if (d.workerError) workerErrText.nodeValue = d.workerError;

    if (cur) {
      if (cur.id !== curId) {
        curId = cur.id;
        curCancel.disabled = false;
      }
      const pct = cur.size ? Math.min(100, (100 * cur.bytes) / cur.size) : 0;
      const done = `${fmtBytes(cur.bytes)} of ${fmtBytes(cur.size)}`;
      const line = {
        connecting: ['Connecting', fmtRate(cur.speed)],
        retrying: [`Connection lost, retrying in ${fmtWait(cur.retry_in ?? 0)} (attempt ${cur.attempt}`
          + `${cur.max_attempts ? ` of ${cur.max_attempts}` : ''})`,
          fmtRate(cur.speed)],
        finishing: ['Finishing: subtitles', fmtRate(cur.speed)],
        verifying: ['Verifying the file already downloaded', null],
      }[cur.state] || [done, fmtRate(cur.speed), fmtEta(cur.eta)];
      curLost.hidden = cur.state !== 'retrying';
      curTitleText.nodeValue = cur.title;
      curBar.style.width = `${pct.toFixed(1)}%`;
      curLine.textContent = line.filter(Boolean).join(' · ');
      const showErr = cur.state === 'retrying' && !!cur.error;
      curErr.hidden = !showErr;
      if (showErr) curErr.textContent = cur.error;
      curPanel.hidden = false;
    } else {
      curId = null;
      curPanel.hidden = true;
    }

    reconcileRows(failedList, failedMap, failed, trigger);
    failedSec.hidden = !failed.length;
    const shownQueued = queued.slice(0, 300);
    reconcileRows(queuedList, queuedMap, shownQueued, trigger);
    queuedSec.hidden = !shownQueued.length;
  }

  async function tick() {
    if (stopped || rid !== S.rid || inFlight) return;
    clearTimeout(timer);
    timer = null;
    inFlight = true;
    try {
      const d = await api('/api/jobs?view=active');
      if (stopped || rid !== S.rid) return;
      spinnerEl.hidden = true;
      errSlot.hidden = true;
      errSlot.replaceChildren();
      bodyEl.hidden = false;
      paint(d);
    } catch (e) {
      if (stopped || rid !== S.rid) return;
      spinnerEl.hidden = true;
      bodyEl.hidden = true;
      errSlot.hidden = false;
      errSlot.replaceChildren(errorPanel(e, trigger));
    } finally {
      inFlight = false;
      const runAgain = pending;
      pending = false;
      if (runAgain && !stopped && rid === S.rid && !document.hidden) tick();
      else schedule();
    }
  }

  const onVis = () => { if (!document.hidden) trigger(); };
  document.addEventListener('visibilitychange', onVis);
  onCleanup(() => {
    stopped = true;
    pending = false;
    clearTimeout(timer);
    timer = null;
    document.removeEventListener('visibilitychange', onVis);
  });

  tick();
}

export function jobRow(j, onAfter = nav.render) {
  const act = async (what) => {
    try {
      const r = await post(`/api/jobs/${j.id}/${what}`);
      if (what === 'remove') removedToast({ [r.result]: 1 });
      S.dirty = true;
      nav.refreshState();
      onAfter();
    } catch (e) { toast(e.message); }
  };
  const actions = [];
  if ((j.status === 'queued' || j.status === 'downloading') && !j.phase) actions.push(h('button', { class: 'btn small', onclick: () => act('cancel') }, 'Cancel'));
  if (j.status === 'failed' || j.status === 'cancelled') actions.push(h('button', { class: 'btn small', onclick: () => act('retry') }, 'Retry'));
  if (j.status === 'done' || j.status === 'failed' || (j.status === 'cancelled' && ['redownload', 'recover'].includes(j.mode))) actions.push(h('button', {
    class: 'btn small danger', onclick: () => { if (confirm(`Delete "${jobTitle(j)}" from ${dev()}?`)) act('remove'); },
  }, 'Remove'));
  const when = j.status === 'removed' ? `Removed ${fmtTime(j.removed_at)}`
    : j.finished_at ? `${j.status === 'done' ? 'Copied' : 'Ended'} ${fmtTime(j.finished_at)}` : `Queued ${fmtTime(j.queued_at)}`;
  const subs = j.subs_total ? `${j.subs_done}/${j.subs_total} subtitles` : null;
  return h('div', { class: 'row' },
    h('div', { class: 'main' },
      h('div', { class: 'title' }, jobTitle(j)),
      h('div', { class: 'small muted' }, h('span', { class: `chip ${j.status}` }, j.phase && j.status !== 'done' ? 'finishing' : j.status), ' ',
        [{ upgrade: 'new version', redownload: 'copy again', refresh: 'subtitles only' }[j.mode],
          fmtBytes(j.size), when, subs, j.source === 'watchlist' ? 'from watchlist' : null].filter(Boolean).join(' · ')),
      j.waiting ? h('div', { class: 'small warn' }, 'Waiting: this job belongs to another Plex server; select it again in Settings or remove the job') : null,
      j.error ? h('div', { class: 'small warn' }, j.error) : null,
      j.note && j.status !== 'done' ? h('div', { class: 'small muted' }, j.note) : null,
      h('div', { class: 'mono muted' }, j.dest_rel)),
    h('div', { class: 'actions' }, actions));
}

export async function renderHistory() {
  const rid = S.rid;
  await nav.refreshState();
  if (rid !== S.rid || S.locked) return;
  const list = h('div', { class: 'list' });
  const more = h('div', { class: 'more' });
  const search = h('input', { type: 'search', placeholder: 'Search history', value: S.q.history || '' });
  const t = (S.state.totals || {}).done || { count: 0, bytes: 0 };
  let offset = 0, debounce = null;
  onCleanup(() => clearTimeout(debounce));

  async function load(reset) {
    if (rid !== S.rid) return;
    if (reset) { offset = 0; list.replaceChildren(); }
    const q = S.q.history || '';
    let d;
    try { d = await api(`/api/jobs?view=history&limit=100&offset=${offset}${q ? `&q=${encodeURIComponent(q)}` : ''}`); }
    catch (e) { if (rid === S.rid) list.replaceChildren(errorPanel(e, nav.render)); return; }
    if (rid !== S.rid || (S.q.history || '') !== q) return;
    const frag = document.createDocumentFragment();
    d.jobs.forEach(j => frag.append(jobRow(j, nav.render)));
    list.append(frag);
    offset += d.jobs.length;
    more.replaceChildren(d.jobs.length === 100 ? h('button', { class: 'btn', onclick: () => load(false) }, 'Load more') : '');
    if (!list.children.length) list.append(h('div', { class: 'empty' }, q ? 'No matches.' : 'Nothing copied yet.'));
  }
  search.oninput = () => { clearTimeout(debounce); debounce = setTimeout(() => { S.q.history = search.value.trim(); load(true); }, 350); };
  view.replaceChildren(
    h('div', { class: 'bar' }, h('div', { class: 'grow' }, search)),
    h('p', { class: 'muted small' }, `${t.count} file(s) currently on ${dev()} · ${fmtBytes(t.bytes)}`),
    list, more);
  load(true);
}
