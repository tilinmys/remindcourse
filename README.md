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

**Vercel (static demo, no login).** Vercel serves ReMind as plain files (`vercel.json`, `.vercelignore`) and
`js/mock.js` runs the program in the browser: no server, no accounts, progress kept in that browser.
It switches on automatically on `*.vercel.app`; add `?mock=1` to try it anywhere, `?mock=0` to turn it off.
The Python server can't run reliably on Vercel: it keeps playback state in memory and data in SQLite, and Vercel
runs several short-lived copies with no shared disk.

**Mock mode on the real server.** `REMIND_OPEN=1` skips login there too: each visitor gets a guest account.

**Real learners.** Use a host with a persistent disk (Railway, Fly.io or Render with a volume, or any VPS):
```
pip install -r requirements.txt
REMIND_ENV=prod REMIND_SECRET=... REMIND_DATA_DIR=/data python -m uvicorn server.main:app --host 0.0.0.0 --port 8000
```
Or move the database to Postgres to stay on Vercel.
