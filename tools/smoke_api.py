"""End-to-end API smoke test against a throwaway database.  python tools/smoke_api.py"""
import os, sys, tempfile, time, json, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
os.environ['REMIND_DB'] = os.path.join(tempfile.mkdtemp(), 'smoke.db')
from fastapi.testclient import TestClient
from server import main, tracking
H = {'x-remind': '1'}

with TestClient(main.app) as c:
    assert c.get('/api/me').json()['user'] is None
    assert c.post('/api/auth/signup', json={'name': 'A', 'email': 'a@x.io', 'password': 'longpassword'}).status_code == 403  # CSRF
    r = c.post('/api/auth/signup', headers=H, json={'name': 'Asha', 'email': 'asha@x.io', 'password': 'longpassword'})
    assert r.status_code == 200, r.text
    assert c.post('/api/auth/signup', headers=H, json={'name': 'A', 'email': 'ASHA@x.io', 'password': 'longpassword'}).status_code == 409
    assert c.get('/api/me').json()['user']['name'] == 'Asha'
    prog = c.get('/api/program').json()
    assert 'answer' not in prog['weeks'][0]['videos'][0]['quiz'][0], 'quiz answers leaked'
    assert c.post('/api/videos/w1v2/play', headers=H).status_code == 403          # locked
    p = c.post('/api/videos/w1v1/play', headers=H).json()
    dur = p['duration']
    # media: signed URL works, tampered fails, range works
    m = c.get(p['src'], headers={'Range': 'bytes=0-99'})
    assert m.status_code == 206 and len(m.content) == 100, m.status_code
    assert c.get(p['src'].replace('&s=', '&s=x')).status_code == 403
    # skipping ahead is allowed: counted, but the skipped part isn't credited as watched
    ps = main.tracker.sessions[p['play_session']]
    r = c.post('/api/heartbeat', headers=H, json={'play_session': p['play_session'], 'beats': [
        {'kind': 'skip', 'from': 0, 'to': 40, 'pos': 40}]}).json()
    assert r['max_position'] == 40 and r['coverage'] == 0 and ps.d_skips == 1 and not r['completed'], r
    # fast-forward: claim 30s of play after ~0s wall time -> clamped
    r = c.post('/api/heartbeat', headers=H, json={'play_session': p['play_session'], 'beats': [
        {'kind': 'beat', 'from': 0, 'to': 30, 'pos': 30, 'playing': True}]}).json()
    assert r['coverage'] < 8, r
    # simulate honest viewing by back-dating the server clock for each beat
    t, done = r['coverage'], None
    while t < dur:
        ps.last_ts -= 10.5
        nt = min(dur, t + 10)
        r = c.post('/api/heartbeat', headers=H, json={'play_session': p['play_session'], 'beats': [
            {'kind': 'beat', 'from': t, 'to': nt, 'pos': nt, 'playing': True, 'visible': True, 'focused': True, 'idle_ms': 1000}]}).json()
        t = nt
        if r.get('just_completed'):
            done = r
    assert done and done['next_video'] == 'w1v2', r
    # video 2: skip straight to the end -> completes and unlocks the next video; coverage stays honest
    p2 = c.post('/api/videos/w1v2/play', headers=H).json()
    d2 = p2['duration']
    r = c.post('/api/heartbeat', headers=H, json={'play_session': p2['play_session'], 'beats': [
        {'kind': 'skip', 'from': 0, 'to': d2 - 2, 'pos': d2 - 2},
        {'kind': 'ended', 'from': d2 - 2, 'to': d2, 'pos': d2, 'playing': False}]}).json()
    assert r['just_completed'] and r['next_video'] == 'w2v1' and r['coverage'] <= 2, r
    assert c.post('/api/videos/w2v1/play', headers=H).status_code == 200
    q = c.post('/api/quizzes/w1v1', headers=H, json={'answers': [0, 0]}).json()
    assert q['total'] == 2 and 'why' in q['results'][0]
    assert c.post('/api/quizzes/w2v2', headers=H, json={'answers': [0, 0]}).status_code == 409
    assert c.put('/api/worksheets/1', headers=H, json={'answers': {'p1': 'hello'}}).status_code == 200
    assert c.post('/api/worksheets/1/complete', headers=H, json={'answers': {'p1': 'hello'}}).status_code == 200
    import asyncio
    time.sleep(1.3)
    pr = c.get('/api/progress').json()
    assert pr['videos']['w1v1']['done'] and pr['worksheets']['1']['done'] and pr['quizzes']['w1v1']['attempts'] == 1, pr
    st = pr['stats']
    print('stats', st)
    assert c.get('/api/admin/users').status_code == 403
    # static exposure
    for bad in ('/server/main.py', '/data/remind.db', '/media/w1v1.mp4', '/server/dev_seed.json'):
        assert c.get(bad).status_code in (403, 404), bad
    assert c.get('/js/app.js').status_code == 200 and c.get('/').status_code == 200
    # rate limit on login
    codes = [c.post('/api/auth/login', headers=H, json={'email': 'nobody@x.io', 'password': 'wrongwrong'}).status_code for _ in range(12)]
    assert 429 in codes, codes
    # admin
    # settings: name + password change; captions absent unless a .vtt file exists
    main.ratelimit.limiter._b.clear()
    assert c.patch('/api/me', headers=H, json={'name': '  Asha K '}).json()['user']['name'] == 'Asha K'
    assert c.patch('/api/me', headers=H, json={'name': '   '}).status_code == 422
    assert c.post('/api/me/password', headers=H, json={'current': 'nope', 'new': 'newpassword1'}).status_code == 403
    assert c.post('/api/me/password', headers=H, json={'current': 'longpassword', 'new': 'short'}).status_code == 422
    assert c.post('/api/me/password', headers=H, json={'current': 'longpassword', 'new': 'newpassword1'}).json()['ok']
    assert c.get('/api/me').json()['user']['name'] == 'Asha K'          # this device stays signed in
    assert c.post('/api/videos/w1v1/play', headers=H).json()['captions'] is None
    assert c.get('/media/w1v1.vtt').status_code == 404
    c.cookies.clear(); main.ratelimit.limiter._b.clear()
    assert c.post('/api/auth/login', headers=H, json={'email': 'asha@x.io', 'password': 'longpassword'}).status_code == 401
    assert c.post('/api/auth/login', headers=H, json={'email': 'asha@x.io', 'password': 'newpassword1'}).status_code == 200
    seed = json.loads(pathlib.Path('server/dev_seed.json').read_text())['admin']
    c.cookies.clear()
    main.ratelimit.limiter._b.clear()
    assert c.post('/api/auth/login', headers=H, json={'email': seed['email'], 'password': seed['password']}).status_code == 200
    a = c.get('/api/admin/users').json()
    row = [u for u in a['users'] if u['email'] == 'asha@x.io'][0]
    print('admin row', {k: row[k] for k in ('status', 'videos_completed', 'worksheets_completed', 'quizzes_taken', 'quiz_pct', 'played_seconds', 'active_pct', 'skip_attempts')})
    d = c.get(f"/api/admin/users/{row['public_id']}").json()
    assert d['videos'][0]['completed_at']
    assert c.get('/api/admin/export.csv').text.startswith('name,email')
    print('server metrics', a['server'])
print('ALL SMOKE TESTS PASSED')
