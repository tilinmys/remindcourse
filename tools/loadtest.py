"""Load test: many learners watching at the same time.

Starts its own server on a throwaway database, then each simulated viewer:
  signs up -> loads program + progress -> starts a video -> streams it in 512 KB range requests
  -> sends heartbeats -> loads progress again.

Usage:
  python tools/loadtest.py                  # 20 viewers, real 10 s heartbeats, then 200 viewers at 1 s (= ~2,000 real)
  python tools/loadtest.py 50 2 30          # viewers, heartbeat seconds, duration seconds
"""
import asyncio
import os
import pathlib
import random
import socket
import statistics
import subprocess
import sys
import tempfile
import time

import httpx

ROOT = pathlib.Path(__file__).resolve().parents[1]
H = {'x-remind': '1'}
ORDER = ['signup', 'program', 'progress', 'play', 'media', 'heartbeat']


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


class Stats:
    def __init__(self):
        self.lat: dict[str, list[float]] = {}
        self.errors: dict[str, int] = {}
        self.bytes = 0

    def add(self, name, ms, ok):
        self.lat.setdefault(name, []).append(ms)
        if not ok:
            self.errors[name] = self.errors.get(name, 0) + 1

    def report(self, title, wall):
        print(f'\n=== {title} ===')
        print(f'{"endpoint":<14}{"requests":>9}{"errors":>8}{"p50 ms":>9}{"p95 ms":>9}{"p99 ms":>9}{"max ms":>9}')
        total = 0
        for k, v in sorted(self.lat.items(), key=lambda kv: ORDER.index(kv[0])):
            v = sorted(v); total += len(v)
            q = lambda p: v[min(len(v) - 1, int(p * len(v)))]
            print(f'{k:<14}{len(v):>9}{self.errors.get(k, 0):>8}{statistics.median(v):>9.1f}{q(.95):>9.1f}{q(.99):>9.1f}{v[-1]:>9.1f}')
        print(f'total {total} requests in {wall:.1f}s = {total / wall:.0f} req/s, {self.bytes / 1e6:.1f} MB video streamed, '
              f'errors {sum(self.errors.values())}')


async def timed(stats, name, coro):
    t = time.perf_counter()
    try:
        r = await coro
        ok = r.status_code < 400
    except Exception:
        r, ok = None, False
    stats.add(name, (time.perf_counter() - t) * 1000, ok)
    return r


async def viewer(i, base, stats, hb, duration, start_gate):
    # each viewer arrives through the (simulated) load balancer from its own address
    hdr = {'x-forwarded-for': f'10.{i // 65536 % 256}.{i // 256 % 256}.{i % 256}'}
    async with httpx.AsyncClient(base_url=base, timeout=30, headers=hdr) as c:
        await start_gate.wait()
        await asyncio.sleep(random.random() * 2)  # people don't all press play in the same millisecond
        await timed(stats, 'signup', c.post('/api/auth/signup', headers=H,
                                            json={'name': f'Load {i}', 'email': f'load{i}-{random.random():.6f}@test.io', 'password': 'loadtest-password'}))
        await asyncio.gather(timed(stats, 'program', c.get('/api/program')), timed(stats, 'progress', c.get('/api/progress')))
        r = await timed(stats, 'play', c.post('/api/videos/w1v1/play', headers=H))
        if not r or r.status_code != 200:
            return
        p = r.json()
        # stream the file the way a browser does: sequential range requests
        size_r = await timed(stats, 'media', c.get(p['src'], headers={'Range': 'bytes=0-524287'}))
        if size_r is not None:
            stats.bytes += len(size_r.content)
            total = int(size_r.headers.get('content-range', '0-0/0').split('/')[-1] or 0)
        else:
            total = 0
        pos, off, t_end = 0.0, 524288, time.time() + duration
        while time.time() < t_end:
            await asyncio.sleep(hb)
            if off < total:
                m = await timed(stats, 'media', c.get(p['src'], headers={'Range': f'bytes={off}-{off + 524287}'}))
                if m is not None:
                    stats.bytes += len(m.content)
                off += 524288
            nxt = min(p['duration'], pos + hb)
            await timed(stats, 'heartbeat', c.post('/api/heartbeat', headers=H, json={'play_session': p['play_session'], 'beats': [
                {'kind': 'beat', 'from': pos, 'to': nxt, 'pos': nxt, 'playing': True, 'visible': True, 'focused': True, 'idle_ms': 2000, 'rate': 1}]}))
            pos = nxt if nxt < p['duration'] else 0.0
        await timed(stats, 'progress', c.get('/api/progress'))


async def scenario(base, n, hb, duration, title):
    stats = Stats()
    gate = asyncio.Event()
    tasks = [asyncio.create_task(viewer(i, base, stats, hb, duration, gate)) for i in range(n)]
    t0 = time.perf_counter(); gate.set()
    await asyncio.gather(*tasks)
    stats.report(title, time.perf_counter() - t0)
    async with httpx.AsyncClient(base_url=base) as c:
        h = (await c.get('/api/health')).json()
    print(f'server: {h["flushes"]} batched flushes wrote {h["flushed_events"]} events '
          f'(last flush {h["last_flush_ms"]} ms), rejected spans {h["rejected_spans"]}')


async def main():
    args = [float(a) for a in sys.argv[1:]]
    port = free_port()
    env = {**os.environ, 'REMIND_DB': os.path.join(tempfile.mkdtemp(), 'load.db'), 'REMIND_ENV': 'dev', 'REMIND_TRUST_PROXY': '1'}  # dev: plain-HTTP cookies
    srv = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'server.main:app', '--port', str(port), '--log-level', 'warning'],
                           cwd=ROOT, env=env)
    base = f'http://127.0.0.1:{port}'
    try:
        for _ in range(100):
            try:
                httpx.get(base + '/api/health', timeout=1); break
            except Exception:
                time.sleep(0.1)
        if args:
            n, hb, dur = int(args[0]), args[1], args[2]
            await scenario(base, n, hb, dur, f'{n} viewers, heartbeat every {hb:g}s, {dur:g}s')
        else:
            await scenario(base, 20, 10, 40, '20 viewers at once (real cadence: heartbeat every 10 s)')
            await scenario(base, 200, 1, 30, '200 viewers, heartbeat every 1 s (load of ~2,000 real viewers)')
    finally:
        srv.terminate()


if __name__ == '__main__':
    asyncio.run(main())
