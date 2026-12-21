/* Learner dashboard (admins only): one row per learner, live over Server-Sent Events. */
(() => {
  'use strict';
  const { icon, esc, dur, ago, sheet } = window.ReMindUI;
  const api = window.ReMindAPI;

  const STATUS = {
    watching: { label: 'Watching now', cls: 's-watch' },
    distracted: { label: 'Playing, not focused', cls: 's-distract' },
    online: { label: 'Online', cls: 's-online' },
    offline: { label: 'Offline', cls: 's-off' }
  };
  const vidLabel = id => id ? id.replace(/^w(\d)v(\d)$/, 'W$1 · V$2') : '—';
  const needsCare = r => r.role === 'member' && (
    (r.active_pct != null && r.active_pct < 70) || r.skip_attempts >= 3 ||
    (r.last_active_at && Date.now() / 1000 - r.last_active_at > 7 * 86400) || r.protection_events > 0);

  function view() {
    const html = `
      <div class="container page admin">
        <header class="page-head admin-head">
          <div>
            <p class="eyebrow">Admin</p>
            <h1 tabindex="-1">Learners</h1>
            <p class="sub">Who is watching, how attentively, and how far each learner has come.</p>
          </div>
          <div class="admin-tools">
            <span class="live" id="live" data-on="0"><i></i><span>Connecting…</span></span>
            <a class="btn btn-secondary btn-sm" href="/api/admin/export.csv" download>${icon('download', 'icon icon-sm')}Export CSV</a>
          </div>
        </header>
        <section class="tiles" id="tiles" aria-label="Summary"></section>
        <div class="admin-bar">
          <label class="search">${icon('search', 'icon icon-sm')}<input id="q" type="search" placeholder="Search by name or email" aria-label="Search learners"></label>
          <div class="seg" role="radiogroup" aria-label="Filter">
            <button role="radio" aria-checked="true" data-f="all">All</button>
            <button role="radio" aria-checked="false" data-f="live">Online</button>
            <button role="radio" aria-checked="false" data-f="care">Needs a nudge</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="ltable">
            <thead><tr>
              <th scope="col">Learner</th><th scope="col">Status</th><th scope="col">Progress</th><th scope="col">Current</th>
              <th scope="col">Watch time</th><th scope="col" title="Share of watch time with the tab visible, focused and recently interacted with">Attention</th>
              <th scope="col">Quick checks</th><th scope="col" title="Times the learner skipped ahead">Skips</th><th scope="col">Streak</th><th scope="col">Last active</th>
            </tr></thead>
            <tbody id="rows"><tr><td colspan="10" class="empty"><span class="spinner dark"></span> Loading learners…</td></tr></tbody>
          </table>
        </div>
        <p class="muted small mt-16">Attention counts playback while the lesson is on screen, the window is focused and the learner has interacted in the last 90 seconds. Rows update live; times are approximate to a few seconds.</p>
      </div>`;
    return { name: 'admin', title: 'Learners', html, active: 'admin', mount };
  }

  function mount() {
    const rows = new Map();
    let filter = 'all', q = '', es = null, poll = 0, alive = true, server = {};
    const $rows = document.getElementById('rows'), $tiles = document.getElementById('tiles'), $live = document.getElementById('live');

    const tiles = () => {
      const all = [...rows.values()], m = all.filter(r => r.role === 'member');
      const played = m.reduce((s, r) => s + r.played_seconds, 0), active = m.reduce((s, r) => s + r.active_seconds, 0);
      const qc = m.reduce((s, r) => s + r.quiz_correct, 0), qq = m.reduce((s, r) => s + r.quiz_questions, 0);
      const t = [
        ['users', 'Learners', m.length, `${m.filter(r => r.progress === 18).length} finished`],
        ['play', 'Watching now', all.filter(r => r.status === 'watching' || r.status === 'distracted').length, `${all.filter(r => r.status === 'distracted').length} not focused`],
        ['signal', 'Online now', all.filter(r => r.status !== 'offline').length, 'in the last 2 minutes'],
        ['clock', 'Total watch time', dur(played), `${dur(m.length ? played / m.length : 0)} per learner`],
        ['eye', 'Attention', played ? Math.round(100 * active / played) + '%' : '—', 'of watch time'],
        ['check', 'Quick checks', qq ? Math.round(100 * qc / qq) + '%' : '—', `${m.reduce((s, r) => s + r.quizzes_taken, 0)} attempts`]
      ];
      $tiles.innerHTML = t.map(([ic, k, v, s]) => `<div class="tile"><span class="tile-ic">${icon(ic)}</span><p class="tile-k">${k}</p><p class="tile-v">${v}</p><p class="tile-s">${s}</p></div>`).join('');
    };

    const rowHtml = r => {
      const st = STATUS[r.status] || STATUS.offline, p = Math.round(100 * r.progress / 18);
      return `<tr data-id="${r.public_id}" tabindex="0" class="${r.status === 'watching' ? 'is-live' : ''}">
        <td data-l="Learner"><span class="who"><span class="av">${esc((r.name || '?')[0].toUpperCase())}</span><span><strong>${esc(r.name)}</strong>${r.role === 'admin' ? ' <span class="badge badge-locked">Admin</span>' : ''}<small>${esc(r.email)}</small></span></span></td>
        <td data-l="Status"><span class="status ${st.cls}"><i></i>${st.label}</span></td>
        <td data-l="Progress"><span class="mini-bar"><i style="width:${p}%"></i></span><small>${r.progress}/18 · ${r.videos_completed} videos · ${r.worksheets_completed} sheets</small></td>
        <td data-l="Current">${r.now_video ? `<b>${vidLabel(r.now_video)}</b>` : vidLabel(r.current_video)}</td>
        <td data-l="Watch time">${dur(r.played_seconds)}</td>
        <td data-l="Attention">${r.active_pct == null ? '—' : `<span class="pctv ${r.active_pct < 70 ? 'low' : ''}">${r.active_pct}%</span>`}</td>
        <td data-l="Quick checks">${r.quiz_pct == null ? '—' : `${r.quiz_pct}% <small>(${r.quizzes_taken})</small>`}</td>
        <td data-l="Skips">${r.skip_attempts ? `<span class="pctv ${r.skip_attempts >= 3 ? 'low' : ''}">${r.skip_attempts}</span>` : '0'}</td>
        <td data-l="Streak">${r.streak_days ? `${r.streak_days} d` : '—'}</td>
        <td data-l="Last active">${r.status === 'watching' ? 'Now' : ago(r.last_active_at || r.last_seen_at)}</td>
      </tr>`;
    };

    const paint = () => {
      const order = { watching: 0, distracted: 1, online: 2, offline: 3 };
      const list = [...rows.values()]
        .filter(r => !q || (r.name + ' ' + r.email).toLowerCase().includes(q))
        .filter(r => filter === 'all' || (filter === 'live' ? r.status !== 'offline' : needsCare(r)))
        .sort((a, b) => order[a.status] - order[b.status] || (b.last_active_at || 0) - (a.last_active_at || 0));
      $rows.innerHTML = list.length ? list.map(rowHtml).join('') : `<tr><td colspan="10" class="empty">${q || filter !== 'all' ? 'No learners match.' : 'No learners yet.'}</td></tr>`;
      tiles();
    };

    async function load() {
      try {
        const d = await api.get('/api/admin/users');
        if (!alive) return;
        rows.clear(); d.users.forEach(r => rows.set(r.public_id, r)); server = d.server;
        paint();
      } catch (e) { $rows.innerHTML = `<tr><td colspan="10" class="empty">${esc(e.message)}</td></tr>`; }
    }
    function connect() {
      es = new EventSource('/api/admin/stream');
      es.onopen = () => { $live.dataset.on = '1'; $live.querySelector('span').textContent = 'Live'; };
      es.onerror = () => { $live.dataset.on = '0'; $live.querySelector('span').textContent = 'Reconnecting…'; };
      es.onmessage = e => {
        const m = JSON.parse(e.data);
        if (m.type === 'user') {
          const prev = rows.get(m.row.public_id);
          rows.set(m.row.public_id, m.row);
          paint();
          if (prev?.status !== m.row.status) $rows.querySelector(`[data-id="${m.row.public_id}"]`)?.classList.add('flash');
        }
      };
    }
    load(); connect();
    poll = setInterval(load, 15000);   // statuses also age out (watching -> online -> offline)

    document.getElementById('q').addEventListener('input', e => { q = e.target.value.trim().toLowerCase(); paint(); });
    document.querySelector('.seg').addEventListener('click', e => {
      const b = e.target.closest('[data-f]'); if (!b) return;
      filter = b.dataset.f;
      document.querySelectorAll('.seg [data-f]').forEach(x => x.setAttribute('aria-checked', x === b));
      paint();
    });
    const open = id => detail(id);
    $rows.addEventListener('click', e => { const tr = e.target.closest('tr[data-id]'); if (tr) open(tr.dataset.id); });
    $rows.addEventListener('keydown', e => { const tr = e.target.closest('tr[data-id]'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(tr.dataset.id); } });

    return () => { alive = false; es?.close(); clearInterval(poll); };
  }

  async function detail(pid) {
    let d;
    try { d = await api.get(`/api/admin/users/${pid}`); } catch (e) { return window.ReMindUI.toast(esc(e.message), { icon: 'alert' }); }
    const u = d.user, st = STATUS[u.status] || STATUS.offline;
    const rows = d.videos.map(v => {
      const cov = v.unique_seconds ? Math.min(100, Math.round(100 * v.unique_seconds / v.duration)) : 0;
      const act = v.played_seconds ? Math.round(100 * v.active_seconds / v.played_seconds) : null;
      return `<tr class="${v.completed_at ? 'done' : ''}">
        <td><b>W${v.week} · V${v.position}</b><small>${esc(v.title)}</small></td>
        <td><span class="mini-bar"><i style="width:${cov}%"></i></span><small>${cov}% watched</small></td>
        <td>${v.played_seconds ? dur(v.played_seconds) : '—'}</td>
        <td>${act == null ? '—' : `<span class="pctv ${act < 70 ? 'low' : ''}">${act}%</span>`}</td>
        <td>${v.skip_attempts || 0}</td>
        <td>${v.quiz_attempts ? `${v.quiz_best}/2 <small>(${v.quiz_attempts}×)</small>` : '—'}</td>
        <td>${v.completed_at ? icon('check', 'icon icon-sm') : ''}</td>
      </tr>`;
    }).join('');
    const ev = d.events.map(e => `<li><span>${esc(e.kind.replace(/_/g, ' '))}</span><small>${ago(e.ts)}</small></li>`).join('') || '<li class="muted">No recent activity.</li>';
    sheet({
      title: u.name, eyebrow: u.email, size: 'large', cls: 'learner',
      html: `
        <div class="learner-top">
          <span class="status ${st.cls}"><i></i>${st.label}</span>
          <span class="chip">${icon('calendar', 'icon icon-sm')}Joined ${ago(u.created_at)}</span>
          <span class="chip">${icon('clock', 'icon icon-sm')}${dur(u.played_seconds)} watched</span>
          <span class="chip">${icon('eye', 'icon icon-sm')}${u.active_pct == null ? '—' : u.active_pct + '%'} attention</span>
          <span class="chip">${icon('check', 'icon icon-sm')}${u.quiz_pct == null ? 'No quick checks' : u.quiz_pct + '% quick checks'}</span>
          ${u.attention_checks ? `<span class="chip">${icon('heart', 'icon icon-sm')}${u.attention_passed}/${u.attention_checks} "still with us" answered</span>` : ''}
          ${u.protection_events ? `<span class="chip warn">${icon('shield', 'icon icon-sm')}${u.protection_events} capture attempts blocked</span>` : ''}
        </div>
        <div class="table-wrap"><table class="vtable">
          <thead><tr><th>Video</th><th>Coverage</th><th>Played</th><th>Attention</th><th>Skips</th><th>Quick check</th><th><span class="sr-only">Complete</span></th></tr></thead>
          <tbody>${rows}</tbody></table></div>
        <h3 class="help-h">Recent activity</h3>
        <ul class="events">${ev}</ul>`,
      actions: [{ label: 'Close', value: null }]
    });
  }

  window.ReMindAdmin = { view };
})();
