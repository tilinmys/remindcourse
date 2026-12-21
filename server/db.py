"""SQLite access layer.

* WAL journal: readers never block the writer and vice versa (https://www.sqlite.org/wal.html).
* One connection per thread (FastAPI runs blocking work in a thread pool).
* Hot-path writes (heartbeats) are never done per request: the tracker batches them into one
  transaction per second, which is the documented way to get high write throughput from SQLite.
"""
import contextlib
import json
import sqlite3
import threading
import time

from starlette.concurrency import run_in_threadpool

from . import config

_local = threading.local()


def conn() -> sqlite3.Connection:
    c = getattr(_local, 'conn', None)
    if c is None:
        c = sqlite3.connect(config.DB_PATH, timeout=10, isolation_level=None, check_same_thread=False)
        c.row_factory = sqlite3.Row
        for pragma in (
            'journal_mode=WAL',      # concurrent readers + one writer
            'synchronous=NORMAL',    # safe with WAL, far fewer fsyncs
            'foreign_keys=ON',
            'busy_timeout=5000',     # wait for the write lock instead of failing
            'temp_store=MEMORY',
            'cache_size=-32000',     # ~32 MB page cache per connection
        ):
            c.execute(f'PRAGMA {pragma}')
        _local.conn = c
    return c


def all(sql, args=()):
    return [dict(r) for r in conn().execute(sql, args).fetchall()]


def one(sql, args=()):
    r = conn().execute(sql, args).fetchone()
    return dict(r) if r else None


def run(sql, args=()):
    cur = conn().execute(sql, args)
    return cur.lastrowid


@contextlib.contextmanager
def tx():
    """BEGIN IMMEDIATE takes the write lock up front, so we never deadlock mid-transaction."""
    c = conn()
    c.execute('BEGIN IMMEDIATE')
    try:
        yield c
        c.execute('COMMIT')
    except BaseException:
        c.execute('ROLLBACK')
        raise


async def call(fn, *args, **kwargs):
    """Run blocking DB work off the event loop."""
    return await run_in_threadpool(fn, *args, **kwargs)


def now() -> int:
    return int(time.time())


def init(content: dict):
    c = conn()
    c.executescript((config.ROOT / 'server' / 'schema.sql').read_text(encoding='utf-8'))
    with tx() as t:
        seq = 0
        for wk in content['weeks']:
            for pos, v in enumerate(wk['videos'], 1):
                t.execute(
                    'INSERT INTO videos (id, week, position, seq, title, duration) VALUES (?,?,?,?,?,?) '
                    'ON CONFLICT(id) DO UPDATE SET title=excluded.title, duration=excluded.duration, seq=excluded.seq',
                    (v['id'], wk['n'], pos, seq, v['title'], v['duration']))
                seq += 1
        t.execute('DELETE FROM sessions WHERE expires_at < ?', (now(),))


def audit(user_id, kind, detail=None, ip=None):
    run('INSERT INTO audit_log (user_id, kind, detail, ip, ts) VALUES (?,?,?,?,?)',
        (user_id, kind, json.dumps(detail) if detail is not None else None, ip, now()))
