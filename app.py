"""Entrypoint for hosts that look for a top-level `app` (Vercel, etc.). Locally, run:
    python -m uvicorn server.main:app --port 5391
"""
from server.main import app  # noqa: F401
