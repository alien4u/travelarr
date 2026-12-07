export const $ = (s, el = document) => el.querySelector(s);
export const view = $('#view');
export const S = {
  state: null, tab: 'watchlist', libs: null, lib: {}, q: {}, sort: {},
  rid: 0, sheetRid: 0, dirty: false, path: '', pick: null, locked: false,
};

// Cross-module entry callbacks registered once by app.js before init().
export const nav = {};

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const dev = () => (S.state && S.state.device) || 'NAS';

const cleanups = [];
export function onCleanup(fn) { cleanups.push(fn); }
export function runCleanups() {
  while (cleanups.length) {
    try { cleanups.pop()(); } catch { /* ignore */ }
  }
}

// Builds DOM nodes; every string goes in as text, never as HTML.
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'value') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

export async function api(path, opts = {}) {
  const o = { headers: { 'X-Requested-With': 'travelarr' }, ...opts };
  if (o.body && typeof o.body !== 'string') {
    o.body = JSON.stringify(o.body);
    o.headers['Content-Type'] = 'application/json';
  }
  const r = await fetch(path, o);
  let data = null;
  try { data = await r.json(); } catch { /* not JSON */ }
  if (!r.ok) {
    const e = new Error((data && data.error) || `HTTP ${r.status}`);
    e.code = data && data.code;
    e.retryAfter = Number(r.headers.get('Retry-After')) || 0;
    if (r.status === 401 && e.code === 'signin' && !S.locked) nav.renderLogin();
    throw e;
  }
  return data;
}
export const post = (p, body) => api(p, { method: 'POST', body: body || {} });

export function fmtBytes(n) {
  if (n == null) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i >= 3 ? n.toFixed(1) : Math.round(n)) + ' ' + u[i];
}
export function fmtTime(s) {
  if (!s) return '';
  return new Date(s).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
export function fmtAdded(sec) {
  const d = new Date(sec * 1000);
  const year = d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return `Added ${d.toLocaleDateString([], { month: 'short', day: 'numeric', year })}`;
}
export function fmtEta(sec) {
  if (!sec || !isFinite(sec)) return '';
  if (sec < 90) return `${Math.round(sec)} s left`;
  if (sec < 5400) return `${Math.round(sec / 60)} min left`;
  return `${(sec / 3600).toFixed(1)} h left`;
}
export function fmtWait(s) {
  if (s >= 5400) return `${(s / 3600).toFixed(1)} h`;
  return s >= 90 ? `${Math.round(s / 60)} min` : `${s} s`;
}
export const fmtRate = n => `${fmtBytes(n || 0)}/s`;
export const pad = n => String(n ?? 0).padStart(2, '0');
export function jobTitle(j) {
  if (j.kind === 'episode') return `${j.show_title} S${pad(j.season)}E${pad(j.episode)} · ${j.title}`;
  return j.year ? `${j.title} (${j.year})` : j.title;
}

// Shown while a download has lost its connection and is waiting to retry.
const SVG_NS = 'http://www.w3.org/2000/svg';
const LOST_PATH = 'M2 8.8a15 15 0 0 1 4.2-2.7M10.7 5.1A15 15 0 0 1 22 8.8M5 12.9a10 10 0 0 1 5.2-2.7'
  + 'M16.8 11.4a10 10 0 0 1 2.2 1.5M8.5 16.4a5 5 0 0 1 7 0M12 20h.01M3 3l18 18';
export function lostIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of [['viewBox', '0 0 24 24'], ['width', '16'], ['height', '16'], ['fill', 'none'],
    ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'],
    ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', LOST_PATH);
  svg.append(path);
  return h('span', {
    class: 'lost-icon', role: 'img', title: 'Connection lost, retrying',
    'aria-label': 'Connection lost, retrying',
  }, svg);
}

let toastTimer;
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}

export function errorPanel(e, retry) {
  const needsSetup = e.code === 'not_ready' || e.code === 'auth';
  return h('div', { class: 'panel' },
    h('h2', {}, needsSetup ? 'Plex is not available' : 'Something went wrong'),
    h('p', { class: 'muted' }, e.message),
    h('div', { class: 'bar' },
      retry && h('button', { class: 'btn primary', onclick: retry }, 'Try again'),
      h('button', { class: 'btn', onclick: () => nav.setTab('settings') }, 'Settings')));
}

export function thumbUrl(t, w = 240, hh = 360) {
  if (!t) return null;
  if (t.startsWith('/library/')) return `/api/thumb?path=${encodeURIComponent(t)}&w=${w}&h=${hh}`;
  if (t.startsWith('https://')) return t;
  return null;
}

export function poster(item, w, hh) {
  const p = h('div', { class: 'poster' }, h('div', { class: 'ph' }, item.title));
  const url = thumbUrl(item.thumb, w, hh);
  if (url) {
    const img = h('img', { loading: 'lazy', alt: '', src: url });
    img.onerror = () => img.remove();
    p.append(img);
  }
  return p;
}

export function statusOf(st) {
  return ({ done: [`On ${dev()}`, ''], queued: ['Queued', 'busy'], downloading: ['Copying', 'busy'],
    failed: ['Failed', 'bad'] })[st] || [st, 'dim'];
}

export function badgeFor(item) {
  const n = item.copy;
  if (!n) return null;
  if (typeof n === 'string') {
    const [txt, cls] = statusOf(n);
    return h('span', { class: `badge ${cls}` }, txt);
  }
  if (n.active) return h('span', { class: 'badge busy' }, `${n.done} + ${n.active} copying`);
  if (n.done) return h('span', { class: 'badge' }, `${n.done} on ${dev()}`);
  if (n.failed) return h('span', { class: 'badge bad' }, 'Failed');
  return null;
}

export function removedToast(results) {
  if (results.busy) return toast(`${results.busy === 1 ? 'It is' : `${results.busy} files are`} being finished (a copy or a re-sync); try again in a moment`);
  if (results.deferred) return toast(`Removed from ${dev()}. Some old files could not be deleted yet; they will be retried`);
  const busy = results.cancelling || 0;
  if (!busy) return toast(`Removed from ${dev()}`);
  const n = (results.removed || 0) + (results.cancelled || 0);
  toast(`Removed ${n} file(s). ${busy === 1 ? '1 copying file was' : `${busy} copying files were`} asked to stop; `
    + `if ${busy === 1 ? 'it' : 'they'} had already finished, ${busy === 1 ? 'it is' : 'they are'} kept, remove again.`);
}

export async function queue(keys, mode, source, only, mediaVersion) {
  try {
    const r = await post('/api/queue', {
      keys, mode, source: source || 'browse', only, mediaVersion, serverId: S.state && S.state.serverId,
    });
    const parts = [];
    if (r.added) parts.push(`Queued ${r.added} file(s), ${fmtBytes(r.bytes)}`);
    if (r.skipped) parts.push(`${r.skipped} already on ${dev()} or queued`);
    if (!r.added && !r.skipped) parts.push('Nothing to copy (all watched?)');
    toast(parts.join(' · '));
    if (r.warning) setTimeout(() => toast(r.warning), 3600);
    S.dirty = true;
    nav.refreshState();
    return r;
  } catch (e) { toast(e.message); return null; }
}

export const MEDIA_VERSIONS = [
  ['all', 'All versions'],
  ['original', 'Original (largest)'],
  ['smallest', 'Smallest'],
  ['2160', 'Best up to 4K'],
  ['1080', 'Best up to 1080p'],
  ['720', 'Best up to 720p'],
  ['sd', 'Best up to SD'],
];
