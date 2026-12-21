# ReMind by Her

A six-week brain workout for women: 12 short videos that unlock in order, quick checks, reflections
and worksheets, with a live learner dashboard for admins.

## Run it

```
pip install -r server/requirements.txt
python -m uvicorn server.main:app --port 5391
```

Open http://localhost:5391 and create an account.

* **Admin account (development only):** copy `server/dev_seed.example.json` to `server/dev_seed.json`
  and set your own passwords; it's created on first start. That file is git-ignored; never deploy it. Admins see **Learners** in the header.
* **Make your own admin:** `python -m server.manage create-admin --email you@example.com --name "Your name"`
* **Demo learners for the dashboard:** `python -m server.manage seed-demo`, remove with `python -m server.manage reset-demo`.

## Useful commands

| | |
|---|---|
| API smoke test (throwaway DB) | `python tools/smoke_api.py` |
| Load test (20 and 200 viewers) | `python tools/loadtest.py` |
| Re-render sample videos | `python tools/make_videos.py` then `python tools/build_content.py media` |
| API reference | http://localhost:5391/api/docs |

## Layout

```
index.html, css/, js/      front end (no build step)
  js/api.js                API client + durable heartbeat queue
  js/player.js             video player, skip/rewind, watch tracking, protection, up-next
  js/guide.js              tour, coach marks, help centre, confusion detection
  js/admin.js              live learner dashboard
server/                    FastAPI app, schema, tracking engine, rate limiter
media/                     lesson videos (served only through signed URLs)
data/                      SQLite database + signing key (not served)
docs/ARCHITECTURE.md       system design, algorithms, scaling path, sources
```

## Production settings

| Variable | Purpose |
|---|---|
| `REMIND_ENV=prod` | Secure cookies, no dev seed |
| `REMIND_SECRET` | HMAC key for signed media URLs |
| `REMIND_DB` | Database path |
| `REMIND_TRUST_PROXY=1` | Only behind a load balancer that sets `X-Forwarded-For` |

## Deploying

**Vercel (demo only).** `app.py`, `requirements.txt` and `vercel.json` at the root let Vercel run the app as one
Python function. Set `REMIND_SECRET` (any long random string) in the project's environment variables so signed
video links work across instances.
For a login that always exists, also set `REMIND_LOGIN_EMAIL` and `REMIND_LOGIN_PASSWORD` (8+ characters);
the account is created, or its password re-synced, on every start. It is an admin (sees Learners and can take
the course); set `REMIND_LOGIN_ROLE=learner` for a plain learner. Vercel can only write to `/tmp`, which is wiped whenever an instance is recycled:
accounts and progress **will not persist**. Good for showing the app, not for real learners.

**Mock mode (no login).** On by default on Vercel: each visitor goes straight into the app with their own
guest account, and logout and password settings are hidden. Set `REMIND_OPEN=0` to require login again, or
`REMIND_OPEN=1` locally to try it.

**Real learners.** Use a host with a persistent disk (Railway, Fly.io or Render with a volume, or any VPS):
```
pip install -r requirements.txt
REMIND_ENV=prod REMIND_SECRET=... REMIND_DATA_DIR=/data python -m uvicorn server.main:app --host 0.0.0.0 --port 8000
```
Or move the database to Postgres to stay on Vercel.
