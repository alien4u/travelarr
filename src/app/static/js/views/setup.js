import {
  $, S, api, errorPanel, h, nav, post, runCleanups, sleep, toast, view,
} from '../core.js';

// A full-page overlay, so a tab still loading underneath cannot paint over it.
export function renderLogin() {
  S.locked = true;
  S.rid++;
  S.dirty = false;
  runCleanups();
  nav.stopStatePoll();
  nav.closeSheet();
  view.replaceChildren();
  $('#tabs').hidden = true;
  const old = $('#login');
  if (old) old.remove();
  const user = h('input', {
    type: 'text', name: 'username', autocomplete: 'username', autocapitalize: 'none',
    spellcheck: 'false', required: true,
  });
  const pw = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const msg = h('p', { class: 'small warn', role: 'alert' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Sign in');
  const form = h('form', {
    class: 'login panel',
    onsubmit: async e => {
      e.preventDefault();
      btn.disabled = true;
      msg.textContent = '';
      try {
        await post('/api/login', { user: user.value, password: pw.value });
        S.locked = false;
        wrap.remove();
        await nav.refreshState();
        nav.render();
        return;
      } catch (err) {
        msg.textContent = err.code === 'throttled'
          ? `Too many wrong passwords. Try again in ${Math.max(1, Math.ceil(err.retryAfter / 60))} min.`
          : err.code === 'wrong' ? 'Wrong user name or password.' : err.message;
        pw.value = '';
        pw.focus();
      }
      btn.disabled = false;
    },
  },
    h('div', { class: 'login-brand' }, h('span', { class: 'logo' }), 'travelarr'),
    h('div', { class: 'field' }, h('label', {}, 'User name'), user),
    h('div', { class: 'field' }, h('label', {}, 'Password'), pw),
    btn, msg);
  const wrap = h('div', { id: 'login', class: 'login-wrap' }, form);
  document.body.append(wrap);
  user.focus();
}

export function renderSignIn() {
  const msg = h('p', { class: 'small' });
  const btn = h('button', { class: 'btn primary', onclick: () => signIn(btn, msg) }, 'Sign in with Plex');
  view.replaceChildren(h('div', { class: 'setup panel' },
    h('h2', {}, 'Connect travelarr to your Plex'),
    h('p', {}, 'Sign in with the Plex account that owns your home server. travelarr reads your libraries and watchlist, and downloads only the files you choose.'),
    btn, msg));
}

async function signIn(btn, msg) {
  const win = window.open('about:blank', '_blank');
  btn.disabled = true;
  try {
    const { url } = await post('/api/auth/start');
    if (win) { win.location = url; msg.textContent = 'Approve travelarr in the Plex tab, then come back here.'; }
    else msg.replaceChildren('Pop-ups are blocked. ', h('a', { href: url, target: '_blank', rel: 'noopener' }, 'Open the Plex sign-in page'));
    const t0 = Date.now();
    while (Date.now() - t0 < 10 * 60 * 1000) {
      await sleep(2000);
      const r = await post('/api/auth/check');
      if (r.signedIn) {
        try { if (win) win.close(); } catch { /* ignore */ }
        await nav.refreshState();
        return nav.render();
      }
    }
    msg.textContent = 'Timed out waiting for Plex. Try again.';
  } catch (e) {
    try { if (win) win.close(); } catch { /* ignore */ }
    msg.textContent = e.message;
  }
  btn.disabled = false;
}

export async function renderServers() {
  const rid = S.rid;
  view.replaceChildren(h('div', { class: 'spinner' }));
  let servers;
  try { ({ servers } = await api('/api/servers')); }
  catch (e) { if (rid === S.rid) view.replaceChildren(errorPanel(e, renderServers)); return; }
  if (rid !== S.rid) return;
  const st = S.state;
  let chosen = (servers.find(s => s.id === st.serverId) || servers.find(s => s.owned) || servers[0] || {}).id;
  const url = h('input', { type: 'url', placeholder: 'https://192-168-1-10.<id>.plex.direct:32400', value: st.preferredUrl || '' });
  const relay = h('input', { type: 'checkbox', checked: !!st.allowRelay });
  const msg = h('p', { class: 'small' });
  const save = h('button', { class: 'btn primary' }, 'Save and connect');
  save.onclick = async () => {
    const s = servers.find(x => x.id === chosen);
    if (!s) return;
    save.disabled = true;
    msg.textContent = 'Connecting…';
    try {
      const r = await post('/api/server', { id: s.id, name: s.name, preferredUrl: url.value, allowRelay: relay.checked });
      toast(`Connected to ${r.conn.name} (${r.conn.kind})`);
      await nav.refreshState();
      S.libs = null;
      nav.setTab('watchlist');
    } catch (e) {
      msg.textContent = e.message;
      await nav.refreshState();
    }
    save.disabled = false;
  };
  view.replaceChildren(h('div', { class: 'setup panel' },
    h('h2', {}, 'Choose your Plex server'),
    servers.length ? null : h('p', {}, 'No Plex servers found on this account.'),
    servers.map(s => {
      const r = h('input', { type: 'radio', name: 'srv', checked: s.id === chosen });
      r.onchange = () => { chosen = s.id; };
      return h('label', { class: 'radio' }, r, h('div', {},
        h('div', { style: 'font-weight:600' }, s.name),
        h('div', { class: 'small muted' }, [s.owned ? 'Your server' : 'Shared with you', s.online ? 'online' : 'offline'].join(' · '))));
    }),
    h('div', { class: 'field' }, h('label', {}, 'Fixed server address (optional)'), url,
      h('div', { class: 'small muted' }, 'Leave empty and travelarr uses the LAN address at home and Plex Remote Access when away. Set it to use a VPN address instead.')),
    h('label', { class: 'check small' }, relay, 'Allow Plex Relay as a last resort (very slow)'),
    h('div', { class: 'bar', style: 'justify-content:center;margin-top:14px' }, save), msg));
}
