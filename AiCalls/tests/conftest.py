"""Shared pytest configuration for the AiCalls unit tests.

Environment defaults are set before test modules import application code, so
modules that read env vars at import time (Redis, Mongo, encryption) work in CI
without a real .env file or running services.
"""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379")
os.environ.setdefault("MONGO_URI", "mongodb://localhost:27017/aicalls_test")
os.environ.setdefault("ENCRYPTION_KEY", "test-encryption-key")
