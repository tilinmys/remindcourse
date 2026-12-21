"""Admin commands.

  python -m server.manage create-admin --email you@example.com --name "Your name"   (prompts for a password)
  python -m server.manage seed-demo [--count 12]     demo learners with realistic progress for the dashboard
  python -m server.manage reset-demo                 remove demo learners
  python -m server.manage reset-password --email her@example.com
                                                     a learner forgot her password: sets a one-time temporary
                                                     password to pass on privately; she can change it in Settings
"""
import argparse
import getpass
import json
import os
import random
import time

from . import db, security
from .main import CONTENT, SEQ, VIDEOS
from .tracking import covered, merge, refresh_stats

NAMES = ['Aisha Khan', 'Maria Lopez', 'Priya Nair', 'Emma Wilson', 'Fatima Noor', 'Grace Chen', 'Hana Sato',
         'Leila Haddad', 'Olivia Brown', 'Sofia Rossi', 'Zara Ahmed', 'Chloe Martin', 'Anita Menon', 'Ruth Okafor']


def create_admin(email, name):
    pw = os.getenv('REMIND_ADMIN_PASSWORD') or getpass.getpass('Password (min 8 chars): ')
    if len(pw) < 8:
        raise SystemExit('Password must be at least 8 characters.')
    db.init(CONTENT)
    if db.one('SELECT 1 FROM users WHERE email=?', (email.lower(),)):
        db.run("UPDATE users SET role='admin', password_hash=? WHERE email=?", (security.hash_password(pw), email.lower()))
    else:
        uid = db.run('INSERT INTO users (public_id, email, name, password_hash, role, created_at) VALUES (?,?,?,?,?,?)',
                     (security.public_id(), email.lower(), name, security.hash_password(pw), 'admin', db.now()))
        with db.tx() as c:
            refresh_stats(c, uid)
    print('Admin ready:', email)


def seed_demo(count):
    db.init(CONTENT)
    rng = random.Random(7)
    now = time.time()
    for i in range(count):
        name = NAMES[i % len(NAMES)]
        email = f"{name.split()[0].lower()}.{i}@demo.remind"
        if db.one('SELECT 1 FROM users WHERE email=?', (email,)):
            continue
        created = int(now - rng.uniform(2, 30) * 86400)
        uid = db.run('INSERT INTO users (public_id, email, name, password_hash, created_at, last_login_at, last_seen_at, is_demo) '
                     'VALUES (?,?,?,?,?,?,?,1)', (security.public_id(), email, name, security.DUMMY_HASH, created,
                                                  int(now - rng.uniform(0, 5) * 86400), int(now - rng.uniform(0, 3) * 86400)))
        done = rng.randint(0, 12)
        attentive = rng.uniform(0.55, 0.98)
        with db.tx() as c:
            for j, vid in enumerate(SEQ[:min(12, done + 1)]):
                d = VIDEOS[vid]['duration']
                complete = j < done
                upto = d if complete else d * rng.uniform(0.1, 0.8)
                iv = merge([], 0, upto)
                played = upto * rng.uniform(1.0, 1.4)
                c.execute('INSERT INTO video_progress (user_id, video_id, position, max_position, intervals, unique_seconds,'
                          ' played_seconds, active_seconds, plays, skip_attempts, completed_at, first_played_at, updated_at)'
                          ' VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
                          (uid, vid, 0 if complete else upto, upto, json.dumps(iv), covered(iv), played, played * attentive,
                           rng.randint(1, 3), rng.choice([0, 0, 0, 1, 2]), int(now - (12 - j) * 3600) if complete else None,
                           created, int(now)))
                if complete and rng.random() < 0.85:
                    c.execute('INSERT INTO quiz_attempts (user_id, video_id, answers, score, total, duration_ms, created_at) '
                              'VALUES (?,?,?,?,?,?,?)', (uid, vid, '[0,0]', rng.choice([1, 2, 2, 2]), 2, rng.randint(9000, 40000), int(now)))
            for w in range(1, done // 2 + 1):
                if rng.random() < 0.7:
                    c.execute('INSERT INTO worksheet_progress (user_id, week, answers, completed_at, updated_at) VALUES (?,?,?,?,?)',
                              (uid, w, '{}', int(now), int(now)))
            refresh_stats(c, uid)
            c.execute('UPDATE user_stats SET streak_days=?, last_active_day=?, last_active_at=?, attention_checks=?, attention_passed=? '
                      'WHERE user_id=?', (rng.randint(0, 9), time.strftime('%Y-%m-%d'), int(now - rng.uniform(0, 3) * 86400),
                                          rng.randint(0, 6), rng.randint(0, 5), uid))
    print('Demo learners:', count)


def reset_password(email):
    import secrets
    db.init(CONTENT)
    row = db.one('SELECT id FROM users WHERE email=?', (email.strip().lower(),))
    if not row:
        raise SystemExit('No account with that email.')
    temp = '-'.join(secrets.token_hex(2) for _ in range(3))      # e.g. 3f2a-91c0-7be4: easy to read out
    db.run('UPDATE users SET password_hash=? WHERE id=?', (security.hash_password(temp), row['id']))
    db.run('DELETE FROM sessions WHERE user_id=?', (row['id'],))
    db.audit(row['id'], 'password_reset_by_admin')
    print('Temporary password (share it privately; she can change it under Settings):', temp)


def reset_demo():
    db.init(CONTENT)
    db.run('DELETE FROM users WHERE is_demo=1')
    print('Demo learners removed.')


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest='cmd', required=True)
    a = sub.add_parser('create-admin'); a.add_argument('--email', required=True); a.add_argument('--name', default='Admin')
    s = sub.add_parser('seed-demo'); s.add_argument('--count', type=int, default=12)
    sub.add_parser('reset-demo')
    r = sub.add_parser('reset-password'); r.add_argument('--email', required=True)
    args = p.parse_args()
    if args.cmd == 'create-admin':
        create_admin(args.email, args.name)
    elif args.cmd == 'reset-password':
        reset_password(args.email)
    elif args.cmd == 'seed-demo':
        seed_demo(args.count)
    else:
        reset_demo()
