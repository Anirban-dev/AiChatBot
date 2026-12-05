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
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "AiCalls"))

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
    if name == "math":
        return result.get("exit_code") == 0 and "403421585110031.25" in stdout
    if name == "network":
        return result.get("exit_code") != 0
    if name == "timeout":
        return bool(result.get("timed_out"))
    return False


async def main() -> int:
    failures = 0
    for name, code in TESTS:
        result = await run_python(code)
        ok = passed(name, result)
        failures += 0 if ok else 1
        print(f"[{'PASS' if ok else 'FAIL'}] {name}")
        print(json.dumps(result, indent=2))
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
