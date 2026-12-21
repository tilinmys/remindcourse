# ReMind by Her — system design

A six-week video course for women: 12 lessons that unlock in order, 2-question quick checks,
optional reflections and 6 worksheets. This document covers how the system is built today,
why, and how it grows from 20 to 100,000 concurrent learners.

---

## 1. What the system has to guarantee

| Requirement | How it is met |
|---|---|
| Every learner has an account and one row of stats | `users` + `user_stats` (one row each), detail in per-activity tables |
| Videos unlock strictly in order | Server checks the previous video's `completed_at` before issuing a media URL |
| Skipping allowed, but honest numbers | Learners can skip or rewind freely; reaching the end completes a video. Skips are counted and skipped parts are never credited, so *coverage* shows what was really watched. The server clamps any span faster than the wall clock allows |
| "Did she actually watch?" | Unique watched coverage (interval union) per video, skip count, and *active* seconds (tab visible + window focused + interaction in last 90 s) |
| Live view of who is watching | In-memory presence + Server-Sent Events to the admin dashboard |
| 20 viewers at once (and far more later) | No DB write per heartbeat: write-behind batching, one transaction per second |
| Content protection | Signed, expiring, session-bound URLs; viewer watermark; capture deterrents. Production: DRM (see §7) |

---

## 2. Architecture today

```mermaid
flowchart LR
  subgraph Browser
    UI[SPA: app.js, guide.js]
    P[player.js<br/>video element + custom controls]
    Q[(beat queue<br/>sessionStorage)]
    P --> Q
  end
  subgraph Server["FastAPI (uvicorn, 1 process)"]
    MW[guard middleware<br/>CSRF header, security headers, CSP]
    A[auth: scrypt, opaque sessions]
    RL[token-bucket limiter]
    T[Tracker<br/>play sessions, presence]
    F[flusher: 1 tx / second]
    B[Bus: pub/sub]
    M[signed media<br/>Range / 206]
  end
  DB[(SQLite WAL<br/>data/remind.db)]
  FS[(media/*.mp4)]
  UI -- JSON + cookie --> MW --> A
  Q -- POST /api/heartbeat --> T --> F --> DB
  A --> DB
  F --> B -- SSE --> ADM[Admin dashboard]
  P -- GET /media/id.mp4?u&e&s --> M --> FS
```

* **One process, async I/O.** Blocking DB and password work runs in the thread pool (`db.call`), so the event loop never waits on disk or scrypt.
* **SQLite in WAL mode**: readers never block the writer and vice versa; `synchronous=NORMAL`, `busy_timeout=5000`, per-thread connections. The schema is portable to PostgreSQL unchanged in spirit.
* **Static front end** is served by the same app; only `index.html`, `/css`, `/js`, `/assets` are exposed. `server/`, `data/` and `media/` are not.

---

## 3. Data model

```mermaid
erDiagram
  users ||--|| user_stats : "one summary row"
  users ||--o{ sessions : has
  users ||--o{ video_progress : "one row per video"
  users ||--o{ quiz_attempts : takes
  users ||--o{ worksheet_progress : "one row per week"
  users ||--o{ watch_events : emits
  users ||--o{ audit_log : emits
  videos ||--o{ video_progress : ""
  users {
    int id PK
    text public_id "safe to show (watermark)"
    text email UK
    text name
    text password_hash "scrypt N=2^14 r=8"
    text role "member | admin"
    text flags "JSON: guides seen"
  }
  user_stats {
    int user_id PK
    int videos_completed
    int worksheets_completed
    int quizzes_taken
    int quiz_correct
    real played_seconds "all playback"
    real unique_seconds "coverage"
    real active_seconds "attentive playback"
    int skip_attempts
    int attention_checks
    int protection_events
    text current_video
    int streak_days
  }
  video_progress {
    int user_id PK
    text video_id PK
    real position "resume point"
    real max_position "furthest legit point"
    text intervals "merged [[s,e],...]"
    real unique_seconds
    real played_seconds
    real active_seconds
    int skip_attempts
    int completed_at
  }
  watch_events {
    int id PK
    int user_id
    text video_id
    text play_session
    text kind "beat|pause|seek|seek_block|ended|..."
    int ts_ms
    real span_from
    real span_to
    int active
  }
```

* `user_stats` is **derived**: recomputed from the detail tables inside the same transaction that changes them, so it can never drift and can always be rebuilt.
* `watch_events` is append-only. In PostgreSQL it becomes a monthly range-partitioned table; old partitions are rolled into daily aggregates and dropped.
* Passwords: scrypt (memory-hard). Session tokens: 256-bit random, stored only as SHA-256, so a database leak cannot be replayed as logins.

---

## 4. The watch-tracking pipeline

```mermaid
sequenceDiagram
  participant V as Player
  participant Q as Beat queue
  participant S as /api/heartbeat
  participant T as Tracker (memory)
  participant F as Flusher (1/s)
  participant D as SQLite
  V->>S: POST /api/videos/{id}/play
  S-->>V: play_session, signed src (exp, sig), resume_at, max_position, watermark
  loop every 10 s while playing
    V->>Q: span {from, to, visible, focused, idle_ms, rate}
    Q->>S: batch (retry: exponential backoff + full jitter)
    S->>T: validate, merge interval, queue event
    S-->>V: coverage, max_position, completed?
  end
  F->>D: ONE transaction: N events + coalesced progress rows + stats
  Note over S,D: completion is written synchronously (it unlocks the next video)
```

### Algorithms

**Interval union for "unique seconds watched".** Each heartbeat reports the span `[from, to]` just played. Spans are inserted into a sorted list of disjoint intervals, merging overlaps and gaps under 1 s (O(n), n stays tiny). Re-watching the same minute three times counts once toward coverage; `played_seconds` keeps the raw total. This is the standard approach for watch-time heatmaps and unique-view duration. [5][6]

**Server-side watch-time budget (anti-fast-forward).** The server keeps, per play session, the last accepted beat time. A batch may credit at most `(now − last) × max_rate + 3 s` of media time:
* a span **faster** than that is clamped to the budget (fast-forwarding or a tampered `playbackRate` gains nothing);
* skipping ahead is allowed: the player reports a `skip` event, the jump moves the furthest point reached, but the skipped part earns no watched time. Reaching the end of the video completes it and unlocks the next one; coverage stays an honest measure of what was watched.

The result: total credited time can never exceed real elapsed time × 1.5, whatever the client sends.

**Heartbeat cadence of 10 s** matches the industry's media-analytics heartbeat (Adobe sends one every 10 s while playing) and gives presence that is accurate to about 25 s. [4]

**Write-behind batching + coalescing.** Heartbeats only touch memory. A background task flushes once a second (or at 2,000 queued events) in a single `BEGIN IMMEDIATE … COMMIT`, with `executemany` for events and **one** upsert per dirty (user, video). Ten beats for the same video become one row write. SQLite's guidance is exactly this: batch writes into transactions, keep the writer single. [8][9] Failure to flush puts the work back for the next tick, so nothing is lost.

**Token-bucket rate limiting.** One bucket per key, refilled lazily on access (O(1), no timers), LRU-bounded memory. Limits: 10 auth attempts per minute per IP, 5 per minute per email, heartbeats per play session, general API per user. This is the algorithm Stripe runs (on Redis) for its API; Cloudflare uses a sliding-window counter; Let's Encrypt moved to GCRA, a token-bucket equivalent; GitHub shards it across Redis. In production the same bucket runs as an atomic Lua script in Redis. [1][2][3][7]

**Exponential backoff with full jitter** on the client's beat queue: `sleep = random(0, min(30 s, 0.5 s × 2^attempt))`. After an outage, thousands of clients don't reconnect in lockstep and stampede the server.

**Read path.** A session lookup is cached in memory for 60 s (one DB read per user per minute rather than per request). Program content is pre-serialised once at start-up with quiz answers stripped. Responses over 800 bytes are gzip-compressed.

**Live dashboard.** Changes are pushed with Server-Sent Events (one long-lived HTTP response, auto-reconnect built into browsers). Updates are coalesced: at most one row update per learner per flush, and slow consumers drop messages instead of growing memory.

### Presence states
| State | Rule |
|---|---|
| Watching now | a heartbeat in the last 25 s, playing, visible, focused, interaction within 90 s |
| Playing, not focused | playing but the tab is hidden, the window unfocused or nobody has touched anything in 90 s |
| Online | any request in the last 2 minutes |
| Offline | otherwise |

---

## 5. Measured load (this machine, one Python process)

`python tools/loadtest.py` starts a fresh server and simulates learners who sign up, load the program, start a video, stream it in 512 KB range requests and send heartbeats.

| Scenario | Requests | Errors | Heartbeat p50 / p95 | Video chunk p50 / p95 | DB writes |
|---|---|---|---|---|---|
| **20 viewers at once**, real 10 s cadence | 240 | **0** | 6.9 ms / 17 ms | 49 ms / 144 ms | 98 events in 14 batched transactions |
| **200 viewers**, beats every 1 s (≈ 2,000 real viewers' heartbeat load) | 6,010 | **0** | 83 ms / 447 ms | 3.1 s / 5.3 s | 4,605 events in 33 transactions (≈ 2 ms each) |

Reading the numbers:
* The **tracking path is not the bottleneck.** 20 simultaneous viewers produce 2 heartbeats per second; the server handles ~100× that with no errors.
* The **video bytes are.** Streaming 296 MB through Python at 200 concurrent viewers is slow (and the test client shares the same CPU). That is why production serves media from a CDN (§6), never from the app server.
* The sign-up burst (200 accounts in 2 s) is CPU-bound by scrypt on purpose; real sign-ups are spread out.

---

## 6. Scaling path

```mermaid
flowchart LR
  U[Learners] --> CDN[CDN edge<br/>HLS/CMAF segments<br/>signed cookies]
  U --> LB[Load balancer<br/>TLS, sets X-Forwarded-For]
  LB --> A1[App 1] & A2[App 2] & A3[App N]
  A1 & A2 & A3 --> R[(Redis<br/>sessions cache, token buckets,<br/>play-session state, pub/sub)]
  A1 & A2 & A3 --> PG[(PostgreSQL<br/>primary + read replica<br/>partitioned watch_events)]
  CDN --> S3[(Object storage<br/>encrypted media)]
  LIC[DRM licence service] --> U
```

| Stage | Change | Why |
|---|---|---|
| ~20–200 concurrent | **Today's build.** One process, SQLite WAL | Under 3 writes/s of heartbeats at 20 viewers; capacity to spare |
| ~1,000 | Move media to a **CDN** with HLS/CMAF and **signed cookies**; PostgreSQL; `REMIND_TRUST_PROXY=1` behind the load balancer | Bandwidth leaves the app servers. Signed cookies authorise all segments of a stream at once [10][11] |
| ~10,000 | Several stateless app servers; **Redis** for the token buckets (Lua), the session cache, play-session state and pub/sub for SSE | Any server can take any heartbeat; limits are global |
| ~100,000 | Heartbeats into a queue (Kafka/Kinesis), consumer workers batch into Postgres; `watch_events` partitioned by month; stats via incremental aggregates | Writes scale independently from the API |

Capacity math: *viewers × (1 beat / 10 s)*. 20 viewers = 2 req/s; 10,000 viewers = 1,000 req/s. Each request costs a few in-memory operations and is folded into one flush per second.

---

## 7. Content protection: what a browser can and cannot do

There is **no way for a web page to fully stop screen recording.** Recording happens in the operating system, outside the page. The industry approach is layered: raise the cost, and make any leak traceable.

| Layer | In this build | Production |
|---|---|---|
| Access control | Media URL is signed (HMAC-SHA256), expires, and is bound to the viewer **and** their login session. Locked videos get no URL | CDN signed cookies over HLS segments [10][11] |
| No download | `controlsList=nodownload`, no native controls, no Picture-in-Picture or remote playback, right-click off, `Cache-Control: private, no-store` | Encrypted segments (CENC) are useless without a licence |
| Recording | Pause and blur when the tab is hidden or the window loses focus; PrintScreen and screenshot shortcuts black out the frame and are logged; `Permissions-Policy: display-capture=()` | **Multi-DRM** (Widevine, PlayReady, FairPlay). With hardware-level DRM (Widevine L1, PlayReady SL3000, FairPlay) protected video records as a **black screen** on supported devices [12][13] |
| Traceability | Moving, semi-transparent watermark with name, email and ID | Server-side forensic watermarking (per-viewer segment variants) |

Honest limits: desktop Chrome only has Widevine **L3** (software), which does not black out recordings, and turning off hardware acceleration can defeat it. A phone camera pointed at a screen beats every scheme. [12][13][14] That is why the watermark matters: it turns a leak into an identifiable one.

---

## 8. Security checklist
* Passwords: scrypt; constant-time compare; a dummy hash for unknown emails, so failed logins take the same time.
* Sessions: HttpOnly, SameSite=Lax, Secure outside dev; 30-day sliding expiry; tokens hashed at rest.
* CSRF: every state-changing `/api/` call needs the custom `X-Remind` header, which browsers won't send cross-site without a CORS pre-flight (never granted).
* Headers: CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`.
* Rate limits on auth by IP and by email; `X-Forwarded-For` is only trusted when `REMIND_TRUST_PROXY=1`.
* Quiz answers never leave the server; quick checks open only after the video is complete.
* Audit log: logins, failed logins, protection triggers, attention checks, confusion signals.

---

## 9. Guidance and engagement design (UX)
* **Explain before introducing.** Welcome tour after sign-up → spotlight coach marks on the program page → a one-time note the first time each feature appears (week, player, quick check, worksheet). "Seen" flags are stored on the server, so guidance follows the learner across devices and never repeats.
* **Notice confusion.** Repeated taps on locked items open an explainer with a "go to my next step" button. Rage clicks offer help. Idling 40 s on a page offers the next step. Each fires at most once per page and is logged (`confused`).
* **Always one next step.** The hero card, the help centre and the idle nudge all use the same `nextAction()` rule.
* **Keep momentum.** A "Getting your video ready" interstitial with tips, an "Up next" card in the last 10 s, an end screen with a 10 s countdown to the quick check, instant answer feedback, milestones, streaks and resume-where-you-left-off.

---

## Sources
1. Stripe Engineering — Scaling your API with rate limiters: https://stripe.com/blog/rate-limiters
2. Cloudflare — How we built rate limiting capable of scaling to millions of domains: https://blog.cloudflare.com/counting-things-a-lot-of-different-things/
3. GitHub Engineering — How we scaled the GitHub API with a sharded, replicated rate limiter in Redis: https://github.blog/engineering/infrastructure/how-we-scaled-github-api-sharded-replicated-rate-limiter-redis/
4. Adobe Experience League — Media Analytics heartbeat measurement (10 s heartbeats): https://experienceleague.adobe.com/en/docs/media-analytics/using/legacy-implementations/heartbeat-measurement
5. Build a video watch-time heatmap (interval tracker, beacon endpoint): https://dev.to/masonwritescode/build-a-video-watch-time-heatmap-interval-tracker-beacon-endpoint-canvas-render-2l1k
6. BigMarker — Unique video view duration: https://kb.bigmarker.com/knowledge/track-and-manage-unique-video-view-duration-on-any-custom-page
7. Let's Encrypt — Scaling rate limits (GCRA): https://letsencrypt.org/2025/01/30/scaling-rate-limits/
8. SQLite — Write-Ahead Logging: https://www.sqlite.org/wal.html
9. SQLite forum — batching writes for throughput: https://sqlite.org/forum/forumpost/3694675536?t=h
10. AWS CloudFront — Choosing between signed URLs and signed cookies: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-choosing-signed-urls-cookies.html
11. AWS Networking blog — Secure and cost-effective video streaming with CloudFront signed URLs: https://aws.amazon.com/blogs/networking-and-content-delivery/secure-and-cost-effective-video-streaming-using-cloudfront-signed-urls
12. Axinom — DRM protection and screen recording: https://docs.axinom.com/services/drm/technical-articles/drm-protection-and-screen-recording/
13. Dolby OptiView (THEOplayer) — How to prevent screen recording: https://optiview.dolby.com/docs/theoplayer/faq/how-to-prevent-screen-recording/
14. Bunny.net — Widevine security levels: https://bunny.net/docs/stream/widevine-security-levels
