/* ReMind mock backend: runs the whole app in the browser, no server and no login.
   On when the site is served as plain static files (Vercel demo: *.vercel.app) or with ?mock=1
   (?mock=0 turns it off). Progress lives in this browser's localStorage. It mirrors the server's
   responses: ordered unlocks, completion on reaching the end (skipping allowed, coverage honest),
   quiz scoring and worksheets. */
(() => {
  'use strict';
  const qs = new URLSearchParams(location.search);
  const on = qs.has('mock') ? qs.get('mock') !== '0' : /\.vercel\.app$/i.test(location.hostname);
  if (!on) return;

  const KEY = 'remind.mock.v1';
  const now = () => Math.floor(Date.now() / 1000);
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
  let db = load() || { name: 'Guest', flags: {}, created_at: now(), videos: {}, worksheets: {}, quizzes: {}, days: [] };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* full */ } };
  const touchDay = () => { const d = new Date().toISOString().slice(0, 10); if (!db.days.includes(d)) db.days.push(d); };

  let content = null, seq = [], videos = {};
  const ready = fetch('server/content.json', { cache: 'no-cache' }).then(r => r.json()).then(c => {
    content = c;
    for (const wk of c.weeks) for (const v of wk.videos) { seq.push(v.id); videos[v.id] = v; }
  });

  const user = () => ({ id: 'guest', name: db.name, email: 'guest@guest.remind', role: 'member', flags: db.flags, created_at: db.created_at });
  const merge = (iv, a, b) => {
    const out = [];
    for (const [s, e] of [...iv, [a, b]].sort((x, y) => x[0] - y[0])) {
      if (out.length && s <= out[out.length - 1][1] + 0.5) out[out.length - 1][1] = Math.max(out[out.length - 1][1], e);
      else out.push([s, e]);
    }
    return out;
  };
  const covered = iv => iv.reduce((t, [s, e]) => t + (e - s), 0);
  const vp = id => (db.videos[id] ||= { pos: 0, max: 0, iv: [], played: 0, done: false });
  const unlocked = id => { const i = seq.indexOf(id); return i <= 0 || !!db.videos[seq[i - 1]]?.done; };

  function progress() {
    const v = {}, qz = {};
    for (const [id, p] of Object.entries(db.videos)) v[id] = { pos: +p.pos.toFixed(1), max: +p.max.toFixed(1), watched: +covered(p.iv).toFixed(1), done: p.done };
    let taken = 0, correct = 0, qq = 0;
    for (const [id, q] of Object.entries(db.quizzes)) { qz[id] = { best: q.best, total: q.total, attempts: q.attempts }; taken += q.attempts; correct += q.best; qq += q.total; }
    const played = Object.values(db.videos).reduce((t, p) => t + p.played, 0);
    return {
      videos: v, worksheets: db.worksheets, quizzes: qz,
      stats: { streak_days: streak(), played_seconds: played, active_seconds: played, videos_completed: Object.values(db.videos).filter(p => p.done).length,
               quizzes_taken: taken, quiz_correct: correct, quiz_questions: qq }
    };
  }
  function streak() {
    const set = new Set(db.days); let n = 0; const d = new Date();
    while (set.has(d.toISOString().slice(0, 10))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  function publicContent() {
    const c = JSON.parse(JSON.stringify(content));
    for (const wk of c.weeks) for (const v of wk.videos) v.quiz = v.quiz.map(({ id, prompt, options }) => ({ id, prompt, options }));
    return c;
  }

  async function handle(method, url, body, ApiError) {
    await ready;
    const path = url.split('?')[0];
    const fail = (code, status) => { throw new ApiError(code, status); };
    let m;
    if (path === '/api/me' && method === 'GET') return { user: user(), open: true };
    if (path === '/api/me' && method === 'PATCH') { db.name = String(body.name || '').trim().slice(0, 60) || db.name; save(); return { user: user() }; }
    if (path === '/api/me/flags') { Object.assign(db.flags, body.flags); save(); return { flags: db.flags }; }
    if (path === '/api/program') return publicContent();
    if (path === '/api/progress') return progress();
    if (path === '/api/events') return { ok: true };
    if ((m = path.match(/^\/api\/videos\/([\w-]+)\/play$/))) {
      const id = m[1], v = videos[id];
      if (!v) fail('no_such_video', 404);
      if (!unlocked(id)) fail('locked', 403);
      const p = vp(id); touchDay(); save();
      return {
        play_session: `${id}.${Date.now()}`, src: `media/${id}.mp4`, expires_at: now() + 86400, duration: v.duration,
        resume_at: p.done ? 0 : p.pos, max_position: p.max, completed: p.done, coverage: covered(p.iv),
        watermark: `${db.name} · ReMind demo`, heartbeat_s: 10, max_rate: 2, captions: null
      };
    }
    if (path === '/api/heartbeat') {
      const id = String(body.play_session).split('.')[0], v = videos[id];
      if (!v) fail('play_session_expired', 410);
      const p = vp(id), dur = v.duration;
      const clamp = x => Math.max(0, Math.min(dur, +x || 0));
      for (const b of body.beats || []) {
        const kind = b.kind || 'beat', frm = clamp(b.from), to = clamp(b.to ?? frm), pos = clamp(b.pos ?? to);
        if (kind === 'skip' || kind === 'seek_block') { p.max = Math.max(p.max, to); continue; }   // skipping allowed, not credited
        if (kind === 'ended') p.max = Math.max(p.max, pos);
        if (to > frm) { p.iv = merge(p.iv, frm, to); p.max = Math.max(p.max, to); p.played += to - frm; }
        p.pos = pos < dur - 1 ? pos : 0;
      }
      const just = !p.done && p.max >= dur - 1.5;
      if (just) p.done = true;
      touchDay(); save();
      const i = seq.indexOf(id), cov = covered(p.iv);
      return { max_position: +p.max.toFixed(2), coverage: cov, coverage_pct: +(100 * cov / dur).toFixed(1), just_completed: just, completed: p.done, needs: 0,
               ...(just ? { next_video: seq[i + 1] || null } : {}) };
    }
    if ((m = path.match(/^\/api\/quizzes\/([\w-]+)$/))) {
      const id = m[1], v = videos[id];
      if (!v) fail('no_such_video', 404);
      if (!db.videos[id]?.done) fail('finish_video_first', 409);
      const results = v.quiz.map((q, i) => { const chosen = body.answers?.[i] ?? -1; return { id: q.id, chosen, correct: chosen === q.answer, answer: q.answer, why: q.why }; });
      const score = results.filter(r => r.correct).length, prev = db.quizzes[id];
      db.quizzes[id] = { best: Math.max(score, prev?.best || 0), total: v.quiz.length, attempts: (prev?.attempts || 0) + 1 };
      touchDay(); save();
      return { score, total: v.quiz.length, results };
    }
    if ((m = path.match(/^\/api\/worksheets\/(\d+)(\/complete)?$/))) {
      const w = +m[1];
      if (!content.weeks.some(wk => wk.n === w)) fail('server', 404);
      const prev = db.worksheets[w];
      db.worksheets[w] = { answers: body.answers || {}, done: !!(prev?.done || m[2]) };
      touchDay(); save();
      return { ok: true };
    }
    if (path.startsWith('/api/admin')) fail('forbidden', 403);
    return { ok: true };   // login, logout, password: nothing to do without accounts
  }

  window.ReMindMock = { on: true, handle, reset: () => { localStorage.removeItem(KEY); location.reload(); } };
})();
