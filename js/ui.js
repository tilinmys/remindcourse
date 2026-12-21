/* Shared UI kit: icons, formatting, toasts, dialogs (bottom sheet on phones, centred modal on
   desktop) and the thin top progress bar used while views load. */
(() => {
  'use strict';

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = sec => {
    sec = Math.max(0, Math.floor(sec || 0));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  };
  const dur = sec => {
    sec = Math.round(sec || 0);
    if (sec < 60) return `${sec}s`;
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m ${sec % 60 ? `${sec % 60}s` : ''}`.trim();
  };
  const ago = ts => {
    if (!ts) return 'Never';
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 60) return 'Just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return `${Math.floor(s / 86400)} d ago`;
  };

  const ICONS = {
    play: '<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor" stroke="none"/>',
    pause: '<rect x="6" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="14" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/>',
    unlock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 6.8-1.2"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    left: '<path d="M15 18l-6-6 6-6"/>',
    right: '<path d="M9 18l6-6-6-6"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    doc: '<path d="M14 3H7.5A2.5 2.5 0 0 0 5 5.5v13A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    back10: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5"/><text x="12" y="15.2" font-size="7" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none" font-family="Inter, sans-serif">10</text>',
    replay: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5"/>',
    book: '<path d="M12 6.5C10.3 5.2 7.9 4.5 4 4.5v13c3.9 0 6.3.7 8 2 1.7-1.3 4.1-2 8-2v-13c-3.9 0-6.3.7-8 2z"/><path d="M12 6.5v13"/>',
    close: '<path d="M18 6L6 18M6 6l12 12"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 5.6A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-3 3.8M6.3 6.8A16.4 16.4 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.2-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    forward: '<path d="M4 6.5v11l7.5-5.5zM12.5 6.5v11L20 12z" fill="currentColor" stroke-linejoin="round"/>',
    reset: '<path d="M20 12a8 8 0 1 1-2.4-5.7L20 8.5"/><path d="M20 4v4.5h-4.5"/>',
    logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>',
    award: '<circle cx="12" cy="9" r="5.5"/><path d="M8.5 13.5L7 21l5-2.5 5 2.5-1.5-7.5"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
    alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5M12 16h.01"/>',
    home: '<path d="M4 11l8-6.5 8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-4v-6h-5v6h-4A1.5 1.5 0 0 1 4 19z"/>',
    layers: '<path d="M12 3.5l8.5 4.5-8.5 4.5L3.5 8z"/><path d="M3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5"/>',
    pen: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
    volume: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    mute: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
    fullscreen: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
    fullscreenExit: '<path d="M9 4v3.5A1.5 1.5 0 0 1 7.5 9H4M20 9h-3.5A1.5 1.5 0 0 1 15 7.5V4M15 20v-3.5a1.5 1.5 0 0 1 1.5-1.5H20M4 15h3.5A1.5 1.5 0 0 1 9 16.5V20"/>',
    help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6M12 16.8h.01"/>',
    shield: '<path d="M12 3.5l7 2.7v5.3c0 4.4-3 7.7-7 9-4-1.3-7-4.6-7-9V6.2z"/><path d="M9 12l2.2 2.2L15.5 10"/>',
    users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M15.5 5.6a3.2 3.2 0 0 1 0 6M17 13.6a5.5 5.5 0 0 1 3.5 5.4"/>',
    download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>',
    calendar: '<rect x="4" y="5.5" width="16" height="15" rx="2.5"/><path d="M8 3.5v4M16 3.5v4M4 10.5h16"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    signal: '<path d="M3 12h3.5l2.5-6 4 13 2.5-7H21"/>',
    flag: '<path d="M5 21V4.5M5 4.5h11l-2 4 2 4H5"/>',
    heart: '<path d="M12 19.5s-7.5-4.4-7.5-10A4.1 4.1 0 0 1 12 7a4.1 4.1 0 0 1 7.5 2.5c0 5.6-7.5 10-7.5 10z"/>',
    compass: '<circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
    message: '<path d="M4.5 5.5h15a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H10l-4.5 3.5V17H4.5a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1z"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.2M12 18.3v2.2M20.5 12h-2.2M5.7 12H3.5M18 6l-1.6 1.6M7.6 16.4L6 18M18 18l-1.6-1.6M7.6 7.6L6 6"/>'
  };
  const icon = (name, cls = 'icon') =>
    `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

  /* ---------------- Toasts ---------------- */
  function toast(msg, opts = {}) {
    const region = document.getElementById('toasts');
    if (!region) return;
    const el = document.createElement('div');
    el.className = `toast ${opts.tone ? 'toast-' + opts.tone : ''}`;
    const ms = opts.ms || 4200;
    el.style.setProperty('--life', ms + 'ms');
    el.innerHTML = `<span class="toast-icon">${icon(opts.icon || 'check')}</span>
      <span class="grow">${opts.title ? `<strong>${esc(opts.title)}</strong>` : ''}<span>${msg}</span></span>
      ${opts.action ? `<button type="button" class="toast-action">${esc(opts.action.label)}</button>` : ''}
      <button type="button" class="toast-x" aria-label="Dismiss">${icon('close', 'icon icon-sm')}</button>
      <i class="toast-life" aria-hidden="true"></i>`;
    region.appendChild(el);
    let gone = false;
    const kill = () => { if (gone) return; gone = true; el.classList.add('out'); setTimeout(() => el.remove(), 240); };
    const t = setTimeout(kill, ms);
    el.querySelector('.toast-x').addEventListener('click', kill);
    el.querySelector('.toast-action')?.addEventListener('click', () => {
      clearTimeout(t); kill();
      if (opts.action.href) location.hash = opts.action.href.replace(/^#/, '');
      opts.action.onClick?.();
    });
    return kill;
  }

  /* ---------------- Dialogs ----------------
     sheet({title, eyebrow, body, actions:[{label, value, kind, icon}], size, icon, dismissable})
     resolves with the clicked action's value (or null when dismissed). */
  function sheet(o) {
    return new Promise(resolve => {
      const d = document.createElement('dialog');
      d.className = `sheet nice ${o.size || 'small'} ${o.cls || ''}`;
      d.setAttribute('aria-labelledby', 'dlg-title');
      const acts = (o.actions || [{ label: 'OK', value: true, kind: 'primary' }]);
      d.innerHTML = `
        <div class="sheet-grab" aria-hidden="true"></div>
        ${o.dismissable === false ? '' : `<button class="icon-btn sheet-x" value="" aria-label="Close">${icon('close')}</button>`}
        <div class="sheet-body">
          ${o.icon ? `<div class="sheet-icon tone-${o.tone || 'wine'}">${icon(o.icon)}</div>` : ''}
          ${o.eyebrow ? `<p class="eyebrow">${esc(o.eyebrow)}</p>` : ''}
          <h2 id="dlg-title">${esc(o.title)}</h2>
          <div class="sheet-content">${o.html || `<p class="muted">${esc(o.body || '')}</p>`}</div>
        </div>
        <div class="sheet-foot ${acts.length > 1 ? 'two' : ''}">
          ${acts.map((a, i) => `<button class="btn btn-${a.kind || 'secondary'}" data-i="${i}">${a.icon ? icon(a.icon) : ''}${esc(a.label)}</button>`).join('')}
        </div>`;
      document.body.appendChild(d);
      let result = null;
      d.addEventListener('click', e => {
        const b = e.target.closest('[data-i]');
        if (b) { result = acts[+b.dataset.i].value; close(); }
        else if (e.target.closest('.sheet-x') || (e.target === d && o.dismissable !== false)) close();
      });
      d.addEventListener('cancel', e => { if (o.dismissable === false) e.preventDefault(); });
      const close = () => {
        d.classList.add('closing');
        setTimeout(() => d.close(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200);
      };
      d.addEventListener('close', () => { resolve(result); d.remove(); });
      o.onMount?.(d, v => { result = v; close(); });
      d.showModal();
      (d.querySelector('.btn-primary') || d.querySelector('[data-i]'))?.focus();
    });
  }
  const confirm = ({ title, body, confirm: label, tone, icon: ic }) =>
    sheet({ title, body, icon: ic || 'alert', tone, actions: [{ label: 'Cancel', value: false }, { label, value: true, kind: 'primary' }] })
      .then(v => v === true);

  /* ---------------- Top progress bar ---------------- */
  let bar, barT = 0;
  const progress = {
    start() {
      if (!bar) { bar = document.createElement('div'); bar.className = 'top-progress'; document.body.appendChild(bar); }
      clearTimeout(barT);
      bar.className = 'top-progress run';
    },
    done() {
      if (!bar) return;
      bar.className = 'top-progress run done';
      barT = setTimeout(() => { bar.className = 'top-progress'; }, 450);
    }
  };

  window.ReMindUI = { esc, fmt, dur, ago, icon, ICONS, toast, sheet, confirm, progress };
})();
