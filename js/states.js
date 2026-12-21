/* ReMind: state system.
   One place that decides how the app looks when something is loading, slow, offline or broken.

   Tones (see css "State colours"):
     brand    burgundy  next step, primary action, celebration
     success  sage      saved, synced, complete
     warning  honey     offline, unsaved, in progress
     error    brick     failed, can't load, wrong password
     info     dusk      tips, optional, slow connection
     neutral  mauve     locked, disabled

   Connection status (ReMindStates.net):
     online → slow (a request takes > 4 s) → offline (browser offline or request can't reach us)
     server_error (5xx) · back online (auto-hides)
*/
(function () {
  'use strict';
  const { esc, icon, toast } = window.ReMindUI;

  /* ---------------- Page-level state screens ---------------- */
  const STATES = {
    offline:   { tone: 'warning', ic: 'signal', t: "You're offline", b: 'Check your Wi-Fi or data, then try again.', a: 'Try again' },
    error:     { tone: 'error',   ic: 'alert',  t: "Something went wrong", b: "It's on our side. Your progress is safe.", a: 'Try again' },
    timeout:   { tone: 'info',    ic: 'clock',  t: 'Taking longer than usual', b: 'Your connection seems slow.', a: 'Try again' },
    notfound:  { tone: 'neutral', ic: 'compass', t: "Page not found", b: 'The link may be old or mistyped.', a: 'Go to my program', href: '#/' },
    expired:   { tone: 'info',    ic: 'lock',   t: 'Session ended', b: 'Log in again to carry on. Nothing is lost.', a: 'Log in', href: '#/login' },
    locked:    { tone: 'neutral', ic: 'lock',   t: 'Not unlocked yet', b: 'Finish the video before it first.', a: 'Go to my next step' },
    empty:     { tone: 'info',    ic: 'layers', t: 'Nothing here yet', b: 'This fills up as you go.', a: 'Go to my program', href: '#/' }
  };

  function panel(kind, o = {}) {
    const s = { ...STATES[kind], ...o };
    return `<section class="state-panel tone-${s.tone}" role="${s.tone === 'error' ? 'alert' : 'status'}" aria-live="polite">
      <span class="state-ic">${icon(s.ic)}</span>
      <h1 class="state-t" tabindex="-1">${esc(s.t)}</h1>
      <p class="state-b">${esc(s.b)}</p>
      ${s.a ? (s.href ? `<a class="btn btn-primary" href="${s.href}">${esc(s.a)}</a>`
        : `<button class="btn btn-primary" type="button" data-state-retry>${icon('replay')}${esc(s.a)}</button>`) : ''}
      ${s.code ? `<p class="state-code">Code: ${esc(s.code)}</p>` : ''}
    </section>`;
  }

  /* Error → which state screen */
  const kindFor = err => !navigator.onLine || err?.code === 'network' ? 'offline'
    : err?.code === 'not_signed_in' || err?.status === 401 ? 'expired'
    : err?.code === 'locked' ? 'locked'
    : err?.code === 'timeout' ? 'timeout' : 'error';

  /* ---------------- Skeletons (shape of the page, before data) ---------------- */
  const sk = (cls = '', style = '') => `<span class="sk ${cls}" style="${style}"></span>`;
  function skeleton(kind = 'home') {
    const head = `${sk('sk-line', 'width:38%;height:12px')}${sk('sk-line', 'width:72%;height:30px;margin-top:12px')}${sk('sk-line', 'width:46%;margin-top:12px')}`;
    const tiles = n => `<div class="sk-tiles">${Array.from({ length: n }, () => `<div class="sk-tile">${sk('sk-thumb')}<div>${sk('sk-line', 'width:50%;height:10px')}${sk('sk-line', 'width:80%;margin-top:8px')}</div></div>`).join('')}</div>`;
    const body = kind === 'video' ? `${sk('sk-block', 'aspect-ratio:16/9')}${head}`
      : kind === 'list' ? `${head}${tiles(5)}`
      : `${head}${sk('sk-block', 'height:220px;margin-top:22px')}${tiles(4)}`;
    return `<div class="container page sk-page" aria-busy="true" aria-label="Loading">${body}<span class="sr-only" role="status">Loading…</span></div>`;
  }

  /* ---------------- Button states: idle → busy → done / failed ---------------- */
  function busy(btn, label = 'Saving…') {
    const html = btn.innerHTML, w = btn.offsetWidth;
    btn.style.minWidth = w + 'px';
    btn.disabled = true; btn.dataset.state = 'busy'; btn.setAttribute('aria-busy', 'true');
    btn.innerHTML = `<span class="spinner" aria-hidden="true"></span>${esc(label)}`;
    const reset = () => { btn.innerHTML = html; btn.disabled = false; delete btn.dataset.state; btn.removeAttribute('aria-busy'); btn.style.minWidth = ''; };
    return {
      done(msg = 'Saved', ms = 1400) {
        btn.dataset.state = 'done'; btn.removeAttribute('aria-busy');
        btn.innerHTML = `${icon('check')}${esc(msg)}`;
        setTimeout(() => btn.isConnected && reset(), ms);
      },
      fail(msg = 'Try again') {
        btn.dataset.state = 'failed'; btn.removeAttribute('aria-busy'); btn.disabled = false;
        btn.innerHTML = `${icon('replay')}${esc(msg)}`;
        btn.addEventListener('click', reset, { once: true, capture: true });
      },
      reset
    };
  }

  /* ---------------- Connection status ---------------- */
  const net = { status: navigator.onLine === false ? 'offline' : 'online', pending: 0 };
  const BAR = {
    offline:      { tone: 'warning', ic: 'signal', t: 'Offline', b: "Keep going. It syncs when you're back." },
    slow:         { tone: 'info',    ic: 'clock',  t: 'Slow connection', b: 'Still working on it…', spin: true },
    server_error: { tone: 'error',   ic: 'alert',  t: "Can't save right now", b: "We'll keep trying.", retry: true }
  };
  let bar = null, slowTimer = 0, serverTimer = 0;
  function paintBar() {
    const s = BAR[net.status];
    document.body.classList.toggle('is-offline', net.status === 'offline');
    if (!s) { bar?.remove(); bar = null; return; }
    if (!bar) { bar = document.createElement('div'); bar.setAttribute('role', 'status'); bar.setAttribute('aria-live', 'polite'); document.body.appendChild(bar); }
    bar.className = `net-bar tone-${s.tone}`;
    bar.innerHTML = `<span class="net-ic">${s.spin ? '<span class="spinner" aria-hidden="true"></span>' : icon(s.ic)}</span>
      <span class="grow"><b>${s.t}</b> ${s.b}</span>
      ${s.retry ? `<button type="button" class="net-retry">Retry</button>` : ''}`;
    bar.querySelector('.net-retry')?.addEventListener('click', () => { window.ReMindAPI.beats.flush(); set('online'); });
  }
  function set(status) {
    const was = net.status;
    if (was === status) return;
    net.status = status;
    paintBar();
    if ((was === 'offline' || was === 'server_error') && status === 'online') toast('Back online · synced', { icon: 'check', tone: 'success' });
    document.dispatchEvent(new CustomEvent('remind:net', { detail: { status, was } }));
  }
  window.addEventListener('offline', () => set('offline'));
  window.addEventListener('online', () => { set('online'); window.ReMindAPI.beats.flush(); });
  document.addEventListener('remind:req', e => {
    const { phase, error } = e.detail;
    if (phase === 'start') {
      net.pending++;
      clearTimeout(slowTimer);
      slowTimer = setTimeout(() => { if (net.pending > 0 && net.status === 'online') set('slow'); }, 4000);
    } else {
      net.pending = Math.max(0, net.pending - 1);
      if (!net.pending) clearTimeout(slowTimer);
      if (error === 'network') set('offline');
      else if (error === 'server') { set('server_error'); clearTimeout(serverTimer); serverTimer = setTimeout(() => net.status === 'server_error' && set('online'), 15000); }
      else if (net.status !== 'online' && (net.status !== 'offline' || navigator.onLine)) set('online');
    }
  });
  if (net.status === 'offline') document.addEventListener('DOMContentLoaded', paintBar);

  window.ReMindStates = { panel, kindFor, skeleton, busy, net, STATES, _set: set };
})();
