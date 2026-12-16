"""Client-side (browser WebAssembly) Python execution bridge.

The LLM `run_python` tool is executed by the user browser with Pyodide
(CPython compiled to WebAssembly). This module tracks in-flight tool calls and
the server-side wait/timeout. The browser receives the code in the ``tool`` SSE
event (status=running) and posts the result back to ``POST /agent/tool-result``.
"""

from __future__ import annotations

import asyncio
import os

MAX_OUTPUT_CHARS = int(os.getenv("CLIENT_PYTHON_MAX_OUTPUT", "4000"))
MAX_CODE_CHARS = int(os.getenv("CLIENT_PYTHON_MAX_CODE", "20000"))
TIMEOUT_SECONDS = float(os.getenv("CLIENT_PYTHON_TIMEOUT", "60"))

_TRUNCATION_MARKER = "\n...[output truncated]"

# (chat_id, tool_call_id) -> future resolved by the browser callback.
_pending: dict[tuple[str, str], asyncio.Future] = {}


def _clip(text: str, budget: int) -> str:
    if len(text) <= budget:
        return text
    if budget <= len(_TRUNCATION_MARKER):
        return text[:budget]
    return text[: budget - len(_TRUNCATION_MARKER)] + _TRUNCATION_MARKER


def _truncate(stdout: str, stderr: str) -> tuple[str, str]:
    """Cap the combined stdout+stderr budget, stdout first."""
    if len(stdout) + len(stderr) <= MAX_OUTPUT_CHARS:
        return stdout, stderr
    out = _clip(stdout, MAX_OUTPUT_CHARS)
    remaining = MAX_OUTPUT_CHARS - len(out)
    return out, _clip(stderr, remaining)


def _unavailable(message: str, exit_code: int = 127, timed_out: bool = False) -> dict[str, object]:
    return {"stdout": "", "stderr": message, "exit_code": exit_code, "timed_out": timed_out}


async def run_client_python(chat_id: str, tool_call_id: str, code: str) -> dict[str, object]:
    """Wait for the browser to execute one snippet and return its output.

    The browser owns the actual CPython/WASM runtime. If the tab is closed or
    never answers, the wait fails closed with a clear error instead of falling
    back to any server-side execution.
    """
    if not isinstance(code, str) or not code.strip():
        return _unavailable("No Python code was provided.", exit_code=2)

    if len(code) > MAX_CODE_CHARS:
        return _unavailable(
            f"Python code is too large ({len(code)} chars); the limit is {MAX_CODE_CHARS}.",
            exit_code=2,
        )

    key = (str(chat_id), str(tool_call_id))
    loop = asyncio.get_running_loop()
    future: asyncio.Future = loop.create_future()
    _pending[key] = future

    try:
        raw = await asyncio.wait_for(future, timeout=TIMEOUT_SECONDS)
    except asyncio.TimeoutError:
        return _unavailable(
            "Python sandbox unavailable: the browser did not return a result within "
            f"{TIMEOUT_SECONDS:g}s. Keep this chat tab open while the assistant runs Python.",
            exit_code=124,
            timed_out=True,
        )
    finally:
        _pending.pop(key, None)

    payload = raw if isinstance(raw, dict) else {}

    stdout = payload.get("stdout")
    stderr = payload.get("stderr")
    stdout = stdout if isinstance(stdout, str) else ""
    stderr = stderr if isinstance(stderr, str) else ""

    try:
        exit_code = int(payload.get("exit_code", 1))
    except (TypeError, ValueError):
        exit_code = 1

    timed_out = bool(payload.get("timed_out", False))
    if timed_out:
        exit_code = 124

    stdout, stderr = _truncate(stdout, stderr)
    return {
        "stdout": stdout,
        "stderr": stderr,
        "exit_code": exit_code,
        "timed_out": timed_out,
    }


def resolve_client_python(chat_id: str, tool_call_id: str, payload: dict) -> bool:
    """Resolve a pending browser execution. Returns False for unknown calls."""
    key = (str(chat_id), str(tool_call_id))
    future = _pending.get(key)
    if future is None or future.done():
        return False
    future.set_result(dict(payload))
    return True
