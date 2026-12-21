/* ReMind: personal settings and comfort features.
   - Text size (Standard / Large / Larger), kept on this device.
   - Weekly reminder: downloads a calendar file (.ics) with one session a week for six weeks.
   - Change name and password.
   - "Forgot password?" help on the login page.
*/
(function () {
  'use strict';
  const { esc, icon, toast, sheet } = window.ReMindUI;
  const api = window.ReMindAPI;

  /* ---------------- Text size ---------------- */
  const TS_KEY = 'remind.textSize';
  const SIZES = [['md', 'Standard'], ['lg', 'Large'], ['xl', 'Larger']];
  function applyTextSize(v) {
    v = v || localStorage.getItem(TS_KEY) || 'md';
    document.documentElement.classList.remove('ts-lg', 'ts-xl');
    if (v !== 'md') document.documentElement.classList.add('ts-' + v);
    return v;
  }
  applyTextSize();

  /* ---------------- Calendar reminders (.ics) ---------------- */
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const pad = n => String(n).padStart(2, '0');
  const icsDate = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  function buildIcs(day, time, startWeek) {
    const [hh, mm] = time.split(':').map(Number);
    const first = new Date(); first.setHours(hh, mm, 0, 0);
    let add = (day - first.getDay() + 7) % 7;
    if (add === 0 && first <= new Date()) add = 7;
    first.setDate(first.getDate() + add);
    const url = location.origin + location.pathname;
    const stamp = icsDate(new Date());
    const events = [];
    for (let w = startWeek; w <= 6; w++) {
      const s = new Date(first); s.setDate(first.getDate() + (w - startWeek) * 7);
      const e = new Date(s); e.setMinutes(e.getMinutes() + 20);
      events.push([
        'BEGIN:VEVENT',
        `UID:remind-week${w}-${stamp}@remind`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${icsDate(s)}`, `DTEND:${icsDate(e)}`,
        `SUMMARY:ReMind · Week ${w}`,
        `DESCRIPTION:Two short videos and a worksheet. About 15 minutes. ${url}`,
        `URL:${url}`,
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:ReMind in 10 minutes', 'TRIGGER:-PT10M', 'END:VALARM',
        'END:VEVENT'
      ].join('\r\n'));
    }
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ReMind//Reminders//EN', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR'].join('\r\n');
  }
  function downloadIcs(text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
    a.download = 'remind-reminders.ics';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------------- Settings sheet ---------------- */
  const pwField = (id, label, ac) => `
    <div class="field">
      <label for="${id}">${label}</label>
      <div class="input-wrap">
        <input class="input" id="${id}" type="password" autocomplete="${ac}" minlength="${id === 'pw-new' ? 8 : 0}" aria-describedby="${id}-err">
        <button type="button" class="icon-btn pw-toggle" aria-label="Show password" aria-pressed="false">${icon('eye')}</button>
      </div>
      <p class="field-error" id="${id}-err" role="alert"></p>
    </div>`;

  function open({ user, startWeek = 1, onUser } = {}) {
    const ts = localStorage.getItem(TS_KEY) || 'md';
    const guest = /@guest\.remind$/.test(user?.email || '');   // mock mode: no login, so no password
    const savedDay = +(localStorage.getItem('remind.remDay') ?? 1), savedTime = localStorage.getItem('remind.remTime') || '19:00';
    const html = `
      <section class="set-sec" aria-labelledby="set-ts">
        <h3 id="set-ts">${icon('eye')}Text size</h3>
        <div class="seg" role="radiogroup" aria-labelledby="set-ts">
          ${SIZES.map(([v, l]) => `<label class="seg-opt seg-${v}"><input type="radio" name="ts" value="${v}" ${v === ts ? 'checked' : ''}><span>${l}</span></label>`).join('')}
        </div>
        <p class="set-hint">This device only.</p>
      </section>

      <section class="set-sec" aria-labelledby="set-rem">
        <h3 id="set-rem">${icon('calendar')}Weekly reminder</h3>
        <p class="set-hint">${7 - startWeek} weekly sessions in your calendar.</p>
        <div class="set-row">
          <div class="field"><label for="rem-day">Day</label>
            <select class="input" id="rem-day">${DAYS.map((d, i) => `<option value="${i}" ${i === savedDay ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
          <div class="field"><label for="rem-time">Time</label><input class="input" id="rem-time" type="time" value="${savedTime}"></div>
        </div>
        <button class="btn btn-secondary btn-block" type="button" id="rem-go">${icon('download')}Add to my calendar</button>
      </section>

      <section class="set-sec" aria-labelledby="set-name">
        <h3 id="set-name">${icon('users')}Your name</h3>
        <form id="name-form" class="set-inline" novalidate>
          <div class="field"><label for="nm" class="sr-only">Name</label>
            <input class="input" id="nm" autocomplete="name" maxlength="60" value="${esc(user?.name || '')}" aria-describedby="nm-err"></div>
          <button class="btn btn-secondary" type="submit">Save</button>
        </form>
        <p class="field-error" id="nm-err" role="alert"></p>
        ${guest ? '' : `<p class="set-hint">Signed in as ${esc(user?.email || '')}</p>`}
      </section>

      ${guest ? '' : `<section class="set-sec" aria-labelledby="set-pw">
        <h3 id="set-pw">${icon('lock')}Change password</h3>
        <form id="pw-form" novalidate>
          ${pwField('pw-cur', 'Current password', 'current-password')}
          ${pwField('pw-new', 'New password', 'new-password')}
          <p class="set-hint">8+ characters. Signs out other devices.</p>
          <button class="btn btn-secondary btn-block" type="submit">Update password</button>
        </form>
      </section>`}`;

    return sheet({
      title: 'Settings', icon: 'gear', size: 'medium', cls: 'settings', html,
      actions: [{ label: 'Done', value: true, kind: 'primary' }],
      onMount(d) {
        d.querySelectorAll('input[name="ts"]').forEach(r => r.addEventListener('change', () => {
          localStorage.setItem(TS_KEY, r.value); applyTextSize(r.value);
          api.event('text_size', null, { size: r.value });
        }));
        d.querySelectorAll('.pw-toggle').forEach(b => b.addEventListener('click', () => {
          const inp = b.previousElementSibling, show = inp.type === 'password';
          inp.type = show ? 'text' : 'password';
          b.setAttribute('aria-pressed', String(show)); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
          b.innerHTML = icon(show ? 'eyeOff' : 'eye');
        }));
        d.querySelector('#rem-go').addEventListener('click', () => {
          const day = +d.querySelector('#rem-day').value, time = d.querySelector('#rem-time').value || '19:00';
          localStorage.setItem('remind.remDay', day); localStorage.setItem('remind.remTime', time);
          downloadIcs(buildIcs(day, time, startWeek));
          api.event('reminder_ics', null, { day, time });
          toast(`Open the file to add ${DAYS[day]} ${time} reminders.`, { icon: 'calendar', title: 'Calendar file ready', tone: 'success' });
        });
        const nmForm = d.querySelector('#name-form');
        nmForm.addEventListener('submit', async e => {
          e.preventDefault();
          const inp = d.querySelector('#nm'), err = d.querySelector('#nm-err'), name = inp.value.trim();
          err.textContent = ''; inp.removeAttribute('aria-invalid');
          if (!name) { err.textContent = 'Enter the name you’d like us to use.'; inp.setAttribute('aria-invalid', 'true'); return inp.focus(); }
          const st = window.ReMindStates.busy(nmForm.querySelector('button'), 'Saving');
          try { const r = await api.patch('/api/me', { name }); onUser?.(r.user); st.done('Saved'); }
          catch (x) { err.textContent = x.message; st.fail(); }
        });
        const pwForm = d.querySelector('#pw-form');
        pwForm?.addEventListener('submit', async e => {
          e.preventDefault();
          const cur = d.querySelector('#pw-cur'), nw = d.querySelector('#pw-new');
          const ec = d.querySelector('#pw-cur-err'), en = d.querySelector('#pw-new-err');
          ec.textContent = en.textContent = ''; cur.removeAttribute('aria-invalid'); nw.removeAttribute('aria-invalid');
          if (!cur.value) { ec.textContent = 'Enter your current password.'; cur.setAttribute('aria-invalid', 'true'); return cur.focus(); }
          if (nw.value.length < 8) { en.textContent = 'Use at least 8 characters.'; nw.setAttribute('aria-invalid', 'true'); return nw.focus(); }
          const st = window.ReMindStates.busy(pwForm.querySelector('button[type="submit"]'), 'Updating');
          try {
            await api.post('/api/me/password', { current: cur.value, new: nw.value });
            cur.value = nw.value = '';
            st.done('Password updated', 2200);
            toast('Other devices signed out.', { icon: 'lock', title: 'Password updated', tone: 'success' });
          } catch (x) {
            st.fail();
            if (x.code === 'wrong_password') { ec.textContent = "That isn't your current password."; cur.setAttribute('aria-invalid', 'true'); cur.focus(); }
            else en.textContent = x.message;
          }
        });
      }
    });
  }

  /* ---------------- Forgot password ---------------- */
  function forgot() {
    return sheet({
      title: 'Forgot your password?', icon: 'lock',
      html: `<p class="muted">Your progress is safe.</p>
        <ol class="steps-list">
          <li>Ask your program coordinator for a temporary password.</li>
          <li>Log in with it.</li>
          <li>Change it in <b>Settings</b>.</li>
        </ol>
        <p class="set-hint">Tip: passwords are case-sensitive. Tap the eye to check.</p>`,
      actions: [{ label: 'Got it', value: true, kind: 'primary' }]
    });
  }

  window.ReMindSettings = { open, forgot, applyTextSize };
})();
