"""Token-bucket rate limiter (the algorithm Stripe describes in "Scaling your API with rate limiters").

Each key gets a bucket of `burst` tokens that refills at `rate` tokens per second; a request spends
one token or is rejected. Buckets are refilled lazily on access, so there is no background timer and
each check is O(1). In production the same logic runs as an atomic Lua script in Redis so that all
app servers share one view of every bucket.
"""
import time
from collections import OrderedDict


class TokenBucket:
    def __init__(self, max_keys: int = 100_000):
        self._b: 'OrderedDict[str, tuple[float, float]]' = OrderedDict()
        self._max = max_keys

    def allow(self, key: str, rate: float, burst: float, cost: float = 1.0) -> tuple[bool, float]:
        """Returns (allowed, seconds_until_next_token)."""
        now = time.monotonic()
        tokens, last = self._b.get(key, (burst, now))
        tokens = min(burst, tokens + (now - last) * rate)
        ok = tokens >= cost
        if ok:
            tokens -= cost
        self._b[key] = (tokens, now)
        self._b.move_to_end(key)
        if len(self._b) > self._max:          # LRU eviction keeps memory bounded
            self._b.popitem(last=False)
        return ok, 0.0 if ok else (cost - tokens) / rate


limiter = TokenBucket()

# name: (tokens per second, burst)
RULES = {
    'auth_ip':    (10 / 60, 10),     # 10 login/sign-up tries per minute per IP
    'guest_ip':   (30 / 60, 30),     # mock mode: new guest accounts per IP
    'auth_email': (5 / 60, 5),       # 5 per minute per email address
    'beat':       (1.0, 12),         # heartbeats: 1/s sustained per play session (normal is 0.1/s)
    'api':        (20.0, 60),        # everything else, per user
    'play':       (1.0, 6),          # starting playback / fetching signed URLs
}


def check(rule: str, key: str) -> tuple[bool, float]:
    rate, burst = RULES[rule]
    return limiter.allow(f'{rule}:{key}', rate, burst)
