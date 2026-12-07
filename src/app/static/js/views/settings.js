import {
  MEDIA_VERSIONS, S, dev, fmtBytes, h, nav, post, toast, view,
} from '../core.js';

export function renderSettings() {
  const st = S.state;
  const reserve = h('input', { type: 'number', min: '0', step: '1', value: st.reserveGb, style: 'width:110px' });
  const version = h('select', {
    onchange: async () => {
      try {
        const r = await post('/api/settings', { mediaVersion: version.value });
        version.value = r.mediaVersion;
        toast('Saved');
        nav.refreshState();
      } catch (e) {
        version.value = S.state.mediaVersion;
        toast(e.message);
      }
    },
  }, ...MEDIA_VERSIONS.map(([v, text]) => h('option', { value: v, selected: v === st.mediaVersion }, text)));
  const plexOptimize = h('input', {
    type: 'checkbox', checked: !!st.plexOptimize,
    onchange: async () => {
      try {
        const r = await post('/api/settings', { plexOptimize: plexOptimize.checked });
        plexOptimize.checked = !!r.plexOptimize;
        toast('Saved');
        nav.refreshState();
      } catch (e) {
        plexOptimize.checked = !plexOptimize.checked;
        toast(e.message);
      }
    },
  });
  const retryMax = h('input', { type: 'number', min: '1', max: '1440', step: '1', value: st.retryMaxMinutes, style: 'width:110px' });
  const retryForever = h('input', {
    type: 'checkbox', checked: !!st.retryForever,
    onchange: async () => {
      try {
        const r = await post('/api/settings', { retryForever: retryForever.checked });
        retryForever.checked = !!r.retryForever;
        toast('Saved');
        nav.refreshState();
      } catch (e) {
        retryForever.checked = !retryForever.checked;
        toast(e.message);
      }
    },
  });
  const connLine = st.conn
    ? `Connected via ${st.conn.kind}: ${st.conn.url}`
    : st.connError ? `Not connected: ${st.connError}` : 'Not connected yet';
  view.replaceChildren(
    h('div', { class: 'panel' }, h('h2', {}, 'Plex account'),
      h('p', {}, st.user ? `Signed in as ${st.user}` : 'Signed in'),
      h('button', {
        class: 'btn danger small',
        onclick: async () => {
          if (!confirm('Sign out of Plex? Your copy history stays.')) return;
          try {
            await post('/api/auth/signout');
            await nav.refreshState();
            nav.render();
          } catch (e) { toast(e.message); }
        },
      }, 'Sign out')),
    authPanel(),
    h('div', { class: 'panel' }, h('h2', {}, 'Server'),
      h('p', {}, st.serverName || ''), h('p', { class: `small ${st.conn ? 'muted' : 'warn'}` }, connLine),
      st.conn && st.conn.kind === 'relay' ? h('p', { class: 'small warn' }, 'Plex Relay is very slow. Fix Remote Access or set a VPN address.') : null,
      h('div', { class: 'bar' },
        h('button', {
          class: 'btn small',
          onclick: async () => {
            try { const r = await post('/api/connect'); toast(`Connected via ${r.conn.kind}`); }
            catch (e) { toast(e.message); }
            await nav.refreshState();
            nav.render();
          },
        }, 'Reconnect'),
        h('button', { class: 'btn small', onclick: () => { S.libs = null; nav.renderServers(); } }, 'Change server or address'))),
    h('div', { class: 'panel' }, h('h2', {}, 'Downloads'),
      h('div', { class: 'bar' },
        h('button', {
          class: 'btn small',
          onclick: async () => {
            try {
              await post('/api/settings', { paused: !st.paused });
              await nav.refreshState();
              nav.render();
            } catch (e) { toast(e.message); }
          },
        }, st.paused ? 'Resume downloads' : 'Pause downloads')),
      h('div', { class: 'field' }, h('label', {}, `Always keep this much free on ${dev()} (GB)`),
        h('div', { class: 'bar', style: 'margin:0' }, reserve, h('button', {
          class: 'btn small',
          onclick: async () => {
            try {
              const r = await post('/api/settings', { reserveGb: reserve.value });
              reserve.value = r.reserveGb;
              toast('Saved');
              nav.refreshState();
            } catch (e) { toast(e.message); }
          },
        }, 'Save'))),
      h('div', { class: 'field' }, h('label', { class: 'check' }, retryForever, 'Keep retrying when the connection is lost'),
        h('p', { class: 'muted small' },
          'A download that loses its connection waits and tries again, resuming where it stopped. With this on it ',
          'keeps trying until the connection is back. With it off, the download fails after 12 tries in a row ',
          'without new data, and you start it again from the Queue.')),
      h('div', { class: 'field' }, h('label', {}, 'Longest wait between retries (minutes)'),
        h('div', { class: 'bar', style: 'margin:0' }, retryMax, h('button', {
          class: 'btn small',
          onclick: async () => {
            try {
              const r = await post('/api/settings', { retryMaxMinutes: retryMax.value });
              retryMax.value = r.retryMaxMinutes;
              toast('Saved');
              nav.refreshState();
            } catch (e) { toast(e.message); }
          },
        }, 'Save')),
        h('p', { class: 'muted small' },
          'The wait starts at 2 seconds and doubles after every failed try, up to this many minutes.')),
      h('div', { class: 'field' }, h('label', {}, 'When Plex has several versions of a title, copy'), version,
        h('p', { class: 'muted small' },
          'Any choice but All versions copies one version of each movie or episode; with a maximum, the best one ',
          'at or under it, else the smallest. Use Plex\'s Optimize to make smaller versions; one is saved under ',
          'the original\'s name, not in a Plex Versions folder. A title page can choose differently for one copy.')),
      h('div', { class: 'field' }, h('label', { class: 'check' }, plexOptimize, 'Offer Plex Optimize on title pages'),
        h('p', { class: 'muted small' },
          'When no version of a title fits your maximum, its page shows a "Make 1080p version" button. Clicking it ',
          'asks your Plex server to create that version with Optimize, which needs Plex Pass. The conversion uses the ',
          'Plex server\'s CPU or GPU, and the new file stays in your Plex library until you delete it in Plex ',
          '(Settings > Optimized Versions). travelarr then copies it like any other version. With this off, ',
          'travelarr only reads from Plex.'))),
    h('div', { class: 'panel' }, h('h2', {}, 'Storage'),
      h('p', {}, `Device name: ${st.device}`,
        h('span', { class: 'muted small' }, ' (the Unraid server name or host name; set TRAVELARR_NAME to change it)')),
      h('p', { class: 'mono' }, st.mediaRoot),
      st.disk ? h('p', {}, `${fmtBytes(st.disk.free)} free of ${fmtBytes(st.disk.total)}`)
        : h('p', { class: 'warn' }, 'The media folder is missing. Map the media share to it.')),
    h('p', { class: 'muted small' }, `travelarr ${st.version}`));
}

function authPanel() {
  const st = S.state;
  const panel = h('div', { class: 'panel' }, h('h2', {}, 'Authentication'));
  const msg = h('p', { class: 'small warn', role: 'alert' });
  const input = (type, ac, value) => h('input', { type, autocomplete: ac, value: value || '', required: true });
  const field = (label, el) => h('div', { class: 'field' }, h('label', {}, label), el);
  const submit = (fields, label, cls, body, done) => h('form', {
    class: 'auth-form',
    onsubmit: async e => {
      e.preventDefault();
      msg.textContent = '';
      try { await post('/api/security', body()); toast(done); await nav.refreshState(); nav.render(); }
      catch (err) { if (err.code !== 'signin') msg.textContent = err.message; }
    },
  }, ...fields, h('button', { class: `btn small ${cls}`, type: 'submit' }, label));
  if (!st.authEnabled) {
    const user = input('text', 'username', 'admin'), pw = input('password', 'new-password'), rep = input('password', 'new-password');
    panel.append(h('p', { class: 'small warn' }, 'Off: anyone on your network can open travelarr and use your Plex sign-in.'),
      submit([field('User name', user), field('Password (8 or more characters)', pw), field('Repeat password', rep)],
        'Require authentication', 'primary',
        () => ({ action: 'enable', user: user.value, password: pw.value, repeat: rep.value }), 'Authentication is on'),
      msg);
    return panel;
  }
  const box = h('div');
  const show = form => { msg.textContent = ''; box.replaceChildren(form); };
  const cur = () => input('password', 'current-password');
  const changeForm = () => {
    const c = cur(), pw = input('password', 'new-password'), rep = input('password', 'new-password');
    return submit([field('Current password', c), field('New password (8 or more characters)', pw), field('Repeat new password', rep)],
      'Change password', 'primary', () => ({ action: 'change', current: c.value, password: pw.value, repeat: rep.value }),
      'Password changed; other browsers were signed out');
  };
  const offForm = () => {
    const c = cur();
    return submit([field('Current password', c)], 'Turn off authentication', 'danger',
      () => ({ action: 'disable', current: c.value }), 'Authentication is off');
  };
  panel.append(h('p', {}, `Required. User name: ${st.authUser}`),
    h('div', { class: 'bar' },
      h('button', { class: 'btn small', onclick: () => show(changeForm()) }, 'Change password'),
      h('button', { class: 'btn small', onclick: () => show(offForm()) }, 'Turn off'),
      h('button', {
        class: 'btn small',
        onclick: async () => {
          try { await post('/api/logout'); nav.renderLogin(); }
          catch (e) { toast(e.message); }
        },
      }, 'Sign out')),
    box, msg);
  return panel;
}
