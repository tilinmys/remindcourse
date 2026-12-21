"""Passwords, session tokens and signed media URLs."""
import base64
import hashlib
import hmac
import secrets

from . import config

# scrypt parameters (memory-hard; N=2^14, r=8 is the widely used interactive-login setting).
_N, _R, _P, _DK = 2 ** 14, 8, 1, 32


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b'=').decode()


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=_N, r=_R, p=_P, dklen=_DK, maxmem=64 * 1024 * 1024)
    return f'scrypt${_N}${_R}${_P}${_b64(salt)}${_b64(dk)}'


def verify_password(password: str, stored: str) -> bool:
    try:
        _, n, r, p, salt, dk = stored.split('$')
        got = hashlib.scrypt(password.encode(), salt=_unb64(salt), n=int(n), r=int(r), p=int(p),
                             dklen=len(_unb64(dk)), maxmem=64 * 1024 * 1024)
        return hmac.compare_digest(got, _unb64(dk))
    except Exception:
        return False


# Used when the email doesn't exist, so a failed login takes the same time either way
# (prevents discovering which emails are registered by timing).
DUMMY_HASH = hash_password(secrets.token_hex(8))


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def public_id() -> str:
    return secrets.token_hex(6)


def sign_media(video_id: str, user_pid: str, exp: int, session_fp: str) -> str:
    """HMAC-SHA256 over everything the URL grants: which video, to whom, until when, in which session."""
    msg = f'{video_id}|{user_pid}|{exp}|{session_fp}'.encode()
    return _b64(hmac.new(config.SECRET, msg, hashlib.sha256).digest()[:24])


def verify_media(video_id, user_pid, exp, session_fp, sig) -> bool:
    return hmac.compare_digest(sign_media(video_id, user_pid, exp, session_fp), sig or '')
