/* ReMind video player.
   - Real <video>, custom controls: play/pause, back 10s, volume + mute, speed (0.75–1.5×), fullscreen.
   - Skip or rewind freely. Forward jumps are reported as 'skip' so admins can see real coverage.
   - Heartbeats every 10 s describe the span just watched; the server validates them, merges them
     into watched intervals and decides completion. Beats survive network drops (see api.js).
   - Protection layers: signed, expiring, session-bound media URL; moving watermark with the viewer's
     identity; no download / PiP / remote playback / context menu; pause and veil when the page is
     hidden or loses focus; PrintScreen and screenshot shortcuts black out the frame.
   - Engagement: "Getting video ready" interstitial, first-time tips, gentle "Still with us?" check,
     "Up next" card in the final seconds and an end screen with a countdown. */
(() => {
  'use strict';
  const { icon, esc, fmt, toast } = window.ReMindUI;
  const api = window.ReMindAPI;
  const RATES = [0.75, 1, 1.25, 1.5, 2, 4, 8, 16];
  const VOL_KEY = 'remind.volume';
  const TIPS = [
    'Tip: press K or the space bar to pause and play.',
    'Tip: rewind 10 seconds any time with J or the left arrow.',
    'Tip: press F for full screen.',
    'Your place is saved automatically, even if you close the tab.',
    'Find a comfy spot. Each video is just a couple of minutes.'
  ];

  function html(o) {
    const { w, v, vid, poster } = o;
    return `
      <div class="player" id="player" data-state="loading" tabindex="-1">
        <div class="player-screen" id="screen" role="group" aria-label="Video player: ${esc(vid.title)}">
          <video id="vid" playsinline webkit-playsinline preload="auto" poster="${poster}"
            disablepictureinpicture disableremoteplayback x-webkit-airplay="deny"
            controlslist="nodownload noplaybackrate noremoteplayback nofullscreen"></video>
          <div class="wm" id="wm" aria-hidden="true"></div>
          <div class="p-veil" aria-hidden="true"></div>
          <button class="big-play" id="big-play" aria-label="Play video">${icon('play')}</button>
          <div class="p-msg" id="p-msg" role="status" aria-live="polite"></div>

          <div class="p-loading" id="p-loading" aria-live="polite">
            <img src="${poster}" alt="" class="p-loading-bg">
            <div class="p-loading-card">
              <div class="p-ring" aria-hidden="true"><i></i></div>
              <p class="p-loading-k">Week ${w} · Video ${v}</p>
              <p class="p-loading-t">Getting your video ready</p>
              <p class="p-loading-title">${esc(vid.title)}</p>
              <p class="p-loading-tip" id="p-tip">${esc(TIPS[(w + v) % TIPS.length])}</p>
            </div>
          </div>

          <div class="p-card p-tips" id="p-tips" hidden>
            <p class="eyebrow">Before you start</p>
            <h3>How videos work</h3>
            <ul>
              <li>${icon('play')}<span><b>Finish</b> to unlock the next</span></li>
              <li>${icon('forward')}<span><b>Skip or rewind</b> any time</span></li>
              <li>${icon('eyeOff')}<span><b>Pauses</b> if you switch tabs</span></li>
              <li>${icon('clock')}<span><b>Your place</b> is saved</span></li>
            </ul>
            <button class="btn btn-light btn-block" id="tips-go">${icon('play')}Start video</button>
          </div>

          <div class="p-card p-away" id="p-away" hidden>
            <span class="p-card-icon">${icon('pause')}</span>
            <h3>Paused while you were away</h3>
            <p>We pause when ReMind isn't on screen so you don't miss anything.</p>
            <button class="btn btn-light" id="away-go">${icon('play')}Keep watching</button>
          </div>

          <div class="p-card p-attn" id="p-attn" hidden>
            <span class="p-card-icon">${icon('heart')}</span>
            <h3>Still with us?</h3>
            <p>A quick check that you're watching. Tap below to carry on.</p>
            <button class="btn btn-light" id="attn-go">${icon('check')}I'm here</button>
            <div class="p-attn-bar" aria-hidden="true"><i></i></div>
          </div>

          <div class="p-card p-gap" id="p-gap" hidden></div>

          <aside class="up-next" id="up-next" hidden aria-live="polite"></aside>
          <div class="p-end" id="p-end" hidden></div>
          <div class="p-shield" id="p-shield" hidden>${icon('shield', 'icon icon-lg')}<strong>Screen capture is turned off for ReMind videos</strong><span>Recording and screenshots of lessons aren't allowed.</span></div>
        </div>

        <div class="player-controls" id="controls">
          <div class="scrub-row">
            <input class="scrub" id="scrub" type="range" min="0" max="${Math.round(vid.duration)}" step="1" value="0"
              aria-label="Seek" aria-valuetext="0:00 of ${fmt(vid.duration)}">
          </div>
          <div class="player-buttons">
            <button class="ctrl" id="pp" aria-label="Play" title="Play (K)">${icon('play')}</button>
            <button class="ctrl" id="back" aria-label="Back 10 seconds" title="Back 10 seconds (J)">${icon('back10')}</button>
            <button class="ctrl" id="fwd" aria-label="Forward 10 seconds" title="Forward 10 seconds (L)">${icon('forward')}</button>
            <div class="vol" id="vol">
              <button class="ctrl" id="mute" aria-label="Mute" title="Mute (M)">${icon('volume')}</button>
              <input class="vol-range" id="vol-range" type="range" min="0" max="1" step="0.05" value="1" aria-label="Volume">
            </div>
            <span class="time" aria-hidden="true"><span id="t-cur">0:00</span><span class="sep"> / </span><span id="t-dur">${fmt(vid.duration)}</span></span>
            <span class="spacer"></span>
            <div class="speed-wrap">
              <button class="ctrl speed" id="speed" aria-haspopup="menu" aria-expanded="false" aria-label="Playback speed 1×" title="Playback speed">1×</button>
              <div class="speed-menu" id="speed-menu" role="menu" hidden></div>
            </div>
            <button class="ctrl cc" id="cc" aria-pressed="false" aria-label="Captions" title="Captions (C)" hidden>CC</button>
            <button class="ctrl" id="fs" aria-label="Full screen" title="Full screen (F)">${icon('fullscreen')}</button>
          </div>
        </div>
      </div>`;
  }

  /**
   * mount(o): o = { w, v, vid, next, user, showTips, onTipsSeen, onCompleted(res), completionHref, nextHref, nextImg }
   * Returns a teardown function.
   */
  function mount(o) {
    const { vid } = o;
    const $ = id => document.getElementById(id);
    const P = $('player'), S = $('screen'), V = $('vid');
    const $scrub = $('scrub'), $cur = $('t-cur'), $pp = $('pp'), $big = $('big-play');
    const $msg = $('p-msg'), $wm = $('wm'), $speed = $('speed'), $menu = $('speed-menu');
    const $mute = $('mute'), $volR = $('vol-range'), $fs = $('fs'), $up = $('up-next'), $end = $('p-end');

    let dur = vid.duration, ps = null, maxRate = 1.5, hbSec = 10;
    let maxReached = 0, completed = false, spanFrom = null, lastT = 0;
    let lastInteract = Date.now(), attnShown = false, attnTimer = 0, upShown = false;
    let alive = true, hbTimer = 0, wmTimer = 0, msgTimer = 0, blurTimer = 0, endTimer = 0;
    let resumedFrom = 0, startedPlaying = false, ending = false;
    const wasCompleted = () => completed;

    /* ---------- helpers ---------- */
    const say = (text, ic = 'info', ms = 2600) => {
      $msg.innerHTML = `${icon(ic, 'icon icon-sm')}<span>${text}</span>`;
      $msg.classList.add('on');
      clearTimeout(msgTimer);
      msgTimer = setTimeout(() => $msg.classList.remove('on'), ms);
    };
    const setState = s => { P.dataset.state = s; };
    const paint = () => {
      const t = V.currentTime || lastT;
      $scrub.value = t;
      $scrub.max = Math.round(dur);
      $scrub.style.setProperty('--played', `${(t / dur) * 100}%`);
      $scrub.style.setProperty('--watched', `${(Math.max(maxReached, t) / dur) * 100}%`);
      $scrub.setAttribute('aria-valuetext', `${fmt(t)} of ${fmt(dur)}`);
      $cur.textContent = fmt(t);
    };
    const playIcon = () => {
      const on = !V.paused && !V.ended;
      $pp.innerHTML = icon(on ? 'pause' : 'play');
      $pp.setAttribute('aria-label', on ? 'Pause' : 'Play');
      $pp.title = on ? 'Pause (K)' : 'Play (K)';
      if (P.dataset.state !== 'loading' && P.dataset.state !== 'ended') setState(on ? 'playing' : 'paused');
    };

    /* ---------- heartbeat spans ---------- */
    function beat(kind = 'beat', extra = {}) {
      if (!ps) return;
      const to = lastT;
      const from = spanFrom == null ? to : spanFrom;
      api.beats.push(ps, {
        kind, from: +from.toFixed(2), to: +to.toFixed(2), pos: +to.toFixed(2),
        playing: !V.paused && !V.ended, visible: !document.hidden, focused: document.hasFocus(),
        idle_ms: Date.now() - lastInteract, rate: V.playbackRate, muted: V.muted || V.volume === 0, ...extra
      });
      spanFrom = (!V.paused && !V.ended) ? to : null;
    }
    // A record that is not a watched span (e.g. a blocked skip). Leaves the current span untouched.
    function mark(kind, extra) {
      if (!ps) return;
      api.beats.push(ps, { kind, from: +lastT.toFixed(2), to: +lastT.toFixed(2), pos: +lastT.toFixed(2), playing: !V.paused,
        visible: !document.hidden, focused: document.hasFocus(), idle_ms: Date.now() - lastInteract, rate: V.playbackRate, ...extra });
    }
    async function sync(opts = {}) {
      let last = null;
      for (let i = 0; i < 8 && api.beats.size(); i++) {
        const r = await api.beats.flush(opts);
        if (!r) { await new Promise(res => setTimeout(res, 250)); continue; }
        if (r.res && r.ps === ps) { last = r.res; handle(r.res); }
        if (r.error) {
          if (r.error.status === 410 && alive) { await reopen(); continue; }
          break;
        }
      }
      return last;
    }
    function handle(res) {
      if (res.max_position > maxReached) maxReached = res.max_position;
      if (res.completed && !completed) {
        completed = true;
        o.onCompleted?.(res);
      }
    }
    async function reopen() {
      try {
        const p = await api.play(vid.id);
        ps = p.play_session;
        maxReached = Math.max(maxReached, p.max_position);
        completed = completed || p.completed;
      } catch { /* stay quiet; next beat retries */ }
    }

    /* ---------- load ---------- */
    const t0 = performance.now();
    let tipI = (o.w + o.v) % TIPS.length;
    const tipTimer = setInterval(() => {
      tipI = (tipI + 1) % TIPS.length;
      const el = $('p-tip'); if (el) { el.classList.remove('in'); void el.offsetWidth; el.textContent = TIPS[tipI]; el.classList.add('in'); }
    }, 2600);

    (async () => {
      let p;
      try { p = await api.play(vid.id); } catch (e) { return loadError(e); }
      if (!alive) return;
      ps = p.play_session; dur = p.duration; maxRate = p.max_rate; hbSec = p.heartbeat_s;
      maxReached = p.max_position; completed = p.completed;
      resumedFrom = p.resume_at > 2 && p.resume_at < dur - 3 ? p.resume_at : 0;
      $wm.textContent = p.watermark;
      buildSpeedMenu();
      V.src = p.src;
      if (p.captions) {
        // captions file found for this video: add the track and the CC button (remembered per device)
        const tr = document.createElement('track');
        Object.assign(tr, { kind: 'captions', srclang: 'en', label: 'English', src: p.captions });
        V.appendChild(tr);
        const $cc = $('cc'), on = localStorage.getItem('remind.cc') === '1';
        const setCc = v => { V.textTracks[0] && (V.textTracks[0].mode = v ? 'showing' : 'hidden'); $cc.setAttribute('aria-pressed', String(v)); localStorage.setItem('remind.cc', v ? '1' : '0'); };
        $cc.hidden = false;
        $cc.addEventListener('click', () => setCc($cc.getAttribute('aria-pressed') !== 'true'));
        tr.addEventListener('load', () => setCc(on));
        setTimeout(() => setCc(on), 0);
      }
      V.load();
      await new Promise(res => {
        const ok = () => res(); V.addEventListener('loadeddata', ok, { once: true });
        V.addEventListener('error', ok, { once: true }); setTimeout(ok, 8000);
      });
      if (!alive) return;
      if (V.error) return loadError({ message: "This video couldn't load. Check your connection and try again." });
      if (resumedFrom) { V.currentTime = resumedFrom; lastT = resumedFrom; }
      const wait = Math.max(0, 900 - (performance.now() - t0));   // keep the interstitial from flashing
      setTimeout(() => {
        if (!alive) return;
        clearInterval(tipTimer);
        setState('paused');
        paint();
        if (resumedFrom) o.onResume?.(resumedFrom, () => { V.currentTime = 0; lastT = 0; spanFrom = V.paused ? null : 0; paint(); });
        if (o.showTips) { $('p-tips').hidden = false; $('tips-go').focus(); }
        else $big.focus({ preventScroll: true });
      }, wait);
      moveWatermark();
      wmTimer = setInterval(moveWatermark, 7000);
    })();

    function loadError(e) {
      clearInterval(tipTimer);
      const card = P.querySelector('.p-loading-card');
      const k = window.ReMindStates.kindFor(e), s = window.ReMindStates.STATES[k];
      card.classList.add('is-error', 'tone-' + s.tone);
      card.innerHTML = `<span class="p-card-icon">${icon(s.ic)}</span>
        <p class="p-loading-t">${esc(k === 'error' ? "This video couldn't load" : s.t)}</p>
        <p class="p-loading-s">${esc(k === 'error' ? 'Your place is saved.' : s.b)}</p>
        <button class="btn btn-light" id="p-retry">${icon('replay')}Try again</button>`;
      $('p-retry')?.addEventListener('click', () => location.reload());
    }

    /* ---------- watermark ---------- */
    function moveWatermark() {
      const x = 6 + Math.random() * 52, y = 8 + Math.random() * 70;
      $wm.style.left = x + '%'; $wm.style.top = y + '%';
    }

    /* ---------- playback ---------- */
    const play = () => {
      if (P.dataset.state === 'loading') return;
      ['p-tips', 'p-away', 'p-gap'].forEach(id => { $(id).hidden = true; });
      if (V.ended || (completed && V.currentTime >= dur - 0.5)) { V.currentTime = 0; lastT = 0; }
      V.play().catch(() => say('Tap play to start the video.', 'play'));
    };
    const pause = () => V.pause();
    const toggle = () => (V.paused || V.ended ? play() : pause());

    V.addEventListener('play', () => {
      spanFrom = V.currentTime; lastT = V.currentTime;
      startedPlaying = true;
      clearInterval(hbTimer);
      hbTimer = setInterval(() => { beat(); sync(); }, hbSec * 1000);
      playIcon();
    });
    V.addEventListener('pause', () => {
      clearInterval(hbTimer);
      if (!V.ended && !ending) { beat('pause'); sync(); }
      playIcon();
    });
    V.addEventListener('timeupdate', () => {
      const t = V.currentTime;
      // normal forward progress (a timeupdate step is ~0.25 s × rate) extends what's been watched
      if (!V.seeking && t > maxReached && t - Math.max(lastT, maxReached) <= 0.6 * V.playbackRate + 1.2) maxReached = t;
      if (!V.seeking) lastT = t;
      paint();
      checkUpNext(t);
      checkAttention(t);
    });
    V.addEventListener('seeking', () => {
      const t = V.currentTime;
      if (Math.abs(t - lastT) > 1) {
        // close what was watched up to the jump, then note a forward skip (allowed; reported for coverage)
        if (spanFrom != null) beat('seek', { pos: lastT });
        if (t > lastT + 1 && t > maxReached + 1) mark('skip', { to: +t.toFixed(2) });
        spanFrom = V.paused ? null : t;
      }
      lastT = t;
      paint();
    });
    V.addEventListener('ratechange', () => {
      if (V.playbackRate > maxRate) V.playbackRate = maxRate;
      if (V.playbackRate < 0.5) V.playbackRate = 0.5;
      $speed.textContent = `${V.playbackRate}×`;
      $speed.setAttribute('aria-label', `Playback speed ${V.playbackRate}×`);
    });
    V.addEventListener('waiting', () => P.classList.add('buffering'));
    V.addEventListener('playing', () => P.classList.remove('buffering'));
    V.addEventListener('ended', onEnded);
    V.addEventListener('volumechange', () => {
      const m = V.muted || V.volume === 0;
      $mute.innerHTML = icon(m ? 'mute' : 'volume');
      $mute.setAttribute('aria-label', m ? 'Unmute' : 'Mute');
      $volR.value = V.muted ? 0 : V.volume;
      $volR.style.setProperty('--v', `${(V.muted ? 0 : V.volume) * 100}%`);
      try { localStorage.setItem(VOL_KEY, JSON.stringify({ v: V.volume, m: V.muted })); } catch { /* ignore */ }
    });
    try {
      const sv = JSON.parse(localStorage.getItem(VOL_KEY));
      if (sv) { V.volume = sv.v; V.muted = sv.m; }
    } catch { /* ignore */ }
    $volR.style.setProperty('--v', `${(V.muted ? 0 : V.volume) * 100}%`);
    $volR.value = V.muted ? 0 : V.volume;

    async function onEnded() {
      ending = true;
      clearInterval(hbTimer);
      lastT = dur;
      if (V.currentTime > maxReached) maxReached = V.currentTime;
      beat('ended');
      setState('ended');
      $up.hidden = true;
      const res = await sync({});
      ending = false;
      if (!alive) return;
      if (completed) return showEnd(res);
      // Not enough of the video was actually watched (e.g. connection gaps). Guide them back.
      const need = res ? Math.ceil(res.needs) : null;
      const gap = $('p-gap');
      gap.innerHTML = `<span class="p-card-icon">${icon('info')}</span>
        <h3>Almost there</h3>
        <p>${need ? `About ${need} seconds of this video didn't register` : "Part of this video didn't register"}, so it isn't marked complete yet. Watch it through once more and the next video unlocks.</p>
        <button class="btn btn-light" id="gap-go">${icon('replay')}Watch again</button>`;
      gap.hidden = false;
      $('gap-go').addEventListener('click', () => { V.currentTime = 0; lastT = 0; play(); });
      setState('paused');
    }

    /* ---------- up next + end screen ---------- */
    function checkUpNext(t) {
      if (upShown || dur - t > 10 || V.paused) return;
      upShown = true;
      const n = o.next;
      $up.innerHTML = n
        ? `<div class="up-thumb"><img src="${n.img}" alt=""></div>
           <div class="up-text"><span class="up-k">Up next</span><strong>${esc(n.label)}</strong><span class="up-sub">${icon('unlock', 'icon icon-sm')}Unlocks as this video ends</span></div>`
        : `<div class="up-thumb">${icon('award', 'icon icon-lg')}</div>
           <div class="up-text"><span class="up-k">Final video</span><strong>The finish line is right here</strong><span class="up-sub">You're about to complete every video</span></div>`;
      $up.hidden = false;
    }
    function showEnd() {
      const n = o.next;
      let left = 10;
      $end.innerHTML = `
        <div class="p-end-inner">
          <div class="p-end-done">
            <span class="seal sm">${icon('check')}</span>
            <div><p class="p-end-k">Week ${o.w} · Video ${o.v}</p><h3>Video complete</h3>
            <p class="p-end-sub">${n ? `${icon('unlock', 'icon icon-sm')}${esc(n.short)} is unlocked` : `${icon('award', 'icon icon-sm')}That was the final video`}</p></div>
          </div>
          ${n ? `<a class="p-end-next" href="${o.nextHref}" id="end-next">
            <span class="p-end-thumb"><img src="${n.img}" alt="">${icon('play')}</span>
            <span class="p-end-nt"><small>Up next · ${esc(n.short)}</small><strong>${esc(n.label.replace(/^.*?Video \d: /, ''))}</strong></span>
            <span class="p-end-go">${icon('play', 'icon icon-sm')}<span>Watch now</span></span>
          </a>` : ''}
          <a class="p-end-recap ${n ? '' : 'solo'}" href="${o.completionHref}" id="end-quiz">
            <span class="count" aria-hidden="true"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15"/><circle class="c" cx="18" cy="18" r="15"/></svg><b id="end-n">${left}</b></span>
            <span><strong>${n ? 'Reflection and quick check' : 'Continue'}</strong><small>${n ? 'Optional · opens by itself in a moment' : 'Opens by itself in a moment'}</small></span>
            ${icon('arrowRight', 'icon icon-sm')}
          </a>
          <div class="p-end-foot">
            <button class="link-btn light" id="end-stay">Stay here</button>
            <button class="link-btn light" id="end-replay">${icon('replay', 'icon icon-sm')}Watch again</button>
          </div>
        </div>`;
      $end.hidden = false;
      requestAnimationFrame(() => $end.classList.add('in'));
      ($('end-next') || $('end-quiz')).focus({ preventScroll: true });
      const stop = () => { clearInterval(endTimer); $end.querySelector('.count')?.remove(); };
      endTimer = setInterval(() => {
        left--;
        const el = $('end-n'); if (el) el.textContent = left;
        if (left <= 0) { stop(); location.hash = o.completionHref.replace(/^#/, ''); }
      }, 1000);
      $('end-stay').addEventListener('click', () => { stop(); $('end-stay').remove(); });
      $('end-replay').addEventListener('click', () => { stop(); $end.hidden = true; $end.classList.remove('in'); upShown = false; V.currentTime = 0; lastT = 0; play(); });
      $end.addEventListener('pointerdown', e => { if (!e.target.closest('a')) stop(); });
    }

    /* ---------- attention check ---------- */
    function checkAttention(t) {
      if (attnShown || completed || V.paused || t < dur * 0.35 || t > dur * 0.85) return;
      if (Date.now() - lastInteract < 45000) return;
      attnShown = true;
      const card = $('p-attn');
      card.hidden = false;
      api.event('attention_shown', vid.id);
      attnTimer = setTimeout(() => { if (!card.hidden) { pause(); card.classList.add('expired'); } }, 15000);
    }
    $('attn-go').addEventListener('click', () => {
      clearTimeout(attnTimer);
      const card = $('p-attn');
      card.hidden = true; card.classList.remove('expired');
      api.event('attention_passed', vid.id);
      if (V.paused) play();
      say('Thanks! Enjoy the rest.', 'heart');
    });

    /* ---------- controls ---------- */
    $pp.addEventListener('click', toggle);
    $big.addEventListener('click', e => { e.stopPropagation(); play(); });
    S.addEventListener('click', e => {
      if (e.target.closest('button, a, .p-card, .up-next, .p-end')) return;
      toggle();
    });
    S.addEventListener('dblclick', e => { if (!e.target.closest('button, a, .p-card')) toggleFs(); });
    $('back').addEventListener('click', () => { V.currentTime = Math.max(0, V.currentTime - 10); });
    $('fwd').addEventListener('click', () => { V.currentTime = Math.min(dur, V.currentTime + 10); });
    $scrub.addEventListener('input', () => {
      V.currentTime = +$scrub.value;
    });
    $('tips-go').addEventListener('click', () => { $('p-tips').hidden = true; o.onTipsSeen?.(); play(); });
    $('away-go').addEventListener('click', play);
    $mute.addEventListener('click', () => { V.muted = !V.muted; if (!V.muted && V.volume === 0) V.volume = 0.6; });
    $volR.addEventListener('input', () => { V.volume = +$volR.value; V.muted = V.volume === 0; });

    function buildSpeedMenu() {
      const rates = RATES.filter(r => r <= maxRate);
      $menu.innerHTML = `<p class="speed-h">Playback speed</p>` + rates.map(r =>
        `<button role="menuitemradio" aria-checked="${r === V.playbackRate}" data-r="${r}">${r === 1 ? 'Normal' : r + '×'}${icon('check', 'icon icon-sm')}</button>`).join('');
    }
    const closeMenu = () => { $menu.hidden = true; $speed.setAttribute('aria-expanded', 'false'); };
    $speed.addEventListener('click', e => {
      e.stopPropagation();
      if ($menu.hidden) { buildSpeedMenu(); $menu.hidden = false; $speed.setAttribute('aria-expanded', 'true'); $menu.querySelector('[aria-checked="true"]')?.focus(); }
      else closeMenu();
    });
    $menu.addEventListener('click', e => {
      const b = e.target.closest('[data-r]'); if (!b) return;
      V.playbackRate = +b.dataset.r; closeMenu(); $speed.focus();
      say(`Speed: ${V.playbackRate === 1 ? 'normal' : V.playbackRate + '×'}`, 'clock', 1400);
    });
    const onDocClick = e => { if (!$menu.hidden && !e.target.closest('.speed-wrap')) closeMenu(); };
    document.addEventListener('click', onDocClick);

    const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
    function toggleFs() {
      if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else if (P.requestFullscreen) P.requestFullscreen().catch(() => V.webkitEnterFullscreen?.());
      else if (P.webkitRequestFullscreen) P.webkitRequestFullscreen();
      else V.webkitEnterFullscreen?.();       // iPhone: native fullscreen (seeking guard still applies)
    }
    $fs.addEventListener('click', toggleFs);
    const onFs = () => {
      const on = !!fsEl();
      P.classList.toggle('is-fs', on);
      $fs.innerHTML = icon(on ? 'fullscreenExit' : 'fullscreen');
      $fs.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
      try { if (on) screen.orientation?.lock?.('landscape').catch(() => {}); } catch { /* ignore */ }
    };
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('webkitfullscreenchange', onFs);

    // idle controls auto-hide while playing
    let idleT = 0;
    const wake = () => {
      lastInteract = Date.now();
      P.classList.remove('idle');
      clearTimeout(idleT);
      idleT = setTimeout(() => { if (!V.paused) P.classList.add('idle'); }, 2800);
    };
    ['pointermove', 'pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(ev => document.addEventListener(ev, wake, { passive: true }));

    // keyboard shortcuts (when no input is focused)
    const onKey = e => {
      if (e.target.closest('input:not(.scrub), textarea, select, [contenteditable], dialog')) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (k === ' ' && e.target.closest('button, a')) return;
      if (k === 'k' || k === ' ') { e.preventDefault(); toggle(); }
      else if (k === 'j' || (k === 'arrowleft' && e.target !== $scrub)) { e.preventDefault(); V.currentTime = Math.max(0, V.currentTime - 10); }
      else if ((k === 'l' || k === 'arrowright') && e.target !== $scrub) {
        e.preventDefault();
        V.currentTime = Math.min(dur, V.currentTime + 10);
      }
      else if (k === 'f') { e.preventDefault(); toggleFs(); }
      else if (k === 'c' && !$('cc').hidden) { e.preventDefault(); $('cc').click(); }
      else if (k === 'm') { e.preventDefault(); $mute.click(); }
      else if (k === 'arrowup' && P.contains(document.activeElement)) { e.preventDefault(); V.muted = false; V.volume = Math.min(1, V.volume + 0.1); }
      else if (k === 'arrowdown' && P.contains(document.activeElement)) { e.preventDefault(); V.volume = Math.max(0, V.volume - 0.1); }
    };
    document.addEventListener('keydown', onKey);

    /* ---------- protection ---------- */
    P.addEventListener('contextmenu', e => { e.preventDefault(); say('Right-click is turned off on lessons.', 'shield', 1800); });
    P.addEventListener('dragstart', e => e.preventDefault());
    const shield = kind => {
      const el = $('p-shield');
      pause();
      el.hidden = false;
      clearTimeout(el._t);
      el._t = setTimeout(() => { el.hidden = true; }, 2500);
      api.event(kind, vid.id);
      try { navigator.clipboard?.writeText?.(' ').catch(() => {}); } catch { /* ignore */ }
    };
    const onCapKey = e => {
      if (e.key === 'PrintScreen') { shield('printscreen'); return; }
      // macOS screenshot shortcuts (Cmd+Shift+3/4/5) and Windows Snipping (Win+Shift+S) when visible to the page
      if (e.shiftKey && (e.metaKey || e.getModifierState?.('OS')) && /^[345s]$/i.test(e.key)) shield('capture_blocked');
    };
    document.addEventListener('keyup', onCapKey);
    document.addEventListener('keydown', onCapKey);

    const away = () => {
      if (!V.paused && !V.ended) { pause(); $('p-away').hidden = false; }
    };
    const onVis = () => { if (document.hidden) away(); };
    const onBlur = () => { clearTimeout(blurTimer); blurTimer = setTimeout(() => { if (!document.hasFocus()) { away(); P.classList.add('veiled'); } }, 1200); };
    const onFocus = () => { clearTimeout(blurTimer); P.classList.remove('veiled'); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    const onHide = () => { if (!V.paused) beat('pause'); api.beats.flush({ keepalive: true }); };
    window.addEventListener('pagehide', onHide);

    wake();

    /* ---------- teardown ---------- */
    return () => {
      alive = false;
      const t = lastT;
      if (!V.paused && !V.ended) beat('leave');
      api.beats.flush({ keepalive: true });
      [hbTimer, wmTimer, endTimer].forEach(clearInterval);
      [msgTimer, blurTimer, attnTimer, idleT].forEach(clearTimeout);
      clearInterval(tipTimer);
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('keyup', onCapKey);
      document.removeEventListener('keydown', onCapKey);
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('webkitfullscreenchange', onFs);
      ['pointermove', 'pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(ev => document.removeEventListener(ev, wake));
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pagehide', onHide);
      V.pause(); V.removeAttribute('src'); V.load();
      return { pos: t, started: startedPlaying, completed: wasCompleted() };
    };
  }

  window.ReMindPlayer = { html, mount };
})();
