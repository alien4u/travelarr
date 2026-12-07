import {
  $, S, api, fmtBytes, h, lostIcon, nav, runCleanups,
} from './js/core.js';
import { closeSheet, openItem, openResync } from './js/sheet.js';
import { renderLibrary, renderWatchlist } from './js/views/browse.js';
import { renderFiles } from './js/views/files.js';
import { renderHistory, renderQueue } from './js/views/queue.js';
import { renderSettings } from './js/views/settings.js';
import { renderLogin, renderServers, renderSignIn } from './js/views/setup.js';

const pillEl = $('#pill');
const pillDot = h('span', { class: 'dot bad' });
const pillLost = lostIcon();
pillLost.hidden = true;
const pillText = document.createTextNode('');
pillEl.replaceChildren(pillDot, pillLost, pillText);

function setPill(lost, dotCls, text) {
  pillLost.hidden = !lost;
  pillDot.hidden = lost;
  if (!lost) pillDot.className = `dot ${dotCls}`;
  pillText.nodeValue = text;
}

function paintPill() {
  const st = S.state;
  let dot = 'bad', text = 'Not signed in';
  if (st.signedIn) {
    if (st.conn) { dot = st.conn.kind === 'relay' ? 'bad' : 'ok'; text = `${st.conn.name} · ${st.conn.kind}`; }
    else if (st.connError) { text = 'Plex unreachable'; }
    else { dot = ''; text = st.serverName || 'Plex'; }
  }
  if (st.current) dot = 'busy';
  const lost = !!st.current && st.current.state === 'retrying';
  if (lost) text = `Connection lost, retrying · ${text}`;
  if (st.disk) text += ` · ${fmtBytes(st.disk.free)} free`;
  else text += ' · media folder missing';
  setPill(lost, dot, text);
  const t = st.totals || {};
  const q = ((t.queued || {}).count || 0) + ((t.downloading || {}).count || 0);
  $('#qcount').textContent = q ? String(q) : '';
}

let stateTimer = null;
let stateInFlight = null;
let stateNext = null;

function stopStatePoll() {
  clearTimeout(stateTimer);
  stateTimer = null;
}

function scheduleState() {
  clearTimeout(stateTimer);
  stateTimer = null;
  if (!S.locked && !document.hidden) stateTimer = setTimeout(refreshState, 5000);
}

function runStateFetch() {
  stopStatePoll();
  if (S.locked) return Promise.resolve();
  const p = (async () => {
    try {
      const prev = S.state;
      S.state = await api('/api/state');
      paintPill();
      if (prev && (prev.signedIn !== S.state.signedIn || prev.serverId !== S.state.serverId)) render();
    } catch (e) {
      if (e.code !== 'signin') setPill(false, 'bad', 'travelarr unreachable');
    }
  })();
  stateInFlight = p;
  p.finally(() => {
    if (stateInFlight === p) stateInFlight = null;
    if (!stateNext) scheduleState();
  });
  return p;
}

// Explicit calls always resolve only after a fetch started after the call finishes,
// even when called while a background poll is in flight or the tab is hidden.
function refreshState() {
  if (S.locked) return Promise.resolve();
  if (!stateInFlight) return runStateFetch();
  if (!stateNext) {
    const queued = stateInFlight.then(() => {
      if (stateNext === queued) stateNext = null;
      return runStateFetch();
    });
    stateNext = queued;
  }
  return stateNext;
}

function setTab(tab) {
  if (tab !== S.tab) S.pick = null;
  S.tab = tab;
  if (location.hash !== '#' + tab) history.replaceState(null, '', '#' + tab);
  render();
}

function render() {
  S.rid++;
  runCleanups();
  if (S.locked) return;
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === S.tab);
  const st = S.state;
  $('#tabs').hidden = !(st && st.signedIn && st.serverId);
  if (!st) return;
  if (!st.signedIn) return renderSignIn();
  if (!st.serverId) return renderServers();
  ({
    watchlist: renderWatchlist, movies: () => renderLibrary('movie'), tv: () => renderLibrary('show'),
    queue: renderQueue, history: renderHistory, files: renderFiles, settings: renderSettings,
  }[S.tab] || renderWatchlist)();
}

Object.assign(nav, {
  render, setTab, refreshState, stopStatePoll, renderLogin, renderServers, openItem, openResync, closeSheet,
});

$('#tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]');
  if (b) setTab(b.dataset.tab);
});
pillEl.addEventListener('click', () => setTab('settings'));
$('#sheet').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !S.locked) refreshState();
});

(async function init() {
  const tab = location.hash.slice(1);
  if (['watchlist', 'movies', 'tv', 'queue', 'history', 'files', 'settings'].includes(tab)) S.tab = tab;
  try {
    const s = await api('/api/session');
    if (s.authRequired && !s.signedIn) renderLogin();
  } catch { /* refreshState reports it */ }
  await refreshState();
  if (!S.locked) render();
})();
