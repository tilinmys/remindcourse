"""Playback tracking: heartbeats -> validated watch spans -> batched writes.

Hot path (every heartbeat) touches memory only:
  1. validate the span against the server clock (watched time can't exceed real time × max speed;
     skipping ahead is allowed and counted, but skipped parts are never credited as watched),
  2. merge it into the session's watched intervals (union of [start, end] spans),
  3. queue an event row and mark the (user, video) row dirty.
A background task flushes everything once a second in ONE transaction (write-behind + coalescing:
ten heartbeats for the same video become one UPDATE). Completion is the only write done inline,
because unlocking the next video must be durable before we tell the browser.
"""
import asyncio
import json
import secrets
import time
from dataclasses import dataclass, field

from . import config, db

# ---------------------------------------------------------------------------
# Interval arithmetic
# ---------------------------------------------------------------------------


def merge(intervals: list, start: float, end: float, gap: float = 1.0) -> list:
    """Insert [start, end] into a sorted list of disjoint spans, merging overlaps and gaps < `gap`.
    O(n) for n spans; n stays tiny because merging keeps the list compact."""
    if end - start <= 0:
        return intervals
    out, placed = [], False
    for s, e in intervals:
        if e + gap < start:
            out.append([s, e])
        elif end + gap < s:
            if not placed:
                out.append([start, end]); placed = True
            out.append([s, e])
        else:
            start, end = min(s, start), max(e, end)
    if not placed:
        out.append([start, end])
    out.sort()
    return [[round(s, 2), round(e, 2)] for s, e in out]


def union_all(a: list, b: list) -> list:
    out = [list(x) for x in a]
    for s, e in b:
        out = merge(out, s, e)
    return out


def covered(intervals: list) -> float:
    return round(sum(e - s for s, e in intervals), 2)


# ---------------------------------------------------------------------------
# State
# ---------------------------------------------------------------------------


@dataclass
class PlaySession:
    id: str
    user_id: int
    video_id: str
    duration: float
    intervals: list
    max_pos: float
    position: float
    completed: bool
    last_ts: float = field(default_factory=time.time)
    created: float = field(default_factory=time.time)
    # deltas not yet flushed
    d_played: float = 0.0
    d_active: float = 0.0
    d_skips: int = 0
    d_plays: int = 1
    clamped: int = 0


SPAN_END_KINDS = {'pause', 'ended', 'seek', 'leave'}


class Bus:
    """In-process pub/sub for the admin live view (Redis pub/sub when running several servers)."""

    def __init__(self):
        self.subs: set[asyncio.Queue] = set()

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=200)
        self.subs.add(q)
        return q

    def unsubscribe(self, q):
        self.subs.discard(q)

    def publish(self, msg: dict):
        for q in list(self.subs):
            try:
                q.put_nowait(msg)
            except asyncio.QueueFull:   # slow consumer: drop rather than grow memory
                pass


class Tracker:
    def __init__(self, bus: Bus, row_builder):
        self.bus = bus
        self.row_builder = row_builder          # fn(user_ids) -> admin rows (runs in a thread)
        self.sessions: dict[str, PlaySession] = {}
        self.events: list[tuple] = []
        self.dirty: dict[tuple, PlaySession] = {}
        self.dirty_users: set[int] = set()
        self.presence: dict[int, dict] = {}     # user_id -> {video_id, playing, active, ts}
        self.metrics = {'beats': 0, 'flushes': 0, 'flushed_events': 0, 'last_flush_ms': 0.0, 'rejected_spans': 0}
        self._wake = asyncio.Event()
        self._task = None

    # ----- lifecycle -------------------------------------------------------
    def start(self):
        self._task = asyncio.create_task(self._loop())

    async def stop(self):
        if self._task:
            self._task.cancel()
        await self.flush()

    async def _loop(self):
        last_gc = time.time()
        while True:
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=config.FLUSH_INTERVAL)
            except asyncio.TimeoutError:
                pass
            self._wake.clear()
            try:
                await self.flush()
            except Exception as e:                      # never let the flusher die
                print('flush error', repr(e))
            if time.time() - last_gc > 60:
                self._gc(); last_gc = time.time()

    def _gc(self):
        cutoff = time.time() - 1800
        for k in [k for k, s in self.sessions.items() if s.last_ts < cutoff]:
            del self.sessions[k]
        for u in [u for u, p in self.presence.items() if p['ts'] < cutoff]:
            del self.presence[u]

    # ----- play sessions ---------------------------------------------------
    def open(self, user_id, video_id, duration, progress) -> PlaySession:
        ps = PlaySession(
            id=secrets.token_urlsafe(12), user_id=user_id, video_id=video_id, duration=duration,
            intervals=json.loads(progress['intervals']) if progress else [],
            max_pos=progress['max_position'] if progress else 0.0,
            position=progress['position'] if progress else 0.0,
            completed=bool(progress and progress['completed_at']),
        )
        self.sessions[ps.id] = ps
        self._event(ps, 'start', pos=ps.position)
        self.dirty[(user_id, video_id)] = ps
        self.dirty_users.add(user_id)
        self.presence[user_id] = {'video_id': video_id, 'playing': False, 'active': False, 'ts': time.time()}
        return ps

    def _event(self, ps, kind, pos=None, frm=None, to=None, active=None, visible=None, focused=None, rate=None, muted=None):
        self.events.append((ps.user_id, ps.video_id, ps.id, kind, int(time.time() * 1000),
                            pos, frm, to, active, visible, focused, rate, muted))
        if len(self.events) >= config.FLUSH_MAX_EVENTS:
            self._wake.set()

    # ----- heartbeats ------------------------------------------------------
    def beat(self, ps: PlaySession, beats: list[dict]) -> dict:
        """Validate and apply a batch of client beats. Returns what the client needs to know."""
        now = time.time()
        # Budget: the most media time that can legitimately have played since the last accepted beat.
        budget = (now - ps.last_ts) * config.MAX_PLAYBACK_RATE + 3.0
        dur = ps.duration
        playing = active_now = False
        for b in beats[:30]:
            self.metrics['beats'] += 1
            kind = b.get('kind', 'beat')
            frm = max(0.0, min(dur, float(b.get('from', 0))))
            to = max(0.0, min(dur, float(b.get('to', frm))))
            pos = max(0.0, min(dur, float(b.get('pos', to))))
            visible, focused = bool(b.get('visible', True)), bool(b.get('focused', True))
            idle_ms = int(b.get('idle_ms', 0))
            rate = float(b.get('rate', 1))
            playing = bool(b.get('playing', False))
            # beats that close a span (pause/ended/seek/leave) describe time that WAS playing
            span_played = playing or kind in SPAN_END_KINDS
            active = span_played and visible and focused and idle_ms < config.IDLE_LIMIT_MS
            active_now = playing and active

            if kind in ('skip', 'seek_block'):
                # Skipping ahead is allowed. It is counted (admins see skips and real coverage),
                # but the skipped part is never credited as watched.
                ps.d_skips += 1
                ps.max_pos = max(ps.max_pos, to)
                self._event(ps, 'skip', pos=pos, frm=frm, to=to)
                continue
            if kind == 'ended':
                ps.max_pos = max(ps.max_pos, pos)      # reached the end of the video, however they got there
            if to > frm:
                span = to - frm
                if span > budget:                 # faster than possible => clamp to what's plausible
                    to, span = frm + max(0.0, budget), max(0.0, budget)
                    ps.clamped += 1
                budget -= span
                if span > 0:
                    ps.intervals = merge(ps.intervals, frm, to)
                    ps.max_pos = max(ps.max_pos, to)
                    ps.d_played += span
                    if active:
                        ps.d_active += span
            ps.position = pos if pos < dur - 1 else 0.0
            self._event(ps, kind, pos=pos, frm=frm, to=to, active=int(active), visible=int(visible),
                        focused=int(focused), rate=rate, muted=int(bool(b.get('muted'))))
        ps.last_ts = now
        self.dirty[(ps.user_id, ps.video_id)] = ps
        self.dirty_users.add(ps.user_id)
        self.presence[ps.user_id] = {'video_id': ps.video_id, 'playing': playing, 'active': active_now, 'ts': now}

        coverage = covered(ps.intervals)
        reached_end = ps.max_pos >= dur - 1.5
        just_completed = not ps.completed and reached_end   # finishing (reaching the end) completes; skipping is allowed
        return {
            'max_position': round(ps.max_pos, 2),
            'coverage': coverage,
            'coverage_pct': round(100 * coverage / dur, 1) if dur else 0,
            'just_completed': just_completed,
            'completed': ps.completed or just_completed,
            'needs': 0.0,
        }

    # ----- persistence -----------------------------------------------------
    def _write(self, events, snapshots, completing=None):
        """One transaction for the whole batch. `snapshots`: list of (ps, d_played, d_active, d_skips, d_plays)."""
        ts = db.now()
        touched = set()
        with db.tx() as c:
            if events:
                c.executemany(
                    'INSERT INTO watch_events (user_id, video_id, play_session, kind, ts_ms, pos, span_from, span_to,'
                    ' active, visible, focused, rate, muted) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', events)
            for ps, dp, da, dsk, dpl in snapshots:
                row = c.execute('SELECT intervals, max_position, completed_at FROM video_progress WHERE user_id=? AND video_id=?',
                                (ps.user_id, ps.video_id)).fetchone()
                merged = union_all(json.loads(row['intervals']) if row else [], ps.intervals)
                max_pos = max(ps.max_pos, row['max_position'] if row else 0)
                done_at = row['completed_at'] if row and row['completed_at'] else (ts if completing is ps else None)
                c.execute(
                    'INSERT INTO video_progress (user_id, video_id, position, max_position, intervals, unique_seconds,'
                    ' played_seconds, active_seconds, plays, skip_attempts, completed_at, first_played_at, updated_at)'
                    ' VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)'
                    ' ON CONFLICT(user_id, video_id) DO UPDATE SET position=excluded.position, max_position=excluded.max_position,'
                    ' intervals=excluded.intervals, unique_seconds=excluded.unique_seconds,'
                    ' played_seconds=played_seconds+excluded.played_seconds, active_seconds=active_seconds+excluded.active_seconds,'
                    ' plays=plays+excluded.plays, skip_attempts=skip_attempts+excluded.skip_attempts,'
                    ' completed_at=COALESCE(completed_at, excluded.completed_at), updated_at=excluded.updated_at',
                    (ps.user_id, ps.video_id, ps.position, max_pos, json.dumps(merged), covered(merged),
                     dp, da, dpl, dsk, done_at, ts, ts))
                touched.add(ps.user_id)
            for uid in touched:
                refresh_stats(c, uid, active=True)
        return touched

    def _take(self):
        events, self.events = self.events, []
        snaps = []
        for ps in self.dirty.values():
            snaps.append((ps, ps.d_played, ps.d_active, ps.d_skips, ps.d_plays))
            ps.d_played = ps.d_active = 0.0
            ps.d_skips = ps.d_plays = 0
        self.dirty = {}
        users, self.dirty_users = self.dirty_users, set()
        return events, snaps, users

    async def flush(self):
        events, snaps, users = self._take()
        if not events and not snaps and not users:
            return
        t0 = time.perf_counter()
        try:
            await db.call(self._write, events, snaps)
        except Exception:
            # put the work back so nothing is lost; it will be retried next tick
            self.events = events + self.events
            for ps, dp, da, dsk, dpl in snaps:
                ps.d_played += dp; ps.d_active += da; ps.d_skips += dsk; ps.d_plays += dpl
                self.dirty[(ps.user_id, ps.video_id)] = ps
            self.dirty_users |= users
            raise
        self.metrics['flushes'] += 1
        self.metrics['flushed_events'] += len(events)
        self.metrics['last_flush_ms'] = round((time.perf_counter() - t0) * 1000, 2)
        if self.bus.subs and users:
            rows = await db.call(self.row_builder, list(users))
            for r in rows:
                self.bus.publish({'type': 'user', 'row': r})

    async def complete(self, ps: PlaySession):
        """Durably mark a video complete right now (it unlocks the next one)."""
        ps.completed = True
        snap = [(ps, ps.d_played, ps.d_active, ps.d_skips, ps.d_plays)]
        ps.d_played = ps.d_active = 0.0
        ps.d_skips = ps.d_plays = 0
        self.dirty.pop((ps.user_id, ps.video_id), None)
        self._event(ps, 'completed', pos=ps.duration)
        await db.call(self._write, [], snap, ps)
        self._wake.set()

    def status(self, user_id, last_seen_at) -> str:
        p = self.presence.get(user_id)
        now = time.time()
        if p and p['playing'] and now - p['ts'] < config.WATCHING_WINDOW:
            return 'watching' if p['active'] else 'distracted'
        if last_seen_at and now - last_seen_at < config.ONLINE_WINDOW:
            return 'online'
        return 'offline'


# ---------------------------------------------------------------------------
# Per-user summary row (derived, so it can always be rebuilt from the detail tables)
# ---------------------------------------------------------------------------

def refresh_stats(c, user_id: int, active: bool = False):
    ts = db.now()
    c.execute('''
      INSERT INTO user_stats (user_id, videos_completed, worksheets_completed, quizzes_taken, quiz_correct, quiz_questions,
                              played_seconds, unique_seconds, active_seconds, skip_attempts, current_video, updated_at)
      SELECT ?,
        (SELECT COUNT(*) FROM video_progress WHERE user_id=? AND completed_at IS NOT NULL),
        (SELECT COUNT(*) FROM worksheet_progress WHERE user_id=? AND completed_at IS NOT NULL),
        (SELECT COUNT(*) FROM quiz_attempts WHERE user_id=?),
        (SELECT COALESCE(SUM(b),0) FROM (SELECT MAX(score) b FROM quiz_attempts WHERE user_id=? GROUP BY video_id)),
        (SELECT COALESCE(SUM(t),0) FROM (SELECT MAX(total) t FROM quiz_attempts WHERE user_id=? GROUP BY video_id)),
        (SELECT COALESCE(SUM(played_seconds),0) FROM video_progress WHERE user_id=?),
        (SELECT COALESCE(SUM(unique_seconds),0) FROM video_progress WHERE user_id=?),
        (SELECT COALESCE(SUM(active_seconds),0) FROM video_progress WHERE user_id=?),
        (SELECT COALESCE(SUM(skip_attempts),0) FROM video_progress WHERE user_id=?),
        (SELECT v.id FROM videos v WHERE NOT EXISTS (SELECT 1 FROM video_progress p WHERE p.user_id=? AND p.video_id=v.id
                                                      AND p.completed_at IS NOT NULL) ORDER BY v.seq LIMIT 1),
        ?
      ON CONFLICT(user_id) DO UPDATE SET
        videos_completed=excluded.videos_completed, worksheets_completed=excluded.worksheets_completed,
        quizzes_taken=excluded.quizzes_taken, quiz_correct=excluded.quiz_correct, quiz_questions=excluded.quiz_questions,
        played_seconds=excluded.played_seconds, unique_seconds=excluded.unique_seconds, active_seconds=excluded.active_seconds,
        skip_attempts=excluded.skip_attempts, current_video=excluded.current_video, updated_at=excluded.updated_at
    ''', (user_id,) * 11 + (ts,))
    if active:
        touch_streak(c, user_id)


def touch_streak(c, user_id: int):
    """Consecutive days with learning activity (UTC days)."""
    today = time.strftime('%Y-%m-%d', time.gmtime())
    yesterday = time.strftime('%Y-%m-%d', time.gmtime(time.time() - 86400))
    c.execute('''UPDATE user_stats SET
                   streak_days = CASE WHEN last_active_day = ? THEN streak_days
                                      WHEN last_active_day = ? THEN streak_days + 1 ELSE 1 END,
                   last_active_day = ?, last_active_at = ?
                 WHERE user_id = ?''', (today, yesterday, today, db.now(), user_id))
