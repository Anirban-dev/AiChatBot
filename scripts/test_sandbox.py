#!/usr/bin/env python3
"""Smoke-test the hardened `run_python` sandbox.

Run from the repository root after building the sandbox image:

    uv run --no-sync --project AiCalls python scripts/test_sandbox.py
    # or
    npm run test:sandbox

Checks three things:
  * large arithmetic succeeds,
  * outbound network access fails,
  * an infinite loop is killed by the wall-clock timeout.

The root ``.env`` is loaded first (matching the app boot), so the sandbox gate
sees the same ``SANDBOX_DEV_ALLOW_RUNC`` / ``APP_ENV`` values as the service.
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "AiCalls"))

# Match AiCalls/config.py: load the shared root .env before importing the
# sandbox so both the gate variables and PYTHON_SANDBOX_* settings apply.
try:
    from dotenv import load_dotenv

    load_dotenv(dotenv_path=ROOT / ".env")
except ImportError:  # pragma: no cover - python-dotenv is a project dependency
    pass

from services.python_sandbox import run_python  # noqa: E402

TESTS = [
    ("math", "print((6875 * 8918 - 678 * 835) ** 1.8765)"),
    (
        "network",
        "import urllib.request\n"
        "print(urllib.request.urlopen('https://example.com', timeout=3).status)",
    ),
    ("timeout", "while True:\n    pass"),
]


def passed(name: str, result: dict[str, object]) -> bool:
    stdout = str(result.get("stdout", ""))
    exit_code = result.get("exit_code")
    if name == "math":
        return exit_code == 0 and "403421585110031.25" in stdout
    if name == "network":
        # 126 = sandbox never ran, 124 = timed out; neither proves egress is
        # blocked, so they must not count as a pass.
        return exit_code not in (0, 124, 126) and not result.get("timed_out")
    if name == "timeout":
        return bool(result.get("timed_out"))
    return False


async def main() -> int:
    failures = 0
    results: list[dict[str, object]] = []
    for name, code in TESTS:
        result = await run_python(code)
        results.append(result)
        ok = passed(name, result)
        failures += 0 if ok else 1
        print(f"[{'PASS' if ok else 'FAIL'}] {name}")
        print(json.dumps(result, indent=2))

    if results and all(
        "Refusing to fall back to runc" in str(r.get("stderr", "")) for r in results
    ):
        print(
            "\nSandbox unavailable: the runtime gate refused to run.\n"
            "In the dev workspace (no runsc) enable the fallback:\n"
            "  SANDBOX_DEV_ALLOW_RUNC=1 APP_ENV=development npm run test:sandbox\n"
            "or set both in the root .env and re-run."
        )
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
