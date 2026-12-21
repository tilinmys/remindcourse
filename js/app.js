/* ReMind — single-page app. Hash routing, no build step.
   Program content and every learner's progress come from the API (server/main.py). */
(() => {
  'use strict';

  const api = window.ReMindAPI, UI = window.ReMindUI, Guide = window.ReMindGuide, Player = window.ReMindPlayer;
  const Brand = window.ReMindBrand;
  const { icon, esc, fmt, toast } = UI;
  const States = window.ReMindStates;
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'timeout' })), ms))]);
  const $app = document.getElementById('app');
  const IMG = window.REMIND_DATA.images;
  const introHeader = () => document.querySelector('.app-header')?.classList.add('intro');

  /* ------------------------------------------------------------------ */
  /* State                                                              */
  /* ------------------------------------------------------------------ */
  let WEEKS = window.REMIND_DATA.weeks;    // replaced by the server's program once signed in
  const TOTAL = 18;
  const emptyProgress = () => ({ videos: {}, worksheets: {}, quizzes: {}, stats: {} });
  const state = { user: null, progress: emptyProgress(), ready: false };
  let flash = null, cleanup = null, firstRender = true, booting = true;

  const vid = (w, v) => `w${w}v${v}`;
  const SEQ = () => WEEKS.flatMap(wk => wk.videos.map((x, i) => ({ w: wk.n, v: i + 1 })));
  const week = w => WEEKS[w - 1];
  const video = (w, v) => week(w).videos[v - 1];
  const vrec = (w, v) => state.progress.videos[vid(w, v)] || { pos: 0, max: 0, done: false, watched: 0 };
  const isDone = (w, v) => !!vrec(w, v).done;
  const seqIndex = (w, v) => (w - 1) * 2 + (v - 1);
  const isUnlocked = (w, v) => { const i = seqIndex(w, v); if (!i) return true; const p = SEQ()[i - 1]; return isDone(p.w, p.v); };
  const lockReason = (w, v) => v === 2 ? (w === 1 ? 'Finish Video 1 to unlock Video 2.' : `Finish Week ${w}, Video 1 to unlock this video.`)
    : `Finish Week ${w - 1}, Video 2 to unlock this video.`;
  const prereq = (w, v) => SEQ()[seqIndex(w, v) - 1];
  const wsrec = w => state.progress.worksheets[String(w)] || { done: false, answers: {} };
  const wsDone = w => !!wsrec(w).done;
  const wsStarted = w => Object.values(wsrec(w).answers || {}).some(a => a && String(a).trim());
  const weekCount = w => (isDone(w, 1) ? 1 : 0) + (isDone(w, 2) ? 1 : 0) + (wsDone(w) ? 1 : 0);
  const totalDone = () => WEEKS.reduce((s, wk) => s + weekCount(wk.n), 0);
  const videosDone = () => SEQ().filter(s => isDone(s.w, s.v)).length;
  const worksheetsDone = () => WEEKS.filter(wk => wsDone(wk.n)).length;
  const programDone = () => totalDone() === TOTAL;
  const pendingWorksheets = () => WEEKS.filter(wk => !wsDone(wk.n)).map(wk => wk.n);
  const isStarted = (w, v) => !isDone(w, v) && vrec(w, v).pos > 1;
  const quizRec = (w, v) => state.progress.quizzes[vid(w, v)];

  function nextAction() {
    if (programDone()) return { kind: 'complete' };
    const n = SEQ().find(s => !isDone(s.w, s.v));
    if (n) { const r = vrec(n.w, n.v); return { kind: 'video', w: n.w, v: n.v, started: r.pos > 1, pos: r.pos }; }
    return { kind: 'worksheet', w: pendingWorksheets()[0] };
  }
  const currentWeek = () => { const a = nextAction(); return a.kind === 'complete' ? null : a.w; };
  function nextStep() {
    const a = nextAction();
    if (a.kind === 'complete') return { href: '#/complete', label: 'See your program summary' };
    if (a.kind === 'worksheet') return { href: `#/week/${a.w}/worksheet`, label: `Open the Week ${a.w} worksheet` };
    return { href: `#/week/${a.w}/video/${a.v}`, label: `${a.started ? 'Resume' : 'Watch'} Week ${a.w}, Video ${a.v}: ${video(a.w, a.v).title}` };
  }

  const mins = sec => `${Math.max(1, Math.round(sec / 60))} min`;
  const pct = (a, b) => Math.round((a / b) * 100);
  const go = (path, replace) => { if (replace) location.replace('#' + path); else location.hash = path; };
  const firstName = () => (state.open && state.user?.name === 'Guest' ? '' : (state.user?.name || '').trim().split(/\s+/)[0]) || 'there';

  function photo(src, { alt = '', focus = 'center', eager = false, cls = '' } = {}) {
    return `<img class="${cls}" src="${src}" alt="${esc(alt)}" style="object-position:${focus}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
  }
  const weekImg = (w, opts = {}) => { const im = week(w).image; return photo(opts.small ? im.small : im.src, { focus: im.focus, ...opts }); };

  function ring(done, total, size = 96, stroke = 9, light) {
    const r = (size - stroke) / 2, c = 2 * Math.PI * r, off = c * (1 - done / total);
    return `<svg class="${size < 40 ? 'mini-ring' : 'ring'}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${done} of ${total} activities complete">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${light ? 'rgba(255,255,255,.2)' : '#F8E5E7'}" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${light ? '#fff' : '#5A2836'}" stroke-width="${stroke}" stroke-linecap="round"
        stroke-dasharray="${c}" stroke-dashoffset="${off}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    </svg>`;
  }
  const segments = () => `<div class="segments" aria-hidden="true">${WEEKS.map(wk =>
    `<div class="wk">${[isDone(wk.n, 1), isDone(wk.n, 2), wsDone(wk.n)].map(o => `<span class="${o ? 'on' : ''}"></span>`).join('')}</div>`).join('')}</div>`;

  function crumbs(items) {
    const parent = items[items.length - 2];
    return `<nav class="crumbs" aria-label="Breadcrumb">
      <a class="back-link" href="${parent.href}">${icon('left', 'icon icon-sm')}${esc(parent.label)}</a>
      <ol class="crumb-list">${items.map((it, i) => i === items.length - 1
        ? `<li><span aria-current="page">${esc(it.label)}</span></li>` : `<li><a href="${it.href}">${esc(it.label)}</a></li>`).join('')}</ol>
    </nav>`;
  }

  /* ------------------------------------------------------------------ */
  /* Data                                                               */
  /* ------------------------------------------------------------------ */
  async function loadAll() {
    const [prog, progress] = await Promise.all([api.program(), api.progress()]);
    WEEKS = prog.weeks;
    state.progress = progress;
    state.ready = true;
    Guide.init({ flags: state.user.flags, name: firstName(), nextStep });
  }
  async function refreshProgress(rerender) {
    try {
      state.progress = await api.progress();
      if (rerender && !['video'].includes(document.body.dataset.view)) render();
    } catch { /* offline: keep what we have */ }
  }
  document.addEventListener('remind:signedout', () => {
    if (!state.user) return;
    if (state.open) { location.reload(); return; }   // mock mode: a fresh guest is made on reload
    state.user = null; state.ready = false;
    toast('Log in again to carry on.', { icon: 'lock', title: 'Session ended', tone: 'info' });
    go('/login');
  });

  /* ------------------------------------------------------------------ */
  /* Shell                                                              */
  /* ------------------------------------------------------------------ */
  function tabbar(active) {
    const cw = currentWeek(), ns = nextStep(), here = location.hash || '#/';
    const tab = (href, ic, label, on, cls = '') => `<a class="tab ${cls}" href="${href}" ${on ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`;
    const wkHref = cw ? `#/week/${cw}` : '#/week/6';
    return `<nav class="tabbar" aria-label="Quick navigation">
      ${tab('#/', 'home', 'Program', active === 'home')}
      ${tab(wkHref, 'calendar', cw ? `Week ${cw}` : 'Weeks', active === 'week' + (cw || 6))}
      <button class="tab tab-help" id="tab-help" type="button">${icon('help')}<span>Help</span></button>
      <a class="tab-next" id="tab-next" href="${ns.href}" ${here === ns.href ? 'aria-current="page"' : ''} aria-label="${esc(ns.label)}">
        ${icon(programDone() ? 'award' : nextAction().kind === 'worksheet' ? 'doc' : 'play')}<span>${programDone() ? 'Summary' : 'Continue'}</span></a>
    </nav>`;
  }

  function shell(inner, active, withTabs) {
    const done = totalDone();
    const initial = (state.user?.name || state.user?.email || '?').trim()[0]?.toUpperCase() || '?';
    const admin = state.user?.role === 'admin';
    const cw = currentWeek();
    return `
      <header class="app-header">
        <div class="container">
          <a class="brand" href="#/" aria-label="ReMind by Her, program home">${Brand.inline()}</a>
          <nav class="header-nav" aria-label="Main">
            <a href="#/" ${active === 'home' ? 'aria-current="page"' : ''}>Program</a>
            ${cw ? `<a href="#/week/${cw}" ${active === 'week' + cw ? 'aria-current="page"' : ''}>This week</a>` : ''}
            ${admin ? `<a href="#/admin" ${active === 'admin' ? 'aria-current="page"' : ''}>Learners</a>` : ''}
          </nav>
          <div class="header-right">
            <a class="progress-pill" href="#/" title="Program progress">${ring(done, TOTAL, 24, 4)}<span>${done} of ${TOTAL}</span></a>
            <button class="help-btn" id="help-btn" aria-label="Help" title="Help">${icon('help')}</button>
            <button class="avatar-btn" id="account-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="account-menu" aria-label="Account">${esc(initial)}</button>
            <div class="menu" id="account-menu" role="menu" hidden>
              <div class="menu-head"><strong>${esc(state.user?.name || '')}</strong><span>${esc(state.user?.email || '')}</span></div>
              <button class="menu-item" role="menuitem" data-act="settings">${icon('gear')}<span class="grow">Settings<small>${state.open ? 'Text size, reminders, name' : 'Text size, reminders, name, password'}</small></span></button>
              <button class="menu-item" role="menuitem" data-act="help">${icon('help')}<span class="grow">Help centre<small>Questions and how things work</small></span></button>
              <button class="menu-item" role="menuitem" data-act="tour">${icon('play')}<span class="grow">Replay the welcome tour</span></button>
              ${admin ? `<a class="menu-item" role="menuitem" href="#/admin">${icon('users')}<span class="grow">Learner dashboard<small>Live progress for every learner</small></span></a>` : ''}
              ${state.open ? '' : `<div class="menu-sep" role="separator"></div>
              <button class="menu-item" role="menuitem" data-act="logout">${icon('logout')}<span class="grow">Log out</span></button>`}
            </div>
          </div>
        </div>
      </header>
      <main id="main" class="view-enter">${inner}</main>
      ${withTabs ? tabbar(active) : ''}`;
  }

  function mountShell() {
    const btn = document.getElementById('account-btn'), menu = document.getElementById('account-menu');
    if (!btn) return;
    const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
    const open = () => { menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); menu.querySelector('.menu-item').focus(); };
    btn.addEventListener('click', e => { e.stopPropagation(); menu.hidden ? open() : close(); });
    document.getElementById('help-btn').addEventListener('click', () => Guide.help());
    document.getElementById('tab-help')?.addEventListener('click', () => Guide.help());
    const onDoc = e => { if (!menu.hidden && !menu.contains(e.target)) close(); };
    const onKey = e => { if (e.key === 'Escape' && !menu.hidden) { close(); btn.focus(); } };
    document.addEventListener('click', onDoc);
    document.addEventListener('keydown', onKey);
    menu.addEventListener('click', async e => {
      const item = e.target.closest('[data-act], a');
      if (!item) return;
      close();
      const act = item.dataset.act;
      if (act === 'settings') window.ReMindSettings.open({ user: state.user, startWeek: currentWeek() || 1, onUser: u => { state.user = u; render(); } });
      else if (act === 'help') Guide.help();
      else if (act === 'tour') Guide.tour({ force: true });
      else if (act === 'logout') {
        const ok = await UI.confirm({ title: 'Log out of ReMind?', body: 'Your progress is saved to your account. Log back in any time, on any device, to carry on.', confirm: 'Log out', icon: 'logout' });
        if (!ok) return;
        await api.logout().catch(() => {});
        state.user = null; state.ready = false; state.progress = emptyProgress();
        sessionStorage.removeItem('remind.loaded');
        go('/login');
      }
    });
    return () => { document.removeEventListener('click', onDoc); document.removeEventListener('keydown', onKey); };
  }

  function updatePill() {
    const pill = document.querySelector('.progress-pill');
    if (pill) pill.innerHTML = `${ring(totalDone(), TOTAL, 24, 4)}<span>${totalDone()} of ${TOTAL}</span>`;
  }

  /* ------------------------------------------------------------------ */
  /* Auth views                                                         */
  /* ------------------------------------------------------------------ */
  function authFrame(inner) {
    return `
      <div class="auth view-enter">
        <section class="auth-photo photo" aria-label="About ReMind">
          ${photo(IMG.login.src, { alt: IMG.login.alt, focus: IMG.login.focus, eager: true })}
          <div class="auth-photo-copy">
            <p class="auth-tagline">A six-week brain workout for women.</p>
            <ul class="auth-facts" aria-label="Program at a glance">
              <li><strong>6</strong> weeks</li><li><strong>12</strong> short videos</li><li><strong>6</strong> worksheets</li>
            </ul>
            <p class="auth-foot">Go at your own pace. Your progress is saved to your account.</p>
          </div>
        </section>
        <main class="auth-main" id="main"><div class="auth-card">${Brand.lockup({ tagline: false })}${inner}</div></main>
      </div>`;
  }
  const field = (id, label, type, ac, ph, extra = '') => `
    <div class="field">
      <label for="${id}">${label}</label>
      <div class="input-wrap">
        <input class="input" id="${id}" name="${id}" type="${type}" autocomplete="${ac}" placeholder="${ph}" aria-describedby="${id}-err ${id}-hint" required ${extra}>
        ${type === 'password' ? `<button type="button" class="icon-btn pw-toggle" aria-label="Show password" aria-pressed="false">${icon('eye')}</button>` : ''}
      </div>
      <p class="field-error" id="${id}-err" role="alert"></p>
    </div>`;

  function viewLogin() {
    const html = authFrame(`
      <h1 tabindex="-1">Welcome back</h1>
      <p class="lead">Log in to carry on with your program.</p>
      <div class="form-alert" id="form-alert" role="alert" hidden></div>
      <form id="auth-form" novalidate>
        ${field('email', 'Email', 'email', 'email', 'you@example.com', 'inputmode="email"')}
        ${field('password', 'Password', 'password', 'current-password', 'Your password')}
        <p class="forgot-row"><button type="button" class="link-btn" id="forgot-btn">Forgot password?</button></p>
        <button class="btn btn-primary btn-lg btn-block" type="submit" id="auth-btn">Log in</button>
      </form>
      <p class="auth-switch">New to ReMind? <a href="#/signup">Create your account</a></p>`);
    return { name: 'login', title: 'Log in', html, bare: true, mount: () => mountAuth('login') };
  }

  function viewSignup() {
    const html = authFrame(`
      <h1 tabindex="-1">Create your account</h1>
      <p class="lead">It takes a minute. Your progress follows you on any device.</p>
      <div class="form-alert" id="form-alert" role="alert" hidden></div>
      <form id="auth-form" novalidate>
        ${field('name', 'First name', 'text', 'given-name', 'What should we call you?', 'maxlength="60"')}
        ${field('email', 'Email', 'email', 'email', 'you@example.com', 'inputmode="email"')}
        ${field('password', 'Password', 'password', 'new-password', 'At least 8 characters', 'minlength="8"')}
        <div class="pw-meter" id="pw-meter" aria-live="polite"><div class="pw-bars"><i></i><i></i><i></i><i></i></div><span id="pw-label">Use 8 or more characters</span></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit" id="auth-btn">Create account</button>
      </form>
      <p class="fine">By creating an account you agree that lessons are for your personal use only.</p>
      <p class="auth-switch">Already have an account? <a href="#/login">Log in</a></p>`);
    return { name: 'signup', title: 'Create account', html, bare: true, mount: () => mountAuth('signup') };
  }

  function strength(pw) {
    let s = 0;
    if (pw.length >= 8) s++;
    if (pw.length >= 12) s++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
    if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
    if (pw.length < 8) s = Math.min(s, 1);
    return s;
  }

  function mountAuth(mode) {
    document.getElementById('forgot-btn')?.addEventListener('click', () => window.ReMindSettings.forgot());
    const form = document.getElementById('auth-form');
    const $alert = document.getElementById('form-alert');
    const fields = [...form.querySelectorAll('.input')];
    const setErr = (input, msg) => {
      input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      document.getElementById(input.id + '-err').innerHTML = msg ? `${icon('alert')}${esc(msg)}` : '';
    };
    const check = input => {
      const v = input.value.trim();
      let msg = '';
      if (input.id === 'name') msg = v ? '' : 'Tell us your first name.';
      if (input.id === 'email') msg = !v ? 'Enter your email address.' : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? 'Enter an email like name@example.com.' : '';
      if (input.id === 'password') msg = !input.value ? 'Enter your password.' : mode === 'signup' && input.value.length < 8 ? 'Use at least 8 characters.' : '';
      setErr(input, msg); return !msg;
    };
    fields.forEach(f => {
      f.addEventListener('blur', () => f.value && check(f));
      f.addEventListener('input', () => { $alert.hidden = true; if (f.getAttribute('aria-invalid') === 'true') check(f); });
    });
    form.querySelectorAll('.pw-toggle').forEach(b => b.addEventListener('click', () => {
      const pw = b.previousElementSibling, show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      b.setAttribute('aria-pressed', show); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      b.innerHTML = icon(show ? 'eyeOff' : 'eye');
    }));
    if (mode === 'signup') {
      const pw = form.password, meter = document.getElementById('pw-meter'), label = document.getElementById('pw-label');
      const words = ['Use 8 or more characters', 'Okay. Longer is stronger', 'Good password', 'Strong password', 'Very strong password'];
      pw.addEventListener('input', () => {
        const s = pw.value ? strength(pw.value) : 0;
        meter.dataset.s = pw.value ? s : '';
        label.textContent = pw.value ? words[s] : words[0];
      });
    }
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const bad = fields.find(f => !check(f));
      if (bad) return bad.focus();
      const btn = document.getElementById('auth-btn'), label = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner" aria-hidden="true"></span> ${mode === 'login' ? 'Logging in…' : 'Creating your account…'}`;
      try {
        const r = mode === 'login'
          ? await api.login(form.email.value.trim(), form.password.value)
          : await api.signup(form.name.value.trim(), form.email.value.trim(), form.password.value);
        state.user = r.user;
        const loading = Brand.loader({ message: mode === 'login' ? `Welcome back, ${firstName()}` : 'Preparing your program' });
        await loadAll();
        sessionStorage.setItem('remind.loaded', '1');
        go('/');
        loading.then(() => { introHeader(); if (mode === 'signup' || !Guide.seen('tour.welcome')) startGuides(); });
      } catch (err) {
        btn.disabled = false; btn.textContent = label;
        $alert.hidden = false;
        $alert.innerHTML = `${icon('alert')}<span>${esc(err.message)}${err.code === 'email_taken' ? ' <a href="#/login">Log in</a>' : ''}</span>`;
        if (err.code === 'wrong_credentials') { form.password.value = ''; form.password.focus(); }
      }
    });
    if (!matchMedia('(pointer: coarse)').matches) fields[0].focus();
  }

  function startGuides() {
    if (state.user?.role === 'admin') return;      // admins don't need the learner tour
    Guide.tour().then(() => setTimeout(() => { if (document.body.dataset.view === 'home') Guide.coach(Guide.HOME_STEPS, 'coach.home'); }, 350));
  }

  /* ------------------------------------------------------------------ */
  /* Home                                                               */
  /* ------------------------------------------------------------------ */
  function heroCard() {
    const a = nextAction(), done = totalDone();
    if (a.kind === 'complete') {
      return `<section class="hero-card has-photo" aria-labelledby="hero-t">
        <div class="hero-photo">${photo(IMG.complete.src, { focus: IMG.complete.focus, eager: true })}</div>
        <p class="hero-eyebrow">Program complete</p>
        <h2 class="hero-title" id="hero-t">You completed ReMind</h2>
        <p class="hero-meta"><span>${icon('award', 'icon icon-sm')}6 weeks · 12 videos · 6 worksheets</span></p>
        <div class="hero-actions"><a class="btn btn-light btn-lg" id="hero-cta" href="#/complete">${icon('award')}See your summary</a></div>
      </section>`;
    }
    if (a.kind === 'worksheet') {
      const ws = week(a.w).worksheet;
      return `<section class="hero-card has-photo" aria-labelledby="hero-t">
        <div class="hero-photo">${weekImg(a.w, { eager: true })}</div>
        <p class="hero-eyebrow">All 12 videos finished</p>
        <h2 class="hero-title" id="hero-t">Week ${a.w} worksheet: ${esc(ws.title)}</h2>
        <p class="hero-meta"><span>${icon('clock', 'icon icon-sm')}About ${ws.minutes} min</span><span>${TOTAL - done} ${TOTAL - done === 1 ? 'activity' : 'activities'} left</span></p>
        <div class="hero-actions"><a class="btn btn-light btn-lg" id="hero-cta" href="#/week/${a.w}/worksheet">${icon('doc')}Open Week ${a.w} worksheet</a></div>
      </section>`;
    }
    const v = video(a.w, a.v), wk = week(a.w);
    const isFirst = done === 0 && !a.started;
    const label = a.started ? `Resume Week ${a.w}, Video ${a.v}` : isFirst ? 'Start Week 1' : `Watch Week ${a.w}, Video ${a.v}`;
    return `<section class="hero-card has-photo" aria-labelledby="hero-t">
      <div class="hero-photo">${weekImg(a.w, { eager: true })}</div>
      <p class="hero-eyebrow">${isFirst ? 'Start here' : a.started ? 'Pick up where you left off' : 'Up next'} · Week ${a.w}, Video ${a.v}</p>
      <h2 class="hero-title" id="hero-t">${esc(isFirst ? `Week 1: ${wk.theme}` : v.title)}</h2>
      <p class="hero-meta">
        <span>${icon('clock', 'icon icon-sm')}${mins(v.duration)}</span>
        ${a.started ? `<span>Saved at ${fmt(a.pos)} of ${fmt(v.duration)}</span>` : isFirst ? `<span>${esc(wk.summary)}</span>` : `<span>${esc(wk.theme)}</span>`}
      </p>
      ${a.started ? `<div class="hero-progress" aria-hidden="true"><span style="width:${pct(a.pos, v.duration)}%"></span></div>` : ''}
      <div class="hero-actions"><a class="btn btn-light btn-lg" id="hero-cta" href="#/week/${a.w}/video/${a.v}">${icon('play')}${label}</a></div>
    </section>`;
  }

  function weekCards() {
    const cur = currentWeek();
    return `<ol class="week-list">${WEEKS.map(wk => {
      const c = weekCount(wk.n), isCur = wk.n === cur;
      const later = !isUnlocked(wk.n, 1) && c === 0;
      const sub = c === 3 ? `${icon('check')}3 of 3 complete` : c > 0 || isStarted(wk.n, 1) ? `${c} of 3 complete`
        : isUnlocked(wk.n, 1) ? 'Ready to start' : 'View week · videos unlock in order';
      const dots = [isDone(wk.n, 1), isDone(wk.n, 2), wsDone(wk.n)];
      return `<li><a class="week-card ${c === 3 ? 'is-complete' : ''} ${later ? 'is-later' : ''} ${isCur ? 'is-current' : ''}" href="#/week/${wk.n}" aria-label="Week ${wk.n}, ${esc(wk.theme)}. ${c} of 3 complete${isCur ? ', current week' : ''}">
        <span class="week-thumb">${weekImg(wk.n, { small: true })}<span class="tag">${c === 3 ? icon('check') : wk.n}</span></span>
        <span class="week-body">
          <span class="week-title">Week ${wk.n} ${isCur ? '<span class="badge badge-available">Current</span>' : ''}</span>
          <span class="week-theme">${esc(wk.theme)}</span>
          <span class="week-sub">${sub}</span>
        </span>
        <span class="dots" aria-hidden="true">${dots.map(d => `<i class="${d ? 'on' : ''}"></i>`).join('')}</span>
        ${icon('right', 'icon chev')}
      </a></li>`;
    }).join('')}</ol>`;
  }

  function greeting() {
    const h = new Date().getHours();
    const part = h < 5 ? 'Hello' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    return `${part}, ${esc(firstName())}`;
  }

  // Returning after a break: say hello, no guilt, and point at exactly where she left off.
  function welcomeBack() {
    const key = `remind.lastVisit.${state.user?.id}`;
    const last = +localStorage.getItem(key) || 0, now = Date.now();
    if (!sessionStorage.getItem(key)) { sessionStorage.setItem(key, String(last)); localStorage.setItem(key, String(now)); }
    const prev = +sessionStorage.getItem(key);
    const days = prev ? Math.floor((now - prev) / 864e5) : 0;
    if (days < 5 || totalDone() === 0 || programDone() || sessionStorage.getItem(key + '.x')) return '';
    const ns = nextStep();
    return `<section class="welcome-back" aria-label="Welcome back">
      <a class="wb-link" href="${ns.href}"><span class="wb-ic">${icon('heart')}</span>
        <span class="nt-txt"><small>Welcome back · ${days} days</small><b>Pick up where you left off</b></span>
        <span class="nt-go" aria-hidden="true">${icon('arrowRight')}</span></a>
      <button class="icon-btn" data-wb-x aria-label="Dismiss">${icon('close')}</button>
    </section>`;
  }

  function viewHome() {
    const done = totalDone(), st = state.progress.stats || {};
    const streak = st.streak_days || 0;
    const sub = done === 0 ? '6 weeks · 12 short videos · 6 worksheets'
      : programDone() ? 'All done. Revisit anything, any time.'
      : `${done} of ${TOTAL} done${done >= 9 ? ' · past halfway' : ''}`;
    const html = `
      <div class="container page">
        <header class="page-head home-head">
          <p class="eyebrow">${greeting()}</p>
          <h1 tabindex="-1">Your six-week program</h1>
          <p class="sub">${sub}</p>
          <div class="chip-row">
            ${streak >= 2 ? `<span class="chip">${icon('calendar', 'icon icon-sm')}${streak}-day streak</span>` : ''}
            ${st.played_seconds ? `<span class="chip">${icon('clock', 'icon icon-sm')}${UI.dur(st.played_seconds)} watched</span>` : ''}
            ${st.quiz_questions ? `<span class="chip">${icon('check', 'icon icon-sm')}${st.quiz_correct}/${st.quiz_questions} correct</span>` : ''}
          </div>
          ${segments()}
          <ul class="stat-strip" aria-label="Progress">
            <li><strong>${videosDone()}<small>/12</small></strong><span>Videos</span></li>
            <li><strong>${worksheetsDone()}<small>/6</small></strong><span>Worksheets</span></li>
            <li><strong>${WEEKS.filter(wk => weekCount(wk.n) === 3).length}<small>/6</small></strong><span>Weeks done</span></li>
          </ul>
        </header>
        ${welcomeBack()}
        <div class="home-grid">
          <div class="home-main">
            ${heroCard()}
            ${tiles(comingUp(nextAction().kind === 'video'), 'Coming up')}
            <section aria-labelledby="weeks-h">
              <div class="section-head"><h2 id="weeks-h">Weeks</h2></div>
              ${weekCards()}
            </section>
          </div>
          <aside class="home-aside" aria-label="Progress and tips">
            <section class="card card-pad progress-card" aria-labelledby="prog-h">
              <h2 id="prog-h" class="sr-only">Progress</h2>
              <div class="ring-wrap">${ring(done, TOTAL)}<div><p class="ring-num">${done}<small> / ${TOTAL}</small></p><p class="muted small">activities complete</p></div></div>
              ${segments()}
              <ul class="stat-list">
                <li><span>Videos watched</span><strong>${videosDone()} of 12</strong></li>
                <li><span>Worksheets done</span><strong>${worksheetsDone()} of 6</strong></li>
                <li><span>Weeks complete</span><strong>${WEEKS.filter(wk => weekCount(wk.n) === 3).length} of 6</strong></li>
              </ul>
            </section>
            <section class="card card-pad" aria-labelledby="how-h">
              <h2 id="how-h" style="font-size:1.05rem">How it works</h2>
              <ul class="how-list">
                <li><span class="icon-wrap">${icon('play')}</span><div><strong>Videos unlock in order</strong><span>Finish one, the next opens.</span></div></li>
                <li><span class="icon-wrap">${icon('check')}</span><div><strong>2 quick questions</strong><span>After each video. Not graded.</span></div></li>
                <li><span class="icon-wrap">${icon('doc')}</span><div><strong>Worksheets, any time</strong><span>Never block your videos.</span></div></li>
              </ul>
              <button class="btn btn-ghost btn-sm mt-8" id="how-help">${icon('help', 'icon icon-sm')}Help</button>
            </section>
          </aside>
        </div>
      </div>`;
    return {
      name: 'home', title: 'Your program', html, active: 'home',
      mount() {
        document.getElementById('how-help').addEventListener('click', () => Guide.help());
        document.querySelector('[data-wb-x]')?.addEventListener('click', e => {
          sessionStorage.setItem(`remind.lastVisit.${state.user?.id}.x`, '1');
          e.target.closest('.welcome-back').remove();
        });
        if (Guide.seen('tour.welcome') && !Guide.seen('coach.home') && !booting) setTimeout(() => Guide.coach(Guide.HOME_STEPS, 'coach.home'), 600);
      }
    };
  }

  /* ------------------------------------------------------------------ */
  /* Week overview                                                      */
  /* ------------------------------------------------------------------ */
  function videoRow(w, v) {
    const x = video(w, v), r = vrec(w, v);
    const done = r.done, unlocked = isUnlocked(w, v), started = isStarted(w, v);
    const a = nextAction(), isNext = a.kind === 'video' && a.w === w && a.v === v;
    const q = quizRec(w, v);
    let status, badge, note = '', actions;
    if (done) {
      status = `<span class="status-icon complete">${icon('check')}</span>`;
      badge = `<span class="badge badge-complete">${icon('check')}Complete</span>`;
      note = q ? `<p class="activity-note">${icon('check', 'icon icon-sm')}Quick check: ${q.best} of ${q.total}</p>` : `<p class="activity-note"><a href="#/week/${w}/video/${v}/done">Take the quick check</a></p>`;
      actions = `<a class="btn btn-secondary btn-sm" href="#/week/${w}/video/${v}">${icon('replay', 'icon icon-sm')}Watch again</a>
                 <a class="btn btn-ghost btn-sm" href="#/week/${w}/video/${v}/done">${icon('book', 'icon icon-sm')}Reflection</a>`;
    } else if (unlocked) {
      const p = pct(r.pos, x.duration);
      status = started ? `<span class="status-icon progress" style="--p:${p}">${icon('play')}</span>` : `<span class="status-icon available">${icon('play')}</span>`;
      badge = started ? `<span class="badge badge-progress">In progress</span>` : `<span class="badge badge-available">Available</span>`;
      if (started) note = `<div class="activity-progress"><div class="bar" aria-hidden="true"><span style="width:${p}%"></span></div>Saved at ${fmt(r.pos)}</div>`;
      else if (v === 1 && w > 1) note = `<p class="activity-note">${icon('check', 'icon icon-sm')}You finished Week ${w - 1}, Video 2.</p>`;
      actions = `<a class="btn btn-primary btn-sm" href="#/week/${w}/video/${v}">${icon('play', 'icon icon-sm')}${started ? 'Resume' : 'Watch'} Video ${v}</a>`;
    } else {
      const p = prereq(w, v);
      status = `<span class="status-icon locked">${icon('lock')}</span>`;
      badge = `<span class="badge badge-locked">${icon('lock')}Locked</span>`;
      note = `<p class="activity-note">${esc(lockReason(w, v))}</p>`;
      actions = isUnlocked(p.w, p.v) ? `<a class="btn btn-ghost btn-sm" href="#/week/${p.w}/video/${p.v}">Go to ${p.w === w ? '' : `Week ${p.w}, `}Video ${p.v}${icon('arrowRight', 'icon icon-sm')}</a>` : '';
    }
    return `<li><article class="activity ${unlocked ? '' : 'is-locked'} ${isNext ? 'is-next' : ''}" aria-labelledby="v${w}${v}">
      ${status}
      <div class="activity-body">
        <p class="activity-kicker">Video ${v} · ${mins(x.duration)} ${badge}</p>
        <h3 class="activity-title" id="v${w}${v}">${esc(x.title)}</h3>
        ${note}
      </div>
      ${actions ? `<div class="activity-actions">${actions}</div>` : ''}
    </article></li>`;
  }

  function worksheetRow(w) {
    const ws = week(w).worksheet, done = wsDone(w), started = wsStarted(w), due = !done && isDone(w, 2);
    const badge = done ? `<span class="badge badge-complete">${icon('check')}Complete</span>`
      : due ? `<span class="badge badge-due">Ready to complete</span>`
      : started ? `<span class="badge badge-progress">In progress</span>` : `<span class="badge badge-available">Open any time</span>`;
    return `<li><article class="activity" aria-labelledby="ws${w}">
      <span class="status-icon worksheet ${done ? 'complete' : ''}">${icon(done ? 'check' : 'doc')}</span>
      <div class="activity-body"><p class="activity-kicker">Worksheet · About ${ws.minutes} min ${badge}</p><h3 class="activity-title" id="ws${w}">${esc(ws.title)}</h3></div>
      <div class="activity-actions"><a class="btn ${due ? 'btn-primary' : 'btn-secondary'} btn-sm" href="#/week/${w}/worksheet">${done ? 'View worksheet' : 'Open worksheet'}</a></div>
    </article></li>`;
  }

  function weekSteps(w, here) {
    const a = nextAction();
    const step = (k, label, sub, href, st) => `<li class="wstep is-${st} ${here === k ? 'is-here' : ''}">
        ${href ? `<a href="${href}">` : '<div>'}
          <span class="wstep-dot">${icon(st === 'done' ? 'check' : st === 'locked' ? 'lock' : k === 'ws' ? 'doc' : 'play')}</span>
          <span class="wstep-t">${label}</span><span class="wstep-s">${sub}</span>
        ${href ? '</a>' : '</div>'}
      </li>`;
    const vs = v => isDone(w, v) ? 'done' : !isUnlocked(w, v) ? 'locked' : a.kind === 'video' && a.w === w && a.v === v ? 'next' : 'open';
    const vsub = v => ({ done: 'Done', locked: 'Locked', next: isStarted(w, v) ? 'Resume' : 'Up next', open: 'Ready' })[vs(v)];
    const ws = wsDone(w) ? 'done' : isDone(w, 2) ? 'next' : 'open';
    return `<ol class="wsteps" aria-label="Week ${w} steps">
      ${step('v1', 'Video 1', vsub(1), isUnlocked(w, 1) ? `#/week/${w}/video/1` : '', vs(1))}
      ${step('v2', 'Video 2', vsub(2), isUnlocked(w, 2) ? `#/week/${w}/video/2` : '', vs(2))}
      ${step('ws', 'Worksheet', ws === 'done' ? 'Done' : 'Any time', `#/week/${w}/worksheet`, ws)}
    </ol>`;
  }

  function viewWeek(w) {
    const wk = week(w), c = weekCount(w);
    const html = `
      <div class="container page">
        ${crumbs([{ label: 'Program', href: '#/' }, { label: `Week ${w}` }])}
        <div class="week-grid">
          <div>
            <header class="week-cover photo">
              ${weekImg(w, { eager: true })}
              <div>
                <p class="eyebrow">Week ${w} of 6 · ${esc(wk.theme)}</p>
                <h1 tabindex="-1">Week ${w}</h1>
                <div class="progress-line">
                  <span class="label">${c} of 3 activities complete</span>
                  <div class="bar" role="progressbar" aria-label="Week progress" aria-valuemin="0" aria-valuemax="3" aria-valuenow="${c}"><span style="width:${pct(c, 3)}%"></span></div>
                </div>
              </div>
            </header>
            ${weekSteps(w)}
            ${Guide.note('tips.week', { ic: 'compass', title: 'How a week works', body: 'Video 1 → Video 2 → Worksheet (any time).' })}
            <section class="group" aria-labelledby="vids-h"><h2 class="group-title" id="vids-h">Videos</h2><ul class="activity-list">${videoRow(w, 1)}${videoRow(w, 2)}</ul></section>
            <section class="group" aria-labelledby="ws-h"><h2 class="group-title" id="ws-h">Worksheet</h2><ul class="activity-list">${worksheetRow(w)}</ul></section>
          </div>
          <aside class="week-aside" aria-label="About this week">
            <section class="card card-pad">
              <p class="eyebrow">This week</p>
              <h2 class="aside-title mt-8">${esc(wk.theme)}</h2>
              <p class="muted mt-8">${esc(wk.summary)}</p>
              <ul class="how-list">
                <li><span class="icon-wrap">${icon('play')}</span><div><strong>2 short videos</strong><span>Watch to the end to unlock the next one.</span></div></li>
                <li><span class="icon-wrap">${icon('doc')}</span><div><strong>1 worksheet</strong><span>Separate from videos. Complete it any time.</span></div></li>
              </ul>
            </section>
            <nav class="week-nav" aria-label="Other weeks">
              ${w > 1 ? `<a class="btn btn-secondary btn-sm" href="#/week/${w - 1}">${icon('left', 'icon icon-sm')}Week ${w - 1}</a>` : ''}
              ${w < 6 ? `<a class="btn btn-secondary btn-sm" href="#/week/${w + 1}">Week ${w + 1}${icon('right', 'icon icon-sm')}</a>` : ''}
            </nav>
          </aside>
        </div>
      </div>`;
    return { name: 'week', title: `Week ${w}`, html, active: 'week' + w };
  }

  /* ------------------------------------------------------------------ */
  /* Video                                                              */
  /* ------------------------------------------------------------------ */
  function weekRail(w, cur) {
    const items = [1, 2].map(v => {
      const x = video(w, v), done = isDone(w, v), unlocked = isUnlocked(w, v), here = cur === v;
      const ic = done ? 'check' : unlocked ? 'play' : 'lock';
      const sub = done ? 'Complete' : unlocked ? (isStarted(w, v) ? `Saved at ${fmt(vrec(w, v).pos)}` : 'Available') : 'Locked';
      const inner = `<span class="row-icon">${icon(ic)}</span><span class="row-text"><strong>Video ${v}: ${esc(x.title)}</strong><span>${here ? 'Now playing' : sub}</span></span>`;
      const cls = `${here ? 'is-current' : ''} ${done ? 'is-done' : ''}`;
      return `<li>${unlocked && !here ? `<a class="${cls}" href="#/week/${w}/video/${v}">${inner}</a>` : `<div class="row ${cls}" ${here ? 'aria-current="page"' : ''}>${inner}</div>`}</li>`;
    });
    const wd = wsDone(w);
    items.push(`<li><a class="${wd ? 'is-done' : ''}" href="#/week/${w}/worksheet"><span class="row-icon">${icon(wd ? 'check' : 'doc')}</span><span class="row-text"><strong>Worksheet: ${esc(week(w).worksheet.title)}</strong><span>${wd ? 'Complete' : 'Open any time'}</span></span></a></li>`);
    return `<section class="card card-pad" aria-labelledby="rail-h"><p class="eyebrow" id="rail-h">Week ${w} · ${weekCount(w)} of 3 complete</p><ul class="up-next-list">${items.join('')}</ul></section>`;
  }

  function nextInfo(w, v) {
    const n = SEQ()[seqIndex(w, v) + 1];
    if (!n) return null;
    return {
      w: n.w, v: n.v,
      label: `${n.w === w ? '' : `Week ${n.w} · `}Video ${n.v}: ${video(n.w, n.v).title}`,
      short: n.w === w ? `Video ${n.v}` : `Week ${n.w}, Video ${n.v}`,
      img: week(n.w).image.small, href: `#/week/${n.w}/video/${n.v}`
    };
  }

  /* Compact next-step tile: thumbnail · two short lines · arrow. Used wherever we point to what's next. */
  function tile({ href, img, ic = 'play', k, t, primary = false, locked = false, id = '' }) {
    return `<a class="ntile ${primary ? 'is-primary' : ''} ${locked ? 'is-locked' : ''}" href="${href}" ${id ? `id="${id}"` : ''}>
      <span class="nt-thumb">${img ? photo(img.small, { focus: img.focus }) : ''}<span class="nt-ic">${icon(ic)}</span></span>
      <span class="nt-txt"><small>${k}</small><b>${esc(t)}</b></span>
      <span class="nt-go" aria-hidden="true">${icon(locked ? 'lock' : 'arrowRight')}</span>
    </a>`;
  }
  const videoTile = (w, v, opts = {}) => {
    const x = video(w, v), r = vrec(w, v), open = isUnlocked(w, v);
    const state = isDone(w, v) ? 'Watched' : r.pos > 1 ? `Resume ${fmt(r.pos)}` : open ? mins(x.duration) : 'Locked';
    return tile({ href: open ? `#/week/${w}/video/${v}` : `#/week/${w}`, img: week(w).image, ic: isDone(w, v) ? 'replay' : 'play',
      k: `${opts.label ? opts.label + ' · ' : ''}W${w} · Video ${v} · ${state}`, t: x.title, locked: !open, ...opts });
  };
  const wsTile = (w, opts = {}) => tile({ href: `#/week/${w}/worksheet`, ic: 'doc',
    k: `${opts.label ? opts.label + ' · ' : ''}W${w} · Worksheet · ${week(w).worksheet.minutes} min`, t: week(w).worksheet.title, ...opts });
  // What comes after the current step: the next videos in order, then any open worksheets.
  function comingUp(skipFirst, max = 4) {
    const vids = SEQ().filter(s => !isDone(s.w, s.v)).slice(skipFirst ? 1 : 0, skipFirst ? 3 : 2).map(s => videoTile(s.w, s.v));
    const ws = WEEKS.filter(wk => !wsDone(wk.n) && isDone(wk.n, 2)).map(wk => wsTile(wk.n));
    return [...ws, ...vids].slice(0, max);
  }
  const tiles = (items, title, ic = 'layers') => items.length ? `<section class="ntiles-wrap" aria-label="${esc(title)}">
      <h2 class="nt-head">${icon(ic)}${esc(title)}</h2><div class="ntiles">${items.join('')}</div></section>` : '';

  function viewVideo(w, v) {
    const x = video(w, v), wk = week(w);
    const crumb = crumbs([{ label: 'Program', href: '#/' }, { label: `Week ${w}`, href: `#/week/${w}` }, { label: `Video ${v}` }]);
    if (!isUnlocked(w, v)) {
      const p = prereq(w, v);
      const html = `<div class="container narrow page">${crumb}
        <section class="locked-panel">
          <div class="seal">${icon('lock', 'icon')}</div>
          <p class="eyebrow">Week ${w} · Video ${v}</p>
          <h1 tabindex="-1" class="mt-8">This video opens soon</h1>
          <p class="muted mt-16">${esc(lockReason(w, v))} Videos open in order so each idea builds on the last.</p>
          <div class="action-bar center">
            ${isUnlocked(p.w, p.v) ? `<a class="btn btn-primary btn-lg" href="#/week/${p.w}/video/${p.v}">${icon('play')}Go to ${p.w === w ? '' : `Week ${p.w}, `}Video ${p.v}</a>` : ''}
            <a class="btn btn-secondary btn-lg" href="#/week/${w}">Back to Week ${w}</a>
          </div>
        </section></div>`;
      return { name: 'video-locked', title: 'Locked video', html, active: 'week' + w };
    }
    const done = isDone(w, v), next = nextInfo(w, v);
    const hint = done ? `${icon('check')}You've finished this video. Replay it or jump to any part.`
      : next ? `${icon('lock')}${esc(next.short)} unlocks when this video finishes.` : `${icon('award')}This is the final video in the program.`;
    const html = `
      <div class="container page">
        ${crumb}
        <div class="video-grid">
          <div>
            ${Player.html({ w, v, vid: { ...x, id: vid(w, v) }, poster: wk.image.src })}
            <header class="video-head">
              <p class="eyebrow">Week ${w} · Video ${v} · ${esc(wk.theme)}</p>
              <h1 tabindex="-1">${esc(x.title)}</h1>
              <p class="unlock-hint" id="unlock-hint">${hint}</p>
              <div class="resume-chip" id="resume-chip" hidden></div>
            </header>
            <section class="about" aria-labelledby="about-h"><h2 id="about-h">In this video</h2><p>${esc(x.about)}</p></section>
            <p class="player-legend">${icon('shield', 'icon icon-sm')}Personal use only · downloads off</p>
          </div>
          <aside aria-label="This week">${weekRail(w, v)}</aside>
        </div>
      </div>`;
    return { name: 'video', title: x.title, html, active: 'week' + w, mount: () => mountVideo(w, v) };
  }

  function mountVideo(w, v) {
    const id = vid(w, v), x = video(w, v);
    const wasDone = isDone(w, v), weekBefore = weekCount(w);
    const teardown = Player.mount({
      w, v, vid: { ...x, id }, next: nextInfo(w, v),
      showTips: !Guide.seen('tips.player'),
      onTipsSeen: () => Guide.markSeen('tips.player'),
      completionHref: `#/week/${w}/video/${v}/done`,
      nextHref: nextInfo(w, v)?.href || '#/videos-complete',
      onResume(at, restart) {
        const chip = document.getElementById('resume-chip');
        chip.hidden = false;
        chip.innerHTML = `<span>${icon('clock', 'icon icon-sm')} Picking up from ${fmt(at)}</span><button class="link-btn" id="restart">Start from the beginning</button>`;
        document.getElementById('restart').addEventListener('click', () => { restart(); chip.hidden = true; });
      },
      onCompleted() {
        const r = state.progress.videos[id] = { ...vrec(w, v), done: true, pos: 0 };
        r.max = x.duration;
        flash = { type: 'video', w, v, fresh: !wasDone, weekJustDone: weekBefore < 3 && weekCount(w) === 3 };
        updatePill();
        const chip = document.getElementById('resume-chip'); if (chip) chip.hidden = true;
        const hint = document.getElementById('unlock-hint');
        const n = nextInfo(w, v);
        if (hint && n) hint.innerHTML = `${icon('unlock')}${esc(n.short)} is unlocked.`;
        refreshProgress(false);
      }
    });
    return () => {
      const r = teardown();
      if (!r) return;
      if (!r.completed && !isDone(w, v)) {
        state.progress.videos[id] = { ...vrec(w, v), pos: r.pos };
        if (r.started && r.pos > 1) toast(`Saved at ${fmt(r.pos)}. Video ${v} will pick up from here.`, { icon: 'clock' });
      }
    };
  }

  /* ------------------------------------------------------------------ */
  /* Video complete: quick check + optional reflection                  */
  /* ------------------------------------------------------------------ */
  function quizBlock(w, v) {
    const x = video(w, v), q = quizRec(w, v);
    return `<section class="quiz card" id="quiz" aria-labelledby="quiz-h">
      <div class="quiz-head">
        <span class="quiz-ic">${icon('check')}</span>
        <div><p class="eyebrow">Quick check · ${x.quiz.length} questions</p><h2 id="quiz-h">What stuck with you?</h2></div>
        ${q ? `<span class="badge badge-complete">Best ${q.best} of ${q.total}</span>` : ''}
      </div>
      ${Guide.note('tips.quiz', { ic: 'heart', title: 'Not a test', body: 'Answers show straight away. Retry any time.' })}
      <form id="quiz-form" novalidate>
        ${x.quiz.map((qq, i) => `<fieldset class="q" data-i="${i}">
          <legend><b>${i + 1}.</b> ${esc(qq.prompt)}</legend>
          <div class="q-opts">${qq.options.map((o, j) => `<label class="q-opt"><input type="radio" name="q${i}" value="${j}"><span class="q-dot" aria-hidden="true"></span><span>${esc(o)}</span></label>`).join('')}</div>
          <p class="q-why" hidden></p>
        </fieldset>`).join('')}
        <div class="quiz-foot">
          <span class="muted small" id="quiz-state">Answer both to check</span>
          <button class="btn btn-primary" id="quiz-submit" disabled>Check my answers</button>
        </div>
      </form>
    </section>`;
  }

  function mountQuiz(w, v) {
    const form = document.getElementById('quiz-form');
    if (!form) return;
    const x = video(w, v), t0 = Date.now();
    const btn = document.getElementById('quiz-submit'), st = document.getElementById('quiz-state');
    const answers = () => x.quiz.map((_, i) => { const c = form.querySelector(`input[name="q${i}"]:checked`); return c ? +c.value : -1; });
    form.addEventListener('change', () => {
      const a = answers(), n = a.filter(i => i >= 0).length;
      btn.disabled = n < x.quiz.length;
      st.textContent = n < x.quiz.length ? `${n} of ${x.quiz.length} answered` : 'Ready when you are';
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (form.dataset.done) { form.reset(); delete form.dataset.done; form.querySelectorAll('.q').forEach(f => { f.className = 'q'; f.querySelector('.q-why').hidden = true; f.querySelectorAll('.q-opt').forEach(l => l.className = 'q-opt'); f.disabled = false; }); btn.textContent = 'Check my answers'; btn.disabled = true; st.textContent = 'Answer both to check'; return; }
      btn.disabled = true; btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Checking…';
      try {
        const r = await api.quiz(vid(w, v), answers(), Date.now() - t0);
        r.results.forEach((res, i) => {
          const f = form.querySelector(`.q[data-i="${i}"]`);
          f.classList.add(res.correct ? 'right' : 'wrong');
          f.querySelectorAll('.q-opt').forEach((l, j) => {
            if (j === res.answer) l.classList.add('is-answer');
            if (j === res.chosen && !res.correct) l.classList.add('is-wrong');
          });
          const why = f.querySelector('.q-why');
          why.hidden = false;
          why.innerHTML = `${icon(res.correct ? 'check' : 'info', 'icon icon-sm')}<span><b>${res.correct ? 'Yes!' : 'Not quite.'}</b> ${esc(res.why)}</span>`;
          f.disabled = true;
        });
        const msg = r.score === r.total ? 'Both right. Lovely.' : r.score ? 'One right. Have a look at the note below.' : 'Have a look at the notes. You can try again.';
        st.innerHTML = `<b>${r.score} of ${r.total}</b> · ${msg}`;
        form.dataset.done = '1';
        btn.disabled = false; btn.textContent = 'Try again';
        state.progress.quizzes[vid(w, v)] = { best: Math.max(r.score, quizRec(w, v)?.best || 0), total: r.total, attempts: (quizRec(w, v)?.attempts || 0) + 1 };
        Guide.markSeen('tips.quiz');
        refreshProgress(false);
        document.getElementById('ref-h')?.closest('article')?.classList.add('glow');
      } catch (err) {
        btn.disabled = false; btn.textContent = 'Check my answers';
        toast(esc(err.message), { icon: 'alert', tone: 'error' });
      }
    });
  }

  function viewDone(w, v) {
    if (!isDone(w, v)) { go(`/week/${w}/video/${v}`, true); return null; }
    const x = video(w, v), ref = x.reflection;
    const f = flash && flash.type === 'video' && flash.w === w && flash.v === v ? flash : null;
    const fresh = !!f?.fresh, n = nextInfo(w, v);
    const unlockMsg = n ? `${n.short} is ${fresh ? 'now ' : ''}unlocked.` : 'That was the final video in the program.';
    let primary;
    if (programDone()) primary = { href: '#/complete', label: 'See your summary', ic: 'award' };
    else if (!n) primary = { href: '#/videos-complete', label: 'Continue', ic: 'arrowRight' };
    else primary = { href: n.href, label: `Watch ${n.short}`, ic: 'play' };
    // Wireframe: after Video 2 the secondary action is "Go to Week N"
    const secondary = n && n.w !== w ? { href: `#/week/${n.w}`, label: `Go to Week ${n.w}` } : { href: `#/week/${w}`, label: 'Week overview' };
    const weekBanner = f?.weekJustDone && n ? `<div class="banner" role="status"><span class="icon-wrap">${icon('award')}</span><div><strong>Week ${w} complete</strong><span>3 of 3 done</span></div></div>` : '';
    const milestone = fresh ? ({ 1: 'Your first video, done. A great start.', 6: 'Halfway through the videos.', 12: 'Every video watched.' })[videosDone()] : null;
    const html = `
      <div class="container narrow page">
        ${crumbs([{ label: 'Program', href: '#/' }, { label: `Week ${w}`, href: `#/week/${w}` }, { label: `Video ${v} complete` }])}
        <section class="done-hero ${fresh ? 'fresh' : ''}">
          <div class="seal">${icon('check')}</div>
          <div class="done-text">
            <p class="eyebrow">Week ${w} · ${esc(x.title)}</p>
            <h1 tabindex="-1">Video ${v} complete</h1>
            <p class="unlock-msg" role="status">${icon(n ? 'unlock' : 'award')}${esc(unlockMsg)}</p>
          </div>
        </section>
        ${milestone ? `<p class="milestone">${icon('award', 'icon icon-sm')}${esc(milestone)}</p>` : ''}
        ${weekBanner}
        ${tiles([
          n ? videoTile(n.w, n.v, { primary: true, id: 'next-card', label: 'Next' })
            : tile({ href: programDone() ? '#/complete' : '#/videos-complete', ic: 'award', primary: true, id: 'next-card', k: 'All videos watched', t: programDone() ? 'Your summary' : "See what's left" }),
          ...(v === 2 && !wsDone(w) ? [wsTile(w, { label: 'Open' })] : [])
        ], 'Next', 'arrowRight')}
        <div class="optional-head">
          <h2>Before you move on</h2>
          <span class="badge badge-available">Optional</span>
        </div>
        <article class="reflection has-photo" aria-labelledby="ref-h">
          <div class="reflection-media photo">${weekImg(w)}</div>
          <span class="reflection-tag">${icon('book')}Optional reflection</span>
          <h2 id="ref-h">${esc(ref.title)}</h2>
          <p>${esc(ref.body)}</p>
          <h3 class="aff-title">Affirmations</h3>
          <ul class="affirmations">${ref.affirmations.map(a => `<li>${esc(a)}</li>`).join('')}</ul>
        </article>
        ${quizBlock(w, v)}
        <div class="action-bar two">
          <a class="btn btn-secondary" href="${secondary.href}">${esc(secondary.label)}</a>
          <a class="btn btn-primary" href="${primary.href}">${icon(primary.ic)}${esc(primary.label)}</a>
        </div>
      </div>`;
    flash = null;
    return { name: 'reflection', title: `Video ${v} complete`, html, active: 'week' + w, bar: true, mount: () => mountQuiz(w, v) };
  }

  /* ------------------------------------------------------------------ */
  /* Worksheet                                                          */
  /* ------------------------------------------------------------------ */
  function viewWorksheet(w) {
    const ws = week(w).worksheet, rec = wsrec(w), done = rec.done, answers = rec.answers || {};
    const filled = ws.prompts.filter((_, i) => (answers[i] || '').trim()).length;
    const statusBadge = done ? `<span class="badge badge-complete">${icon('check')}Complete</span>`
      : filled ? `<span class="badge badge-progress">${filled} of ${ws.prompts.length} answered</span>` : `<span class="badge badge-available">Not started</span>`;
    const markBtn = done ? `<button class="btn btn-primary is-done" disabled>${icon('check')}Completed</button>` : `<button class="btn btn-primary" data-mark>${icon('check')}Mark as complete</button>`;
    const html = `
      <div class="container page">
        ${crumbs([{ label: 'Program', href: '#/' }, { label: `Week ${w}`, href: `#/week/${w}` }, { label: 'Worksheet' }])}
        <div class="ws-grid">
          <div>
            <header class="page-head">
              <p class="eyebrow">Week ${w} · Worksheet</p>
              <h1 tabindex="-1">Week ${w} worksheet</h1>
              <p class="sub" style="display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px">${esc(ws.title)} ${statusBadge}</p>
              <div class="ws-meta"><span>${icon('clock')}About ${ws.minutes} min</span><span>${icon('pen')}${ws.prompts.length} prompts</span><span>${icon('unlock')}Doesn't block videos</span></div>
            </header>
            ${draftNote(w)}
            ${Guide.note('tips.worksheet', { ic: 'pen', title: 'How it works', body: 'Write → saves as you type → <b>Mark as complete</b>.' })}
            <section class="card card-pad" aria-labelledby="ins-h"><h2 id="ins-h" style="font-size:1.05rem">Instructions</h2><p class="muted mt-8">${esc(ws.instructions)}</p></section>
            <div class="paper-wrap mt-16">
              <div class="paper" aria-label="Worksheet preview">
                <div class="paper-head"><div><p class="eyebrow">Week ${w}</p><h2>${esc(ws.title)}</h2></div><span class="brand-tiny">ReMind</span></div>
                ${ws.prompts.map((p, i) => `<div class="paper-q"><p><b>${i + 1}.</b>${esc(p)}</p>${(answers[i] || '').trim()
                  ? `<div class="paper-answer">${esc(answers[i])}</div>` : '<div class="paper-lines" aria-hidden="true"><i></i><i></i></div>'}</div>`).join('')}
              </div>
              <div class="paper-fade"><button class="btn btn-secondary" data-open>${icon('expand')}View full worksheet</button></div>
            </div>
          </div>
          <aside class="ws-aside" aria-label="Worksheet actions">
            <section class="card card-pad ws-actions">
              <div class="ws-status"><strong>Status</strong>${statusBadge}</div>
              <button class="btn btn-secondary" data-open>${icon('pen')}${filled ? 'Continue worksheet' : 'View full worksheet'}</button>
              ${markBtn}
              <button class="link-btn ws-print" type="button" data-print>${icon('download')}Print or save as PDF</button>
              <p class="muted small mt-16">${icon('lock', 'icon icon-sm')} Private · saves as you type</p>
            </section>
          </aside>
        </div>
        <div class="action-bar ws-mobile-bar"><button class="btn btn-secondary" data-open>View full worksheet</button>${markBtn}</div>
      </div>
      <dialog class="sheet" id="ws-dialog" aria-labelledby="wsd-h">
        <div class="sheet-head">
          <div class="grow"><p>Week ${w} worksheet</p><h2 id="wsd-h">${esc(ws.title)}</h2></div>
          <button class="icon-btn" data-close aria-label="Close worksheet">${icon('close')}</button>
        </div>
        <div class="sheet-body">
          <p class="ws-intro">${esc(ws.instructions)}</p>
          ${ws.prompts.map((p, i) => `<div class="ws-field"><label for="a${i}"><b>${i + 1}.</b>${esc(p)}</label>
            <textarea class="textarea" id="a${i}" data-i="${i}" maxlength="4000" placeholder="Write as much or as little as you like">${esc(answers[i] || '')}</textarea></div>`).join('')}
        </div>
        <div class="sheet-foot">
          <span class="save-state" id="save-state">${icon('check')}Answers save automatically</span>
          ${done ? `<button class="btn btn-secondary" data-close>Done</button>` : `<button class="btn btn-primary" data-mark>Mark as complete</button>`}
        </div>
      </dialog>`;
    return { name: 'worksheet', title: `Week ${w} worksheet`, html, active: 'week' + w, bar: true, mount: () => mountWorksheet(w) };
  }

  // Drafts: a copy of unsynced answers stays on this device, so nothing is lost if the connection
  // drops and the tab closes before the save reaches the server.
  const DKEY = w => `remind.wsdraft.${state.user?.id}.${w}`;
  const readDraft = w => { try { return JSON.parse(localStorage.getItem(DKEY(w))); } catch { return null; } };
  function draftNote(w) {
    const d = readDraft(w);
    const cur = state.progress.worksheets[String(w)]?.answers || {};
    if (!d || wsDone(w) || Object.keys(d).every(k => (d[k] || '') === (cur[k] || ''))) { if (d) localStorage.removeItem(DKEY(w)); return ''; }
    return `<div class="draft-note" role="status">${icon('info')}<span><b>We found answers that didn't reach your account.</b> They're kept on this device.</span>
      <button class="btn btn-secondary btn-sm" data-restore>Restore them</button></div>`;
  }

  function mountWorksheet(w) {
    const d = document.getElementById('ws-dialog'), $save = document.getElementById('save-state');
    let t = 0, alive = true, dirty = false;
    const rec = () => (state.progress.worksheets[String(w)] = Object.assign({ done: false, answers: {} }, state.progress.worksheets[String(w)]));
    const keepDraft = () => { try { localStorage.setItem(DKEY(w), JSON.stringify(rec().answers)); } catch { /* full */ } };
    const push = async () => {
      if (!dirty) return; dirty = false;
      try { await api.saveWorksheet(w, rec().answers); localStorage.removeItem(DKEY(w)); if (alive) $save.innerHTML = `${icon('check')}Saved to your account`; }
      catch { dirty = true; keepDraft(); if (alive) $save.innerHTML = `${icon('alert')}Saved on this device. We'll sync it when you're online.`; t = setTimeout(push, 3000); }
    };
    const onLeave = e => { if (dirty) { keepDraft(); e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', onLeave);
    document.querySelector('[data-restore]')?.addEventListener('click', async () => {
      const d = readDraft(w) || {};
      Object.assign(rec().answers, d); dirty = true; await push(); render();
      toast('Answers restored', { icon: 'check', tone: 'success' });
    });
    document.querySelector('[data-print]')?.addEventListener('click', () => { api.event('worksheet_print', null, { week: w }); window.print(); });
    document.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => { d.showModal(); d.querySelector('textarea')?.focus({ preventScroll: true }); Guide.markSeen('tips.worksheet'); }));
    d.addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target === d) d.close(); });
    d.addEventListener('close', () => { if (alive) { push(); render(); } });
    d.addEventListener('input', e => {
      const ta = e.target.closest('textarea'); if (!ta) return;
      rec().answers[ta.dataset.i] = ta.value; dirty = true; keepDraft();
      $save.innerHTML = `${icon('pen')}Saving…`;
      clearTimeout(t); t = setTimeout(push, 700);
    });
    document.querySelectorAll('[data-mark]').forEach(b => b.addEventListener('click', async () => {
      if (wsDone(w)) return;
      const before = weekCount(w);
      const st = States.busy(b, 'Completing');
      try { await api.completeWorksheet(w, rec().answers); }
      catch (err) { st.fail(); return toast(esc(err.message), { icon: 'alert', tone: 'error', title: "Couldn't complete" }); }
      rec().done = true; dirty = false; localStorage.removeItem(DKEY(w));
      Guide.markSeen('tips.worksheet');
      alive = false;
      if (d.open) d.close();
      refreshProgress(false);
      if (programDone()) return go('/complete');
      if (before < 3 && weekCount(w) === 3) return go(`/week/${w}/complete`);
      render();
      toast(`${weekCount(w)} of 3 this week`, { icon: 'check', title: `Week ${w} worksheet complete`, tone: 'success' });
    }));
    return () => { window.removeEventListener('beforeunload', onLeave); clearTimeout(t); if (dirty) api.saveWorksheet(w, rec().answers).then(() => localStorage.removeItem(DKEY(w))).catch(() => {}); alive = false; if (d.open) d.close(); };
  }

  /* ------------------------------------------------------------------ */
  /* Celebrations                                                       */
  /* ------------------------------------------------------------------ */
  function viewWeekComplete(w) {
    if (weekCount(w) < 3) { go(`/week/${w}`, true); return null; }
    const wk = week(w), nw = w < 6 ? w + 1 : null;
    let primary;
    if (programDone()) primary = `<a class="btn btn-primary btn-lg" href="#/complete">${icon('award')}See your summary</a>`;
    else if (videosDone() === 12) primary = `<a class="btn btn-primary btn-lg" href="#/videos-complete">${icon('arrowRight')}See what's left</a>`;
    else if (nw) primary = `<a class="btn btn-primary btn-lg" href="#/week/${nw}">${icon('arrowRight')}${weekCount(nw) === 0 && !isStarted(nw, 1) ? 'Start' : 'Go to'} Week ${nw}</a>`;
    else primary = `<a class="btn btn-primary btn-lg" href="#/">Back to program</a>`;
    const html = `
      <div class="container narrow page">
        ${crumbs([{ label: 'Program', href: '#/' }, { label: `Week ${w}`, href: `#/week/${w}` }, { label: 'Complete' }])}
        <section class="celebrate">
          <div class="seal lg"><span class="seal-num">${w}</span></div>
          <p class="eyebrow">Week ${w} · ${esc(wk.theme)}</p>
          <h1 tabindex="-1">Week ${w} complete</h1>
          <p class="sub">3 of 3 activities complete. ${w < 6 ? `${6 - w} ${6 - w === 1 ? 'week' : 'weeks'} to go.` : ''}</p>
          <ul class="checklist">
            ${[1, 2].map(v => `<li><span class="tick">${icon('check')}</span><span>Video ${v}<small>${esc(video(w, v).title)}</small></span></li>`).join('')}
            <li><span class="tick">${icon('check')}</span><span>Worksheet<small>${esc(wk.worksheet.title)}</small></span></li>
          </ul>
          <div class="action-bar two center"><a class="btn btn-secondary btn-lg" href="#/">Program home</a>${primary}</div>
        </section>
        ${nw && !programDone() ? tiles([1, 2].filter(v => !isDone(nw, v)).map(v => videoTile(nw, v)), `Week ${nw}`, 'calendar') : ''}
      </div>`;
    return { name: 'week-complete', title: `Week ${w} complete`, html, active: 'week' + w, bar: true };
  }

  function viewVideosComplete() {
    if (programDone()) { go('/complete', true); return null; }
    if (videosDone() < 12) { go('/', true); return null; }
    const left = pendingWorksheets();
    const html = `
      <div class="container narrow page">
        ${crumbs([{ label: 'Program', href: '#/' }, { label: 'All videos finished' }])}
        <section class="celebrate">
          <div class="seal">${icon('play')}</div>
          <h1 tabindex="-1">You finished all 12 videos</h1>
          <p class="sub">${totalDone()} of ${TOTAL} activities complete</p>
          ${segments()}
          <ul class="remaining-list">
            ${left.map(w => `<li class="card"><p class="eyebrow">Week ${w}</p><h2>Week ${w} worksheet</h2>
              <p>${left.length === 1 ? 'Complete the remaining worksheet to finish the program.' : esc(week(w).worksheet.title)}</p>
              <a class="btn btn-primary" href="#/week/${w}/worksheet">${icon('doc')}Open Week ${w} worksheet</a></li>`).join('')}
          </ul>
          ${left.length > 1 ? `<p class="muted mt-16">Complete the remaining ${left.length} worksheets to finish the program.</p>` : ''}
        </section>
      </div>`;
    return { name: 'videos-complete', title: 'All videos finished', html, active: '' };
  }

  function viewComplete() {
    if (!programDone()) { go('/', true); return null; }
    const st = state.progress.stats || {};
    const html = `
      <div class="container narrow page">
        ${crumbs([{ label: 'Program', href: '#/' }, { label: 'Complete' }])}
        <section class="celebrate">
          <div class="complete-photo photo">${photo(IMG.complete.src, { alt: IMG.complete.alt, focus: IMG.complete.focus, eager: true })}</div>
          <div class="seal lg">${icon('award')}</div>
          <p class="eyebrow">Six-week program</p>
          <h1 tabindex="-1">You completed ReMind</h1>
          <p class="sub">${TOTAL} of ${TOTAL} activities complete</p>
          <div class="summary-card">${ring(TOTAL, TOTAL, 64, 7)}<div><p class="big">6 weeks complete</p><p class="muted">12 videos · 6 worksheets${st.quiz_questions ? ` · ${st.quiz_correct}/${st.quiz_questions} quick-check answers` : ''}</p></div></div>
          <div class="summary-grid"><div><strong>6</strong><span>weeks</span></div><div><strong>12</strong><span>videos</span></div><div><strong>${UI.dur(st.played_seconds || 0)}</strong><span>watched</span></div></div>
          <p class="muted mt-24">Everything stays available to revisit.</p>
          <div class="action-bar center"><a class="btn btn-primary btn-lg" href="#/">Review your program</a></div>
        </section>
      </div>`;
    return { name: 'complete', title: 'Program complete', html, active: '', bar: true };
  }

  function viewNotFound() {
    return { name: 'not-found', title: 'Not found', html: `<div class="container narrow page">${States.panel('notfound')}</div>`, active: '' };
  }

  /* Living style guide for the state system: #/states */
  function viewStates() {
    const tones = [['brand', 'Brand', 'Next step · primary · celebration'], ['success', 'Success', 'Saved · synced · complete'],
      ['warning', 'Warning', 'Offline · unsaved · in progress'], ['error', 'Error', 'Failed · can\'t load'],
      ['info', 'Info', 'Tips · optional · slow'], ['neutral', 'Neutral', 'Locked · disabled']];
    const html = `<div class="container page states-page">
      <header class="page-head"><p class="eyebrow">Design system</p><h1 tabindex="-1">States &amp; colours</h1></header>
      <h2 class="nt-head">${icon('layers')}Tones</h2>
      <div class="swatches">${tones.map(([k, l, d]) => `<div class="swatch tone-${k}"><span class="sw-solid"></span><span class="sw-soft"><b>${l}</b><small>${d}</small></span></div>`).join('')}</div>

      <h2 class="nt-head">${icon('flag')}Status badges</h2>
      <div class="chip-row">
        <span class="badge badge-available">${icon('play')}Up next</span>
        <span class="badge badge-progress">${icon('clock')}In progress</span>
        <span class="badge badge-complete">${icon('check')}Complete</span>
        <span class="badge badge-locked">${icon('lock')}Locked</span>
        <span class="badge badge-optional">${icon('info')}Optional</span>
        <span class="badge badge-error">${icon('alert')}Not saved</span>
      </div>

      <h2 class="nt-head">${icon('message')}Inline messages</h2>
      <div class="stack">
        <p class="msg tone-success">${icon('check')}<span><b>Saved.</b> Your answers are in your account.</span></p>
        <p class="msg tone-warning">${icon('signal')}<span><b>Offline.</b> Kept on this device.</span></p>
        <p class="msg tone-error">${icon('alert')}<span><b>Couldn't save.</b> Check your connection.</span><button class="btn btn-sm btn-secondary">Retry</button></p>
        <p class="msg tone-info">${icon('info')}<span><b>Tip.</b> Worksheets never block videos.</span></p>
      </div>

      <h2 class="nt-head">${icon('play')}Buttons</h2>
      <div class="chip-row">
        <button class="btn btn-primary" data-demo="ok">Save · works</button>
        <button class="btn btn-secondary" data-demo="fail">Save · fails</button>
        <button class="btn btn-primary" disabled>Disabled</button>
      </div>

      <h2 class="nt-head">${icon('message')}Toasts</h2>
      <div class="chip-row">${['success', 'warning', 'error', 'info'].map(t => `<button class="btn btn-sm btn-secondary" data-toast="${t}">${t}</button>`).join('')}</div>

      <h2 class="nt-head">${icon('signal')}Connection bar</h2>
      <div class="chip-row">${['offline', 'slow', 'server_error', 'online'].map(t => `<button class="btn btn-sm btn-secondary" data-net="${t}">${t.replace('_', ' ')}</button>`).join('')}</div>

      <h2 class="nt-head">${icon('clock')}Loading skeleton</h2>
      <div class="state-demo">${States.skeleton('list')}</div>

      <h2 class="nt-head">${icon('alert')}Page states</h2>
      <div class="state-grid">${Object.keys(States.STATES).map(k => `<div class="state-demo">${States.panel(k).replace('<h1', '<h3').replace('</h1>', '</h3>')}</div>`).join('')}</div>
    </div>`;
    return {
      name: 'states', title: 'States', html, active: '',
      mount() {
        const main = document.getElementById('main');
        main.querySelectorAll('[data-demo]').forEach(b => b.addEventListener('click', () => {
          const st = States.busy(b, 'Saving');
          setTimeout(() => b.dataset.demo === 'ok' ? st.done('Saved') : st.fail('Try again'), 1200);
        }));
        main.querySelectorAll('[data-toast]').forEach(b => b.addEventListener('click', () => {
          const t = b.dataset.toast;
          toast({ success: 'Answers saved', warning: 'Kept on this device', error: "Couldn't save. Try again.", info: 'Tip: you can skip ahead' }[t],
            { tone: t, icon: { success: 'check', warning: 'signal', error: 'alert', info: 'info' }[t] });
        }));
        main.querySelectorAll('[data-net]').forEach(b => b.addEventListener('click', () => {
          States._set(b.dataset.net);
        }));
      }
    };
  }

  /* ------------------------------------------------------------------ */
  /* Router                                                             */
  /* ------------------------------------------------------------------ */
  function resolve(parts) {
    const n = x => parseInt(x, 10);
    const okW = w => Number.isInteger(w) && w >= 1 && w <= WEEKS.length;
    const okV = v => v === 1 || v === 2;
    if (!parts.length) return viewHome();
    if (parts[0] === 'admin' && parts.length === 1) {
      if (state.user.role !== 'admin') return viewNotFound();
      return window.ReMindAdmin.view();
    }
    if (parts[0] === 'complete' && parts.length === 1) return viewComplete();
    if (parts[0] === 'states' && parts.length === 1) return viewStates();
    if (parts[0] === 'videos-complete' && parts.length === 1) return viewVideosComplete();
    if (parts[0] === 'week' && okW(n(parts[1]))) {
      const w = n(parts[1]);
      if (parts.length === 2) return viewWeek(w);
      if (parts[2] === 'worksheet' && parts.length === 3) return viewWorksheet(w);
      if (parts[2] === 'complete' && parts.length === 3) return viewWeekComplete(w);
      if (parts[2] === 'video' && okV(n(parts[3]))) {
        const v = n(parts[3]);
        if (parts.length === 4) return viewVideo(w, v);
        if ((parts[4] === 'done' || parts[4] === 'reflection') && parts.length === 5) return viewDone(w, v);
      }
    }
    return viewNotFound();
  }

  function render() {
    if (cleanup) { const c = cleanup; cleanup = null; c(); }
    document.querySelectorAll('.coach').forEach(c => c.remove());
    const parts = (location.hash.replace(/^#\/?/, '') || '').split('/').filter(Boolean);
    const authRoute = parts[0] === 'login' || parts[0] === 'signup';
    if (!state.user && !authRoute) return go('/login', true);
    if (state.user && authRoute) return go('/', true);

    const view = authRoute ? (parts[0] === 'signup' ? viewSignup() : viewLogin()) : resolve(parts);
    if (!view) return;

    const withTabs = !view.bare && !view.bar && state.user?.role !== 'admin';
    $app.innerHTML = view.bare ? view.html : shell(view.html, view.active, withTabs);
    document.body.classList.toggle('has-tabbar', withTabs);
    document.title = `${view.title} · ReMind`;
    document.body.dataset.view = view.name;
    document.body.classList.toggle('has-bar', !!view.bar);

    const teardowns = [];
    if (!view.bare) teardowns.push(mountShell());
    if (view.mount) teardowns.push(view.mount());
    cleanup = () => teardowns.forEach(fn => typeof fn === 'function' && fn());

    if (!firstRender) {
      window.scrollTo(0, 0);
      const h1 = $app.querySelector('h1');
      if (h1 && !view.bare && view.name !== 'video') h1.focus({ preventScroll: true });
    }
    firstRender = false;
    UI.progress.done();
    Guide.onPage(view.name);
  }

  window.addEventListener('hashchange', () => { UI.progress.start(); requestAnimationFrame(render); });

  /* ------------------------------------------------------------------ */
  /* Boot                                                               */
  /* ------------------------------------------------------------------ */
  (async () => {
    const firstVisit = !sessionStorage.getItem('remind.loaded');
    const loading = firstVisit ? Brand.loader() : null;
    if (firstVisit) sessionStorage.setItem('remind.loaded', '1');
    if (!firstVisit) $app.innerHTML = States.skeleton(/\/video\//.test(location.hash) ? 'video' : /^#\/week\//.test(location.hash) ? 'list' : 'home');
    let bootErr = null;
    try {
      const me = await withTimeout(api.me(), 15000);
      state.user = me.user; state.open = !!me.open;
      if (state.user) await withTimeout(loadAll(), 20000);
    } catch (e) {
      bootErr = e;
    }
    document.documentElement.classList.remove('pre-loader');
    if (bootErr && bootErr.status !== 401) {
      // couldn't load: show why and a retry, never a misleading login page
      $app.innerHTML = `<main id="main" class="container page">${States.panel(States.kindFor(bootErr), { code: bootErr.status || bootErr.code })}</main>`;
      $app.querySelector('[data-state-retry]')?.addEventListener('click', () => location.reload());
      if (loading) await loading;
      return;
    }
    render();
    booting = false;
    if (loading) await loading;
    introHeader();
    if (state.user && !Guide.seen('tour.welcome')) startGuides();
    else if (state.user && state.user.role !== 'admin' && document.body.dataset.view === 'home' && !Guide.seen('coach.home')) Guide.coach(Guide.HOME_STEPS, 'coach.home');
  })();

  window.ReMindApp = { state, render, refreshProgress };
})();
