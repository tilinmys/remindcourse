/* Guidance: explain before introducing, and notice when someone looks stuck.
   - Welcome tour (first sign-in), spotlight coach marks on the program page.
   - One-time "how this works" notes per feature (player, quick check, worksheet, reflection), remembered
     on the server so they follow the learner across devices.
   - Help centre: FAQ, replay the tour, "what should I do next?".
   - Confusion signals: rage clicks, idling on a page, repeated taps on locked items.
     Each one gets a gentle, specific nudge, at most once per page visit. */
(() => {
  'use strict';
  const { icon, esc, sheet, toast } = window.ReMindUI;
  const api = window.ReMindAPI;

  let ctx = { flags: {}, name: '', nextStep: () => null };
  const seen = k => !!ctx.flags[k];
  function markSeen(k) {
    if (ctx.flags[k]) return;
    ctx.flags[k] = true;
    api.flags({ [k]: true }).catch(() => {});
  }

  /* ---------------- Welcome tour ---------------- */
  const STEPS = [
    { ic: 'heart', k: 'Welcome', t: n => `Hi ${n}, welcome to ReMind`, b: '6 weeks · 2 short videos + 1 worksheet a week · ~15 min.' },
    { ic: 'play', k: 'Step 1 of 3', t: () => 'Watch the videos in order', b: 'Finish one to unlock the next. Skip or rewind any time. Your place is saved.' },
    { ic: 'check', k: 'Step 2 of 3', t: () => 'Check in, then reflect', b: '2 quick questions after each video. Not graded.' },
    { ic: 'doc', k: 'Step 3 of 3', t: () => 'Worksheets, whenever suits you', b: 'One a week. Never blocks your videos.' }
  ];

  function tour({ force } = {}) {
    if (!force && seen('tour.welcome')) return Promise.resolve();
    let i = 0;
    return sheet({
      title: STEPS[0].t(ctx.name), eyebrow: STEPS[0].k, icon: STEPS[0].ic, size: 'small', cls: 'tour', dismissable: true,
      html: '<p class="tour-text"></p><div class="tour-dots" aria-hidden="true"></div>',
      actions: [{ label: 'Skip tour', value: 'skip', kind: 'ghost' }, { label: 'Next', value: 'next', kind: 'primary' }],
      onMount(d, finish) {
        const h = d.querySelector('#dlg-title'), k = d.querySelector('.sheet-body > .eyebrow');
        const art = d.querySelector('.sheet-icon'), text = d.querySelector('.tour-text'), dots = d.querySelector('.tour-dots');
        const [skipB, nextB] = d.querySelectorAll('.sheet-foot .btn');
        const paint = () => {
          const s = STEPS[i];
          h.textContent = s.t(ctx.name);
          k.textContent = s.k;
          art.innerHTML = icon(s.ic);
          text.textContent = s.b;
          dots.innerHTML = STEPS.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('');
          d.querySelector('.sheet-body').classList.remove('step-in'); void d.offsetWidth;
          d.querySelector('.sheet-body').classList.add('step-in');
          nextB.textContent = i === STEPS.length - 1 ? "Let's begin" : 'Next';
          skipB.textContent = i === 0 ? 'Skip tour' : 'Back';
        };
        paint();
        d.querySelector('.sheet-foot').addEventListener('click', e => {
          const b = e.target.closest('.btn'); if (!b) return;
          e.stopImmediatePropagation();
          if (b === nextB) { if (i < STEPS.length - 1) { i++; paint(); } else finish('done'); }
          else if (i === 0) finish('skip'); else { i--; paint(); }
        }, true);
      }
    }).then(r => {
      markSeen('tour.welcome');
      api.event(r === 'done' ? 'tour_done' : 'tour_skipped');
      return r;
    });
  }

  /* ---------------- Spotlight coach marks ---------------- */
  function coach(steps, flag, { force } = {}) {
    if (!force && seen(flag)) return;
    steps = steps.filter(s => { const el = document.querySelector(s.sel); return el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'; });
    if (!steps.length) return;
    let i = 0;
    const layer = document.createElement('div');
    layer.className = 'coach';
    layer.innerHTML = `<div class="coach-hole"></div>
      <div class="coach-tip" role="dialog" aria-modal="true" aria-labelledby="coach-t">
        <p class="coach-k"></p><h3 id="coach-t"></h3><p class="coach-b"></p>
        <div class="coach-foot"><button class="link-btn" data-skip>Skip</button><span class="grow"></span><button class="btn btn-primary btn-sm" data-next>Next</button></div>
      </div>`;
    document.body.appendChild(layer);
    const hole = layer.querySelector('.coach-hole'), tip = layer.querySelector('.coach-tip');
    const place = () => {
      const s = steps[i], el = document.querySelector(s.sel);
      if (!el) return end();
      const r = el.getBoundingClientRect(), pad = 8;
      Object.assign(hole.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
      const tw = Math.min(340, innerWidth - 24);
      tip.style.width = tw + 'px';
      const th = tip.offsetHeight || 180;
      const below = r.bottom + 14 + th < innerHeight, above = r.top - 14 - th > 0;
      // target taller than the screen: dock the tip to the bottom edge instead of covering the target
      tip.style.top = (below ? r.bottom + 14 : above ? r.top - 14 - th : innerHeight - th - 16) + 'px';
      tip.style.left = Math.max(12, Math.min(innerWidth - tw - 12, r.left + r.width / 2 - tw / 2)) + 'px';
      tip.dataset.side = below ? 'below' : above ? 'above' : 'docked';
    };
    const paint = () => {
      const s = steps[i], el = document.querySelector(s.sel);
      el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      tip.querySelector('.coach-k').textContent = `${i + 1} of ${steps.length}`;
      tip.querySelector('h3').textContent = s.t;
      tip.querySelector('.coach-b').textContent = s.b;
      tip.querySelector('[data-next]').textContent = i === steps.length - 1 ? 'Got it' : 'Next';
      setTimeout(place, 320); place();
      tip.querySelector('[data-next]').focus({ preventScroll: true });
    };
    const end = () => {
      markSeen(flag);
      layer.classList.add('out');
      setTimeout(() => layer.remove(), 220);
      removeEventListener('resize', place); removeEventListener('scroll', place, true);
      document.removeEventListener('keydown', onKey);
    };
    const onKey = e => { if (e.key === 'Escape') end(); };
    layer.addEventListener('click', e => {
      if (e.target.closest('[data-skip]')) end();
      else if (e.target.closest('[data-next]')) { if (++i >= steps.length) end(); else paint(); }
    });
    addEventListener('resize', place); addEventListener('scroll', place, true);
    document.addEventListener('keydown', onKey);
    requestAnimationFrame(() => { layer.classList.add('in'); paint(); });
  }

  const HOME_STEPS = [
    { sel: '#hero-cta', t: 'Your next step', b: 'Always opens what to do next.' },
    { sel: '.week-list', t: 'Your six weeks', b: 'Dots show what you’ve finished.' },
    { sel: '.progress-pill', t: 'Your progress', b: '18 activities in total.' },
    { sel: '#tab-next', t: 'Continue, from anywhere', b: 'Opens your next step from any page.' },
    { sel: '#help-btn', t: 'Help is always one tap away', b: 'Answers and a replay of this tour.' },
    { sel: '#tab-help', t: 'Help is always one tap away', b: 'Answers and a replay of this tour.' }
  ];

  /* ---------------- Inline one-time notes ---------------- */
  function note(flag, { title, body, ic = 'info' }) {
    if (seen(flag)) return '';
    return `<div class="guide-note" data-flag="${flag}" role="note">
      <span class="guide-ic">${icon(ic)}</span>
      <div><strong>${esc(title)}</strong><p>${body}</p></div>
      <button class="icon-btn" data-dismiss aria-label="Got it, hide this tip">${icon('close')}</button>
    </div>`;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('.guide-note [data-dismiss]');
    if (!b) return;
    const n = b.closest('.guide-note');
    markSeen(n.dataset.flag);
    n.classList.add('out');
    setTimeout(() => n.remove(), 200);
  });

  /* ---------------- Help centre ---------------- */
  const FAQ = [
    ['Why is a video locked?', 'Finish the video before it. The next one opens straight away.'],
    ['Can I skip ahead?', 'Yes. Drag the bar or use the ±10s buttons.'],
    ['Can I make the text bigger?', 'Account (your initial) → Settings → Text size.'],
    ['Can I get a reminder?', 'Settings → Weekly reminder → Add to my calendar.'],
    ['I forgot my password', 'Ask your program coordinator for a temporary one, then change it in Settings.'],
    ['What if my internet drops?', 'Keep going. Everything syncs when you’re back online.'],
    ['Do I lose my place if I leave?', 'No. Your place saves automatically.'],
    ['Why did my video pause?', 'It pauses when you switch away. Press play to carry on.'],
    ['Are the quick checks graded?', 'No. Answers show straight away; retry any time.'],
    ['Do worksheets have to be in order?', 'No. Do them any time; answers save as you type.'],
    ['Can I download the videos?', 'No. Lessons are for personal use only.']
  ];

  function help() {
    const next = ctx.nextStep();
    return sheet({
      title: 'How can we help?', eyebrow: 'Help centre', size: 'medium', cls: 'help',
      html: `
        ${next ? `<a class="help-next" href="${next.href}" data-close><span class="guide-ic">${icon('compass')}</span><span><small>Not sure what to do?</small><strong>${esc(next.label)}</strong></span>${icon('arrowRight')}</a>` : ''}
        <div class="help-actions">
          <button class="help-tile" data-act="tour">${icon('play')}<span><strong>Replay the welcome tour</strong><small>One minute refresher</small></span></button>
          <button class="help-tile" data-act="coach">${icon('compass')}<span><strong>Show me around</strong><small>Highlights on the program page</small></span></button>
        </div>
        <h3 class="help-h">Common questions</h3>
        <div class="faq">${FAQ.map(([q, a]) => `<details><summary>${esc(q)}${icon('right', 'icon icon-sm')}</summary><p>${esc(a)}</p></details>`).join('')}</div>`,
      actions: [{ label: 'Close', value: null, kind: 'secondary' }],
      onMount(d, finish) {
        api.event('help_opened');
        d.addEventListener('click', e => {
          if (e.target.closest('[data-close]')) finish(null);
          const a = e.target.closest('[data-act]');
          if (!a) return;
          finish(null);
          setTimeout(() => {
            if (a.dataset.act === 'tour') tour({ force: true });
            else { if (location.hash.replace(/^#\/?/, '')) location.hash = '/'; setTimeout(() => coach(HOME_STEPS, 'coach.home', { force: true }), 450); }
          }, 260);
        });
      }
    });
  }

  /* ---------------- Confusion detection ---------------- */
  let clicks = [], idleT = 0, nudged = new Set(), lockedTaps = 0;
  function onPage(view) {
    clearTimeout(idleT);
    lockedTaps = 0;
    if (!['home', 'week'].includes(view)) return;
    // Lingering without acting usually means "what now?"; offer the next step once.
    idleT = setTimeout(() => {
      if (nudged.has('idle:' + view) || document.querySelector('dialog[open], .coach')) return;
      const n = ctx.nextStep(); if (!n) return;
      nudged.add('idle:' + view);
      api.event('confused', null, { signal: 'idle', view });
      toast(`Your next step: <b>${esc(n.label)}</b>`, { icon: 'compass', title: 'Not sure where to go?', ms: 9000, action: { label: 'Take me there', href: n.href } });
    }, 40000);
  }
  ['pointerdown', 'keydown', 'scroll'].forEach(ev => addEventListener(ev, () => {
    if (!idleT) return;
    const view = document.body.dataset.view;
    clearTimeout(idleT);
    if (!nudged.has('idle:' + view)) onPage(view);
  }, { passive: true }));

  // Rage clicks: 4+ clicks within 900 ms in a small area on something that isn't a control.
  addEventListener('click', e => {
    if (e.target.closest('a, button, input, textarea, select, label, summary, video, .player')) { clicks = []; return; }
    const now = performance.now();
    clicks = clicks.filter(c => now - c.t < 900 && Math.hypot(c.x - e.clientX, c.y - e.clientY) < 40);
    clicks.push({ t: now, x: e.clientX, y: e.clientY });
    if (clicks.length >= 4 && !nudged.has('rage:' + document.body.dataset.view)) {
      nudged.add('rage:' + document.body.dataset.view);
      clicks = [];
      api.event('confused', null, { signal: 'rage_click', view: document.body.dataset.view });
      toast('Looks like something isn\'t responding the way you expected.', { icon: 'help', title: 'Can we help?', ms: 8000, action: { label: 'Open help', onClick: help } });
    }
  }, true);

  function lockedTap(reason) {
    lockedTaps++;
    api.event('confused', null, { signal: 'locked_tap' });
    return sheet({
      title: 'This one opens soon', icon: 'lock', size: 'small',
      body: `${reason} Videos open in order so each idea builds on the last.`,
      actions: [{ label: 'OK', value: null }, ...(ctx.nextStep() ? [{ label: 'Go to my next step', value: 'go', kind: 'primary', icon: 'play' }] : [])]
    }).then(v => { if (v === 'go') location.hash = ctx.nextStep().href.replace(/^#/, ''); });
  }
  window.ReMindGuide = {
    init(c) { ctx = { ...ctx, ...c, flags: { ...(c.flags || {}) } }; },
    setFlags(f) { ctx.flags = { ...f }; },
    seen, markSeen, tour, coach, HOME_STEPS, note, help, onPage, lockedTap
  };
})();
