/* ReMind API client.
   - Every mutating request carries the X-Remind header (the server's CSRF guard).
   - Errors become friendly, human sentences; the raw code stays on err.code.
   - Heartbeats go through a small durable queue: if the network drops, beats are kept
     (memory + sessionStorage) and retried with exponential backoff and full jitter, so a
     flaky connection never loses watch time and 20+ viewers reconnecting don't stampede. */
(() => {
  'use strict';

  const MESSAGES = {
    not_signed_in: 'Your session has ended. Please log in again.',
    wrong_credentials: "That email and password don't match. Check them and try again.",
    email_taken: 'An account with this email already exists. Try logging in instead.',
    invalid_email: 'Enter an email like name@example.com.',
    slow_down: 'Too many tries in a row. Take a short breather and try again in a minute.',
    locked: 'This video unlocks when you finish the one before it.',
    finish_video_first: 'Finish the video first, then the quick check opens.',
    play_session_expired: 'Reconnecting your video…',
    network: "We can't reach ReMind right now. Check your connection; we'll keep trying.",
    server: 'Something went wrong on our side. Please try again.'
  };

  class ApiError extends Error {
    constructor(code, status, extra) {
      super(MESSAGES[code] || MESSAGES.server);
      this.code = code; this.status = status; Object.assign(this, extra || {});
    }
  }

  async function request(method, url, body, opts = {}) {
    if (window.ReMindMock) return window.ReMindMock.handle(method, url, body, ApiError);   // static demo: no server
    const headers = { 'X-Remind': '1' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res;
    const note = error => document.dispatchEvent(new CustomEvent('remind:req', { detail: { phase: error === undefined ? 'start' : 'end', error, url } }));
    note();
    try {
      res = await fetch(url, {
        method, headers, credentials: 'same-origin', keepalive: !!opts.keepalive,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch {
      note('network');
      throw new ApiError('network', 0);
    }
    note(res.status >= 500 ? 'server' : null);
    if (res.status === 204) return null;
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok) {
      const d = data && data.detail;
      const code = typeof d === 'string' ? d : (d && d.error) || (data && data.error) ||
        (res.status === 422 ? 'invalid' : res.status === 429 ? 'slow_down' : 'server');
      const err = new ApiError(code, res.status, typeof d === 'object' ? d : null);
      if (res.status === 401 && !opts.quiet401) document.dispatchEvent(new CustomEvent('remind:signedout'));
      throw err;
    }
    return data;
  }

  const api = {
    ApiError,
    get: (u, o) => request('GET', u, undefined, o),
    post: (u, b, o) => request('POST', u, b === undefined ? {} : b, o),
    put: (u, b) => request('PUT', u, b),
    patch: (u, b) => request('PATCH', u, b),

    me: () => request('GET', '/api/me', undefined, { quiet401: true }),
    login: (email, password) => request('POST', '/api/auth/login', { email, password }),
    signup: (name, email, password) => request('POST', '/api/auth/signup', { name, email, password }),
    logout: () => request('POST', '/api/auth/logout', {}),
    program: () => request('GET', '/api/program'),
    progress: () => request('GET', '/api/progress'),
    flags: flags => request('PATCH', '/api/me/flags', { flags }),
    play: vid => request('POST', `/api/videos/${vid}/play`, {}),
    quiz: (vid, answers, ms) => request('POST', `/api/quizzes/${vid}`, { answers, duration_ms: ms }),
    saveWorksheet: (w, answers) => request('PUT', `/api/worksheets/${w}`, { answers }),
    completeWorksheet: (w, answers) => request('POST', `/api/worksheets/${w}/complete`, { answers }),
    event: (kind, video_id, detail) => request('POST', '/api/events', { kind, video_id, detail }).catch(() => null)
  };

  /* ---------------- Heartbeat queue ---------------- */
  const QKEY = 'remind.beats';
  function BeatQueue() {
    let pending = [];           // [{play_session, beat}]
    let timer = 0, attempt = 0, inflight = false;
    try { pending = JSON.parse(sessionStorage.getItem(QKEY)) || []; } catch { pending = []; }
    const persist = () => { try { sessionStorage.setItem(QKEY, JSON.stringify(pending.slice(-200))); } catch { /* full */ } };

    async function flush(opts = {}) {
      if (inflight || !pending.length) return null;
      inflight = true;
      // group by play session; send the oldest session's beats first (order matters for max position)
      const ps = pending[0].play_session;
      const batch = pending.filter(p => p.play_session === ps).slice(0, 30);
      try {
        const res = await request('POST', '/api/heartbeat', { play_session: ps, beats: batch.map(b => b.beat) }, { keepalive: !!opts.keepalive });
        pending = pending.filter(p => !batch.includes(p));
        attempt = 0; persist();
        inflight = false;
        if (pending.length) schedule(50);
        return { ps, res };
      } catch (e) {
        inflight = false;
        if (e.status === 410 || e.status === 401 || e.status === 422) {
          // session gone: drop its beats (the server already has everything up to its last flush)
          pending = pending.filter(p => p.play_session !== ps); persist();
          if (pending.length) schedule(50);
          return { ps, error: e };
        }
        // exponential backoff with full jitter: random(0, min(30s, 0.5s * 2^attempt))
        attempt++;
        schedule(Math.random() * Math.min(30000, 500 * 2 ** attempt));
        return { ps, error: e };
      }
    }
    function schedule(ms) { clearTimeout(timer); timer = setTimeout(flush, ms); }
    return {
      push(play_session, beat) { pending.push({ play_session, beat }); persist(); },
      flush,
      size: () => pending.length,
      online: () => attempt === 0
    };
  }
  api.beats = BeatQueue();
  window.addEventListener('online', () => api.beats.flush());

  window.ReMindAPI = api;
})();
