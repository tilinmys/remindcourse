/* ReMind by Her — logo builders and the animated loading screen.
   Paths come from js/logo.js (traced from the supplied logo artwork). */
(() => {
  'use strict';
  const L = window.REMIND_LOGO;
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** The woman illustration. `draw` adds outline strokes used by the drawing animation. */
  function mark({ cls = '', draw = false } = {}) {
    const m = L.mark;
    const outline = draw
      ? `<g class="lg-outline">${m.body.map((d, i) => `<path pathLength="1" style="--i:${i}" d="${d}"/>`).join('')}</g>`
      : '';
    return `<svg class="lg-mark ${cls}" viewBox="0 0 ${m.w} ${m.h}" aria-hidden="true" focusable="false">
      ${outline}
      <path class="lg-fill lg-ink" fill-rule="evenodd" d="${m.body.join('')}"/>
      <path class="lg-piece lg-piece-pink lg-accent" fill-rule="evenodd" d="${m.piece_pink.join('')}"/>
      <path class="lg-piece lg-piece-dark lg-ink" fill-rule="evenodd" d="${m.piece_dark.join('')}"/>
    </svg>`;
  }

  /** "ReMind" wordmark; the dot over the i is a separate circle so it can animate. */
  function wordmark({ cls = '' } = {}) {
    const w = L.wordmark, d = w.dot;
    return `<svg class="lg-word ${cls}" viewBox="0 0 ${w.w} ${w.h}" aria-hidden="true" focusable="false">
      <path class="lg-ink" fill-rule="evenodd" d="${w.body.join('')}"/>
      <circle class="lg-dot lg-accent" cx="${d.cx.toFixed(1)}" cy="${d.cy.toFixed(1)}" r="${d.r.toFixed(1)}"/>
    </svg>`;
  }

  function byHer({ cls = '' } = {}) {
    const b = L.byher;
    return `<svg class="lg-byher ${cls}" viewBox="0 0 ${b.w} ${b.h}" aria-hidden="true" focusable="false">
      <path class="lg-ink" fill-rule="evenodd" d="${b.body.join('')}"/>
    </svg>`;
  }

  /** Full stacked lockup: illustration, wordmark, "by Her", optional tagline. */
  function lockup({ cls = '', draw = false, tagline = true } = {}) {
    return `<div class="lockup ${cls}" role="img" aria-label="ReMind by Her${tagline ? '. A six-week brain workout for women.' : ''}">
      ${mark({ draw })}
      ${wordmark()}
      ${byHer()}
      ${tagline ? '<p class="lg-tagline" aria-hidden="true">A six-week brain workout for women.</p>' : ''}
    </div>`;
  }

  /** Compact horizontal logo for the header. */
  function inline({ cls = '' } = {}) {
    return `<span class="logo-inline ${cls}">${mark()}${wordmark()}</span>`;
  }

  /**
   * Show the animated loader. Resolves when it has fully left the screen.
   * Tap, click or any key skips to the end.
   */
  function loader({ message = '' } = {}) {
    return new Promise(resolve => {
      const el = document.createElement('div');
      el.className = 'loader';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.innerHTML = `
        <span class="loader-wave loader-wave-a" aria-hidden="true"></span>
        <span class="loader-wave loader-wave-b" aria-hidden="true"></span>
        <div class="loader-inner">
          ${lockup({ draw: true, cls: 'lockup-anim' })}
          <div class="loader-bar" aria-hidden="true"><span></span></div>
          <p class="sr-only">${message || 'Loading ReMind'}</p>
        </div>`;
      document.body.appendChild(el);
      document.documentElement.classList.add('is-loading');
      document.documentElement.classList.remove('pre-loader');

      const total = reduce() ? 500 : 2900;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.removeEventListener('keydown', skip);
        el.classList.add('is-leaving');
        document.documentElement.classList.remove('is-loading');
        setTimeout(() => { el.remove(); resolve(); }, reduce() ? 50 : 650);
      };
      const timer = setTimeout(finish, total);
      const skip = () => { clearTimeout(timer); finish(); };
      el.addEventListener('click', skip);
      window.addEventListener('keydown', skip);
      requestAnimationFrame(() => el.classList.add('is-playing'));
    });
  }

  window.ReMindBrand = { mark, wordmark, byHer, lockup, inline, loader };
})();
