"""ReMind by Her — API server.

Run (development):  python -m uvicorn server.main:app --port 8000
"""
import asyncio
import copy
import csv
import io
import json
import os
import re
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.gzip import GZipMiddleware

from . import config, db, ratelimit, security
from .tracking import Bus, Tracker, covered, refresh_stats, touch_streak

CONTENT = json.loads(config.CONTENT_PATH.read_text(encoding='utf-8'))
VIDEOS = {v['id']: {**v, 'week': wk['n'], 'pos': i + 1}
          for wk in CONTENT['weeks'] for i, v in enumerate(wk['videos'])}
SEQ = [v['id'] for wk in CONTENT['weeks'] for v in wk['videos']]


def public_content() -> dict:
    """Program content for the browser: quiz answers stay on the server."""
    c = copy.deepcopy(CONTENT)
    for wk in c['weeks']:
        for v in wk['videos']:
            v['quiz'] = [{k: q[k] for k in ('id', 'prompt', 'options')} for q in v['quiz']]
    return c


PUBLIC_CONTENT = public_content()

# ---------------------------------------------------------------------------
# Admin rows (one row per learner)
# ---------------------------------------------------------------------------

ROW_SQL = '''
SELECT u.id, u.public_id, u.name, u.email, u.role, u.is_demo, u.created_at, u.last_login_at, u.last_seen_at,
       COALESCE(s.videos_completed,0) videos_completed, COALESCE(s.worksheets_completed,0) worksheets_completed,
       COALESCE(s.quizzes_taken,0) quizzes_taken, COALESCE(s.quiz_correct,0) quiz_correct,
       COALESCE(s.quiz_questions,0) quiz_questions, COALESCE(s.played_seconds,0) played_seconds,
       COALESCE(s.unique_seconds,0) unique_seconds, COALESCE(s.active_seconds,0) active_seconds,
       COALESCE(s.skip_attempts,0) skip_attempts, COALESCE(s.attention_checks,0) attention_checks,
       COALESCE(s.attention_passed,0) attention_passed, COALESCE(s.protection_events,0) protection_events,
       s.current_video, COALESCE(s.streak_days,0) streak_days, s.last_active_at
FROM users u LEFT JOIN user_stats s ON s.user_id = u.id
'''


def admin_rows(user_ids=None):
    if user_ids is not None:
        if not user_ids:
            return []
        rows = db.all(ROW_SQL + f' WHERE u.id IN ({",".join("?" * len(user_ids))})', tuple(user_ids))
    else:
        rows = db.all(ROW_SQL + ' ORDER BY COALESCE(s.last_active_at, u.created_at) DESC')
    for r in rows:
        r['status'] = tracker.status(r['id'], r['last_seen_at'])
        p = tracker.presence.get(r['id'])
        r['now_video'] = p['video_id'] if p and r['status'] in ('watching', 'distracted') else None
        r['active_pct'] = round(100 * r['active_seconds'] / r['played_seconds']) if r['played_seconds'] else None
        r['quiz_pct'] = round(100 * r['quiz_correct'] / r['quiz_questions']) if r['quiz_questions'] else None
        r['progress'] = r['videos_completed'] + r['worksheets_completed']
    return rows


bus = Bus()
tracker = Tracker(bus, admin_rows)


_started = False


def _startup():
    global _started
    if _started:
        return
    _started = True
    db.init(CONTENT)
    _dev_seed()
    _env_account()
    tracker.start()


@asynccontextmanager
async def lifespan(app):
    _startup()
    yield
    await tracker.stop()


app = FastAPI(title='ReMind by Her API', lifespan=lifespan, docs_url='/api/docs', redoc_url=None)
app.add_middleware(GZipMiddleware, minimum_size=800)

# ---------------------------------------------------------------------------
# Middleware: security headers, CSRF guard, request timing
# ---------------------------------------------------------------------------

CSP = ("default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; "
       "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; "
       "script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")


@app.middleware('http')
async def guard(request: Request, call_next):
    _startup()      # serverless hosts may skip ASGI lifespan events: make sure the DB is ready
    # CSRF: state-changing API calls must carry a custom header. Browsers won't send custom headers
    # cross-site without a CORS pre-flight, which this server never grants.
    if request.url.path.startswith('/api/') and request.method in ('POST', 'PUT', 'PATCH', 'DELETE'):
        if request.headers.get('x-remind') != '1':
            return JSONResponse({'error': 'missing_header'}, status_code=403)
    t0 = time.perf_counter()
    resp = await call_next(request)
    resp.headers['Server-Timing'] = f'app;dur={(time.perf_counter() - t0) * 1000:.1f}'
    resp.headers['X-Content-Type-Options'] = 'nosniff'
    resp.headers['X-Frame-Options'] = 'DENY'
    resp.headers['Referrer-Policy'] = 'same-origin'
    resp.headers['Permissions-Policy'] = 'display-capture=(), camera=(), microphone=(), geolocation=()'
    resp.headers['Content-Security-Policy'] = CSP
    path = request.url.path
    if path.startswith('/api/'):
        resp.headers.setdefault('Cache-Control', 'no-store')
    elif path.startswith(('/js/', '/css/')):
        resp.headers['Cache-Control'] = 'no-cache'          # always revalidate (cheap 304 via ETag)
    elif path.startswith('/assets/'):
        resp.headers['Cache-Control'] = 'public, max-age=86400'
    return resp


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------

_session_cache: dict[bytes, tuple[dict, float]] = {}


def _load_session(th: bytes):
    row = db.one('SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id '
                 'WHERE s.token_hash = ? AND s.expires_at > ?', (th, db.now()))
    if row:
        # sliding expiry + "last seen", at most once per cache period
        db.run('UPDATE sessions SET last_seen_at=?, expires_at=? WHERE token_hash=?',
               (db.now(), db.now() + config.SESSION_TTL, th))
        db.run('UPDATE users SET last_seen_at=? WHERE id=?', (db.now(), row['id']))
    return row


async def current_user(request: Request, required=True):
    token = request.cookies.get(config.COOKIE_NAME)
    user = None
    if token:
        th = security.token_hash(token)
        hit = _session_cache.get(th)
        if hit and time.time() - hit[1] < config.SESSION_CACHE_TTL:
            user = hit[0]
        else:
            user = await db.call(_load_session, th)
            if user:
                _session_cache[th] = (user, time.time())
                if len(_session_cache) > 50_000:
                    _session_cache.clear()
        if user:
            user = {**user, '_th': th}
    if required and (not user or user['status'] != 'active'):
        raise HTTPException(401, 'not_signed_in')
    return user


async def admin_user(request: Request):
    u = await current_user(request)
    if u['role'] != 'admin':
        raise HTTPException(403, 'admins_only')
    return u


def limit(rule, key):
    ok, wait = ratelimit.check(rule, key)
    if not ok:
        raise HTTPException(429, detail={'error': 'slow_down', 'retry_after': round(wait, 1)},
                            headers={'Retry-After': str(max(1, int(wait + 0.5)))})


def client_ip(request: Request) -> str:
    if config.TRUST_PROXY:
        fwd = request.headers.get('x-forwarded-for', '').split(',')[0].strip()
        if fwd:
            return fwd
    return request.client.host if request.client else ''


def user_json(u) -> dict:
    return {'id': u['public_id'], 'name': u['name'], 'email': u['email'], 'role': u['role'],
            'flags': json.loads(u['flags'] or '{}'), 'created_at': u['created_at']}


def _set_cookie(resp: Response, token: str):
    resp.set_cookie(config.COOKIE_NAME, token, max_age=config.SESSION_TTL, httponly=True,
                    secure=config.COOKIE_SECURE, samesite='lax', path='/')


def _create_session(user_id, ua, ip) -> str:
    token = security.new_token()
    ts = db.now()
    db.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, user_agent, ip) '
           'VALUES (?,?,?,?,?,?,?)', (security.token_hash(token), user_id, ts, ts + config.SESSION_TTL, ts, ua[:200], ip))
    db.run('UPDATE users SET last_login_at=?, last_seen_at=? WHERE id=?', (ts, ts, user_id))
    return token


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------

EMAIL_RE = re.compile(r'^[^\s@]+@[^\s@]+\.[^\s@]+$')


class SignUp(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    email: str = Field(max_length=200)
    password: str = Field(min_length=8, max_length=200)


class Login(BaseModel):
    email: str = Field(max_length=200)
    password: str = Field(max_length=200)


def _signup(body: SignUp, ua, ip):
    email = body.email.strip().lower()
    if db.one('SELECT 1 FROM users WHERE email = ?', (email,)):
        return None
    uid = db.run('INSERT INTO users (public_id, email, name, password_hash, created_at) VALUES (?,?,?,?,?)',
                 (security.public_id(), email, body.name.strip(), security.hash_password(body.password), db.now()))
    with db.tx() as c:
        refresh_stats(c, uid)
    db.audit(uid, 'signup', ip=ip)
    token = _create_session(uid, ua, ip)
    return db.one('SELECT * FROM users WHERE id=?', (uid,)), token


@app.post('/api/auth/signup')
async def signup(body: SignUp, request: Request):
    ip = client_ip(request)
    limit('auth_ip', ip)
    if not EMAIL_RE.match(body.email.strip()):
        raise HTTPException(422, 'invalid_email')
    res = await db.call(_signup, body, request.headers.get('user-agent', ''), ip)
    if not res:
        raise HTTPException(409, 'email_taken')
    user, token = res
    resp = JSONResponse({'user': user_json(user)})
    _set_cookie(resp, token)
    return resp


def _login(body: Login, ua, ip):
    u = db.one('SELECT * FROM users WHERE email = ?', (body.email.strip().lower(),))
    ok = security.verify_password(body.password, u['password_hash'] if u else security.DUMMY_HASH)
    if not u or not ok or u['status'] != 'active':
        db.audit(u['id'] if u else None, 'login_failed', {'email': body.email[:80]}, ip)
        return None
    db.audit(u['id'], 'login', ip=ip)
    return u, _create_session(u['id'], ua, ip)


@app.post('/api/auth/login')
async def login(body: Login, request: Request):
    ip = client_ip(request)
    limit('auth_ip', ip)
    limit('auth_email', body.email.strip().lower())
    res = await db.call(_login, body, request.headers.get('user-agent', ''), ip)
    if not res:
        raise HTTPException(401, 'wrong_credentials')
    user, token = res
    resp = JSONResponse({'user': user_json(user)})
    _set_cookie(resp, token)
    return resp


@app.post('/api/auth/logout')
async def logout(request: Request):
    token = request.cookies.get(config.COOKIE_NAME)
    if token:
        th = security.token_hash(token)
        _session_cache.pop(th, None)
        await db.call(db.run, 'DELETE FROM sessions WHERE token_hash=?', (th,))
    resp = JSONResponse({'ok': True})
    resp.delete_cookie(config.COOKIE_NAME, path='/')
    return resp


def _guest(ua, ip):
    pid = security.public_id()
    uid = db.run('INSERT INTO users (public_id, email, name, password_hash, created_at) VALUES (?,?,?,?,?)',
                 (pid, f'guest-{pid}@guest.remind', 'Guest', security.hash_password(security.new_token()), db.now()))
    with db.tx() as c:
        refresh_stats(c, uid)
    db.audit(uid, 'guest', ip=ip)
    return db.one('SELECT * FROM users WHERE id=?', (uid,)), _create_session(uid, ua, ip)


@app.get('/api/me')
async def me(request: Request, response: Response):
    u = await current_user(request, required=False)
    if u and u['status'] != 'active':
        u = None
    if not u and config.OPEN_ACCESS:
        ip = client_ip(request)
        limit('guest_ip', ip)
        u, token = await db.call(_guest, request.headers.get('user-agent', '')[:200], ip)
        _set_cookie(response, token)
    return {'user': user_json(u) if u else None, 'open': config.OPEN_ACCESS}


class Flags(BaseModel):
    flags: dict[str, bool]


FLAG_RE = re.compile(r'^[a-z0-9_.-]{1,40}$')


def _set_flags(uid, flags):
    row = db.one('SELECT flags FROM users WHERE id=?', (uid,))
    cur = json.loads(row['flags'] or '{}')
    for k, v in flags.items():
        if FLAG_RE.match(k):
            cur[k] = bool(v)
    cur = dict(list(cur.items())[-150:])
    db.run('UPDATE users SET flags=? WHERE id=?', (json.dumps(cur), uid))
    return cur


@app.patch('/api/me/flags')
async def set_flags(body: Flags, request: Request):
    u = await current_user(request)
    cur = await db.call(_set_flags, u['id'], body.flags)
    for k, (cu, t) in list(_session_cache.items()):
        if cu['id'] == u['id']:
            _session_cache[k] = ({**cu, 'flags': json.dumps(cur)}, t)
    return {'flags': cur}


class Profile(BaseModel):
    name: str = Field(min_length=1, max_length=60)


@app.patch('/api/me')
async def update_me(body: Profile, request: Request):
    u = await current_user(request)
    name = body.name.strip()
    if not name:
        raise HTTPException(422, 'name_required')
    await db.call(db.run, 'UPDATE users SET name=? WHERE id=?', (name, u['id']))
    for k, (cu, t) in list(_session_cache.items()):
        if cu['id'] == u['id']:
            _session_cache[k] = ({**cu, 'name': name}, t)
    return {'user': user_json({**u, 'name': name})}


class PasswordChange(BaseModel):
    current: str = Field(max_length=200)
    new: str = Field(min_length=8, max_length=200)


def _change_password(uid, current, new, keep_hash, ip):
    row = db.one('SELECT password_hash FROM users WHERE id=?', (uid,))
    if not row or not security.verify_password(current, row['password_hash']):
        db.audit(uid, 'password_change_failed', ip=ip)
        return False
    db.run('UPDATE users SET password_hash=? WHERE id=?', (security.hash_password(new), uid))
    # sign out every other device; keep this one
    db.run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', (uid, keep_hash))
    db.audit(uid, 'password_changed', ip=ip)
    return True


@app.post('/api/me/password')
async def change_password(body: PasswordChange, request: Request):
    u = await current_user(request)
    ip = client_ip(request)
    limit('auth_ip', ip)
    keep = security.token_hash(request.cookies.get(config.COOKIE_NAME, ''))
    ok = await db.call(_change_password, u['id'], body.current, body.new, keep, ip)
    if not ok:
        raise HTTPException(403, 'wrong_password')
    for k, (cu, t) in list(_session_cache.items()):
        if cu['id'] == u['id'] and k != keep:
            _session_cache.pop(k, None)
    return {'ok': True}


# ---------------------------------------------------------------------------
# Program + progress
# ---------------------------------------------------------------------------

@app.get('/api/program')
async def program(request: Request):
    await current_user(request)
    return PUBLIC_CONTENT


def _progress(uid):
    vids = {r['video_id']: r for r in db.all(
        'SELECT video_id, position, max_position, unique_seconds, played_seconds, active_seconds, completed_at '
        'FROM video_progress WHERE user_id=?', (uid,))}
    ws = {str(r['week']): {'answers': json.loads(r['answers']), 'done': bool(r['completed_at'])}
          for r in db.all('SELECT week, answers, completed_at FROM worksheet_progress WHERE user_id=?', (uid,))}
    qz = {}
    for r in db.all('SELECT video_id, MAX(score) best, MAX(total) total, COUNT(*) attempts FROM quiz_attempts '
                    'WHERE user_id=? GROUP BY video_id', (uid,)):
        qz[r['video_id']] = {'best': r['best'], 'total': r['total'], 'attempts': r['attempts']}
    stats = db.one('SELECT * FROM user_stats WHERE user_id=?', (uid,)) or {}
    return {
        'videos': {k: {'pos': round(v['position'], 1), 'max': round(v['max_position'], 1),
                       'watched': round(v['unique_seconds'], 1), 'done': bool(v['completed_at'])} for k, v in vids.items()},
        'worksheets': ws, 'quizzes': qz,
        'stats': {k: stats.get(k) for k in ('streak_days', 'played_seconds', 'active_seconds', 'videos_completed',
                                            'quizzes_taken', 'quiz_correct', 'quiz_questions')},
    }


@app.get('/api/progress')
async def progress(request: Request):
    u = await current_user(request)
    limit('api', u['public_id'])
    return await db.call(_progress, u['id'])


def _is_unlocked(uid, vid) -> bool:
    i = SEQ.index(vid)
    if i == 0:
        return True
    r = db.one('SELECT completed_at FROM video_progress WHERE user_id=? AND video_id=?', (uid, SEQ[i - 1]))
    return bool(r and r['completed_at'])


# ---------------------------------------------------------------------------
# Playback
# ---------------------------------------------------------------------------

@app.post('/api/videos/{vid}/play')
async def play(vid: str, request: Request):
    u = await current_user(request)
    limit('play', u['public_id'])
    if vid not in VIDEOS:
        raise HTTPException(404, 'no_such_video')
    if not await db.call(_is_unlocked, u['id'], vid):
        raise HTTPException(403, 'locked')
    prog = await db.call(db.one, 'SELECT * FROM video_progress WHERE user_id=? AND video_id=?', (u['id'], vid))
    v = VIDEOS[vid]
    ps = tracker.open(u['id'], vid, v['duration'], prog)
    exp = int(time.time() + v['duration'] * 1.5 + config.MEDIA_URL_SLACK)
    fp = u['_th'].hex()[:16]
    sig = security.sign_media(vid, u['public_id'], exp, fp)
    return {
        'play_session': ps.id,
        'src': f'/media/{vid}.mp4?u={u["public_id"]}&e={exp}&s={sig}',
        'expires_at': exp,
        'duration': v['duration'],
        'resume_at': ps.position if not ps.completed else 0,
        'max_position': ps.max_pos,
        'completed': ps.completed,
        'coverage': covered(ps.intervals),
        'watermark': f'{u["name"]} · {u["email"]} · {u["public_id"]}',
        'heartbeat_s': config.HEARTBEAT_SECONDS,
        'max_rate': config.MAX_PLAYBACK_RATE,
        # captions: drop a WebVTT file next to the video (media/w1v1.vtt) and the CC button appears
        'captions': f'/media/{vid}.vtt' if (config.MEDIA_DIR / f'{vid}.vtt').exists() else None,
    }


class Beats(BaseModel):
    play_session: str
    beats: list[dict] = Field(max_length=30)


@app.post('/api/heartbeat')
async def heartbeat(body: Beats, request: Request):
    u = await current_user(request)
    ps = tracker.sessions.get(body.play_session)
    if not ps or ps.user_id != u['id']:
        raise HTTPException(410, 'play_session_expired')   # client re-opens via /play
    limit('beat', ps.id)
    result = tracker.beat(ps, body.beats)
    if result['just_completed']:
        await tracker.complete(ps)
        i = SEQ.index(ps.video_id)
        result['next_video'] = SEQ[i + 1] if i + 1 < len(SEQ) else None
    return result


class Event(BaseModel):
    kind: str = Field(max_length=40)
    video_id: str | None = None
    detail: dict | None = None


PROTECTION = {'printscreen', 'devtools', 'capture_blocked', 'copy_blocked', 'contextmenu'}
ALLOWED_EVENTS = PROTECTION | {'attention_shown', 'attention_passed', 'confused', 'help_opened', 'tour_done', 'tour_skipped',
                                'text_size', 'reminder_ics', 'worksheet_print'}


def _event(uid, ev: Event, ip):
    db.audit(uid, ev.kind, {'video_id': ev.video_id, **(ev.detail or {})}, ip)
    col = {'attention_shown': 'attention_checks', 'attention_passed': 'attention_passed'}.get(ev.kind)
    if ev.kind in PROTECTION:
        col = 'protection_events'
    if col:
        db.run(f'UPDATE user_stats SET {col} = {col} + 1 WHERE user_id=?', (uid,))


@app.post('/api/events')
async def event(body: Event, request: Request):
    u = await current_user(request)
    limit('api', u['public_id'])
    if body.kind not in ALLOWED_EVENTS:
        raise HTTPException(422, 'unknown_event')
    await db.call(_event, u['id'], body, client_ip(request))
    tracker.dirty_users.add(u['id'])
    return {'ok': True}


# ---------------------------------------------------------------------------
# Quizzes and worksheets
# ---------------------------------------------------------------------------

class QuizAnswers(BaseModel):
    answers: list[int] = Field(max_length=10)
    duration_ms: int | None = None


def _quiz(uid, vid, body: QuizAnswers):
    r = db.one('SELECT completed_at FROM video_progress WHERE user_id=? AND video_id=?', (uid, vid))
    if not (r and r['completed_at']):
        return None
    qs = VIDEOS[vid]['quiz']
    results = []
    for i, q in enumerate(qs):
        chosen = body.answers[i] if i < len(body.answers) else -1
        results.append({'id': q['id'], 'chosen': chosen, 'correct': chosen == q['answer'],
                        'answer': q['answer'], 'why': q['why']})
    score = sum(r['correct'] for r in results)
    with db.tx() as c:
        c.execute('INSERT INTO quiz_attempts (user_id, video_id, answers, score, total, duration_ms, created_at) '
                  'VALUES (?,?,?,?,?,?,?)', (uid, vid, json.dumps(body.answers), score, len(qs), body.duration_ms, db.now()))
        refresh_stats(c, uid, active=True)
    return {'score': score, 'total': len(qs), 'results': results}


@app.post('/api/quizzes/{vid}')
async def quiz(vid: str, body: QuizAnswers, request: Request):
    u = await current_user(request)
    limit('api', u['public_id'])
    if vid not in VIDEOS:
        raise HTTPException(404, 'no_such_video')
    res = await db.call(_quiz, u['id'], vid, body)
    if res is None:
        raise HTTPException(409, 'finish_video_first')
    tracker.dirty_users.add(u['id'])
    return res


class WorksheetSave(BaseModel):
    answers: dict[str, str]


def _ws_save(uid, week, answers, complete=False):
    clean = {k: v[:4000] for k, v in list(answers.items())[:20]}
    ts = db.now()
    with db.tx() as c:
        c.execute('INSERT INTO worksheet_progress (user_id, week, answers, completed_at, updated_at) VALUES (?,?,?,?,?) '
                  'ON CONFLICT(user_id, week) DO UPDATE SET answers=excluded.answers, '
                  'completed_at=COALESCE(completed_at, excluded.completed_at), updated_at=excluded.updated_at',
                  (uid, week, json.dumps(clean), ts if complete else None, ts))
        refresh_stats(c, uid, active=True)


@app.put('/api/worksheets/{week}')
async def worksheet_save(week: int, body: WorksheetSave, request: Request):
    u = await current_user(request)
    limit('api', u['public_id'])
    if not 1 <= week <= len(CONTENT['weeks']):
        raise HTTPException(404)
    await db.call(_ws_save, u['id'], week, body.answers)
    tracker.dirty_users.add(u['id'])
    return {'ok': True}


@app.post('/api/worksheets/{week}/complete')
async def worksheet_complete(week: int, body: WorksheetSave, request: Request):
    u = await current_user(request)
    limit('api', u['public_id'])
    if not 1 <= week <= len(CONTENT['weeks']):
        raise HTTPException(404)
    await db.call(_ws_save, u['id'], week, body.answers, True)
    tracker.dirty_users.add(u['id'])
    return {'ok': True}


# ---------------------------------------------------------------------------
# Media: signed, session-bound, range-capable, never cached by shared caches
# ---------------------------------------------------------------------------

class MediaResponse(FileResponse):
    chunk_size = 512 * 1024      # fewer, larger reads: ~8x less per-chunk overhead than the 64 KB default


@app.get('/media/{vid}.mp4')
async def media(vid: str, request: Request, u: str = '', e: int = 0, s: str = ''):
    user = await current_user(request, required=False)
    if (not user or vid not in VIDEOS or e < time.time() or user['public_id'] != u
            or not security.verify_media(vid, u, e, user['_th'].hex()[:16], s)):
        raise HTTPException(403, 'media_forbidden')
    path = config.MEDIA_DIR / f'{vid}.mp4'
    if not path.exists():
        raise HTTPException(404)
    # Starlette's FileResponse answers Range requests (206) so the player can seek without
    # downloading the whole file.
    return MediaResponse(path, media_type='video/mp4', headers={
        'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline', 'Accept-Ranges': 'bytes'})


@app.get('/media/{vid}.vtt')
async def captions(vid: str, request: Request):
    u = await current_user(request)
    path = config.MEDIA_DIR / f'{vid}.vtt'
    if vid not in VIDEOS or not path.exists() or not await db.call(_is_unlocked, u['id'], vid):
        raise HTTPException(404)
    return FileResponse(path, media_type='text/vtt', headers={'Cache-Control': 'private, max-age=300'})


# ---------------------------------------------------------------------------
# Admin
# ---------------------------------------------------------------------------

@app.get('/api/admin/users')
async def admin_list(request: Request):
    await admin_user(request)
    rows = await db.call(admin_rows)
    totals = {
        'learners': sum(1 for r in rows if r['role'] == 'member'),
        'watching_now': sum(1 for r in rows if r['status'] in ('watching', 'distracted')),
        'online': sum(1 for r in rows if r['status'] != 'offline'),
        'watch_hours': round(sum(r['played_seconds'] for r in rows) / 3600, 2),
        'active_pct': (round(100 * sum(r['active_seconds'] for r in rows) / max(1, sum(r['played_seconds'] for r in rows)))
                       if any(r['played_seconds'] for r in rows) else None),
        'quiz_pct': (round(100 * sum(r['quiz_correct'] for r in rows) / max(1, sum(r['quiz_questions'] for r in rows)))
                     if any(r['quiz_questions'] for r in rows) else None),
    }
    return {'users': rows, 'totals': totals, 'server': tracker.metrics}


def _user_detail(pid):
    u = db.one('SELECT id FROM users WHERE public_id=?', (pid,))
    if not u:
        return None
    uid = u['id']
    row = admin_rows([uid])[0]
    videos = db.all('SELECT v.id, v.week, v.position, v.title, v.duration, p.unique_seconds, p.played_seconds, '
                    'p.active_seconds, p.skip_attempts, p.completed_at, p.updated_at, '
                    '(SELECT MAX(score) FROM quiz_attempts q WHERE q.user_id=? AND q.video_id=v.id) quiz_best, '
                    '(SELECT COUNT(*) FROM quiz_attempts q WHERE q.user_id=? AND q.video_id=v.id) quiz_attempts '
                    'FROM videos v LEFT JOIN video_progress p ON p.video_id=v.id AND p.user_id=? ORDER BY v.seq',
                    (uid, uid, uid))
    events = db.all('SELECT kind, detail, ts FROM audit_log WHERE user_id=? ORDER BY id DESC LIMIT 25', (uid,))
    worksheets = db.all('SELECT week, completed_at, updated_at FROM worksheet_progress WHERE user_id=? ORDER BY week', (uid,))
    return {'user': row, 'videos': videos, 'events': events, 'worksheets': worksheets}


@app.get('/api/admin/users/{pid}')
async def admin_detail(pid: str, request: Request):
    await admin_user(request)
    d = await db.call(_user_detail, pid)
    if not d:
        raise HTTPException(404)
    return d


@app.get('/api/admin/stream')
async def admin_stream(request: Request):
    """Server-Sent Events: pushes a learner's row whenever it changes (coalesced to 1/s by the tracker)."""
    await admin_user(request)
    q = bus.subscribe()

    async def gen():
        try:
            yield 'retry: 3000\n\n'
            while True:
                if await request.is_disconnected():
                    break
                try:
                    msg = await asyncio.wait_for(q.get(), timeout=15)
                    yield f'data: {json.dumps(msg)}\n\n'
                except asyncio.TimeoutError:
                    yield ': keep-alive\n\n'
        finally:
            bus.unsubscribe(q)

    return StreamingResponse(gen(), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'})


@app.get('/api/admin/export.csv')
async def admin_export(request: Request):
    await admin_user(request)
    rows = await db.call(admin_rows)
    cols = ['name', 'email', 'status', 'videos_completed', 'worksheets_completed', 'quizzes_taken', 'quiz_pct',
            'played_seconds', 'unique_seconds', 'active_seconds', 'active_pct', 'skip_attempts', 'attention_checks',
            'attention_passed', 'protection_events', 'streak_days', 'current_video', 'last_active_at', 'created_at']
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=cols, extrasaction='ignore')
    w.writeheader()
    w.writerows(rows)
    return Response(buf.getvalue(), media_type='text/csv',
                    headers={'Content-Disposition': 'attachment; filename="remind-learners.csv"'})


@app.get('/api/health')
async def health():
    return {'ok': True, 'play_sessions': len(tracker.sessions), 'queued_events': len(tracker.events), **tracker.metrics}


# ---------------------------------------------------------------------------
# Static front end (only these folders are public; media, data and server code are not)
# ---------------------------------------------------------------------------

for folder in ('css', 'js', 'assets'):
    app.mount(f'/{folder}', StaticFiles(directory=config.ROOT / folder), name=folder)


@app.get('/')
async def index():
    return FileResponse(config.ROOT / 'index.html', headers={'Cache-Control': 'no-cache'})


# ---------------------------------------------------------------------------
# Development seed: an admin account whose credentials live in server/dev_seed.json
# ---------------------------------------------------------------------------

def _env_account():
    """One login from environment variables (REMIND_LOGIN_EMAIL / REMIND_LOGIN_PASSWORD), created or
    re-synced on every start. Keeps the password out of the repo, and on hosts that wipe the database
    (Vercel /tmp) the account comes straight back. REMIND_LOGIN_ROLE: admin (default) or learner."""
    email = os.getenv('REMIND_LOGIN_EMAIL', '').strip().lower()
    pw = os.getenv('REMIND_LOGIN_PASSWORD', '')
    if not email or len(pw) < 8:
        return
    role = 'member' if os.getenv('REMIND_LOGIN_ROLE') in ('learner', 'member') else 'admin'
    u = db.one('SELECT id, password_hash, role FROM users WHERE email=?', (email,))
    if not u:
        uid = db.run('INSERT INTO users (public_id, email, name, password_hash, role, created_at) VALUES (?,?,?,?,?,?)',
                     (security.public_id(), email, os.getenv('REMIND_LOGIN_NAME', 'Mystree'),
                      security.hash_password(pw), role, db.now()))
        with db.tx() as c:
            refresh_stats(c, uid)
    elif not security.verify_password(pw, u['password_hash']) or u['role'] != role:
        db.run('UPDATE users SET password_hash=?, role=? WHERE id=?', (security.hash_password(pw), role, u['id']))


def _dev_seed():
    if config.ENV != 'dev':
        return
    f = config.ROOT / 'server' / 'dev_seed.json'
    if not f.exists():
        return
    seed = json.loads(f.read_text())
    a = seed.get('admin')
    if a and not db.one('SELECT 1 FROM users WHERE email=?', (a['email'].lower(),)):
        uid = db.run('INSERT INTO users (public_id, email, name, password_hash, role, created_at) VALUES (?,?,?,?,?,?)',
                     (security.public_id(), a['email'].lower(), a.get('name', 'Admin'),
                      security.hash_password(a['password']), 'admin', db.now()))
        with db.tx() as c:
            refresh_stats(c, uid)
