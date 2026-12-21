"""Settings, read from environment variables with safe development defaults."""
import os
import pathlib
import secrets

ROOT = pathlib.Path(__file__).resolve().parents[1]
# Vercel (and other serverless hosts) only allow writing to /tmp, and /tmp is wiped when an
# instance is recycled: fine for a demo, not for real learners (use a host with a disk, or Postgres).
ON_VERCEL = bool(os.getenv('VERCEL'))
DATA_DIR = pathlib.Path(os.getenv('REMIND_DATA_DIR') or ('/tmp/remind' if ON_VERCEL else ROOT / 'data'))
DATA_DIR.mkdir(parents=True, exist_ok=True)

ENV = os.getenv('REMIND_ENV', 'dev')                     # dev | prod
DB_PATH = os.getenv('REMIND_DB', str(DATA_DIR / 'remind.db'))
MEDIA_DIR = pathlib.Path(os.getenv('REMIND_MEDIA', ROOT / 'media'))
CONTENT_PATH = ROOT / 'server' / 'content.json'


def _secret() -> bytes:
    """HMAC key for signed media URLs. Set REMIND_SECRET in production (e.g. from a secrets manager)."""
    env = os.getenv('REMIND_SECRET')
    if env:
        return env.encode()
    f = DATA_DIR / 'secret.key'
    if not f.exists():
        f.write_text(secrets.token_hex(32))
    return f.read_text().strip().encode()


SECRET = _secret()

# Only trust X-Forwarded-For when a reverse proxy / load balancer that sets it sits in front.
# Otherwise any client could fake its IP and dodge the per-IP login limits.
# Vercel overwrites X-Forwarded-For with the real client IP, so it is safe to trust there.
TRUST_PROXY = os.getenv('REMIND_TRUST_PROXY') == '1' or ON_VERCEL

# Mock / demo mode: no login. Every new visitor gets their own guest account automatically.
# On by default on Vercel; set REMIND_OPEN=0 there to require login again (or REMIND_OPEN=1 locally to try it).
OPEN_ACCESS = os.getenv('REMIND_OPEN', '1' if ON_VERCEL else '0') == '1'

COOKIE_NAME = 'remind_session'
COOKIE_SECURE = ENV != 'dev' or ON_VERCEL   # HTTPS-only cookies outside local development
SESSION_TTL = 30 * 24 * 3600            # sliding 30-day sessions
SESSION_CACHE_TTL = 60                  # seconds a validated session is cached in memory

MEDIA_URL_SLACK = 600                   # signed media URL lifetime = duration * 1.5 + slack
HEARTBEAT_SECONDS = 10                  # client sends a heartbeat every 10 s while playing
MAX_PLAYBACK_RATE = float(os.getenv('REMIND_MAX_RATE', '1.5'))  # fastest allowed speed; server enforces it too
IDLE_LIMIT_MS = 90 * 1000               # no interaction for 90 s (lessons are 1-2 min) => not "actively watching"
WATCHING_WINDOW = 25                    # a beat within 25 s => "watching now"
ONLINE_WINDOW = 120                     # any request within 2 min => "online"

FLUSH_INTERVAL = 1.0                    # write-behind batch interval (seconds)
FLUSH_MAX_EVENTS = 2000                 # flush early if this many events are queued
