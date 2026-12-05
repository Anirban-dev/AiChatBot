"""Hardened, ephemeral Docker sandbox for LLM-requested Python execution.

The model's code is sent on stdin to a throwaway ``python -I -`` container.
No host path is mounted. Every run enforces the same isolation profile:

  --rm, --runtime=runsc (gVisor), --network=none, --read-only,
  --tmpfs /tmp:rw,noexec,nosuid,size=16m, 128m RAM (no swap), 0.5 CPU,
  32 PIDs, all capabilities dropped, no-new-privileges, non-root UID/GID 1000,
  and a hard 10s wall-clock timeout.

The sandbox fails closed: if the Docker daemon does not advertise the
``runsc`` (gVisor) OCI runtime, the run is refused rather than silently
falling back to ``runc``.

Only the standard library is available in the base sandbox image.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import shutil
import uuid

_log = logging.getLogger("python_sandbox")

SANDBOX_IMAGE = os.getenv("PYTHON_SANDBOX_IMAGE", "aicalls-sandbox:latest")
DOCKER_BIN = os.getenv("PYTHON_SANDBOX_DOCKER_BIN", "docker")
# gVisor OCI runtime. Hard-coded on purpose: there is no runc fallback.
SANDBOX_RUNTIME = "runsc"
TIMEOUT_SECONDS = float(os.getenv("PYTHON_SANDBOX_TIMEOUT", "10"))
MAX_OUTPUT_CHARS = int(os.getenv("PYTHON_SANDBOX_MAX_OUTPUT", "4000"))
MAX_CODE_CHARS = int(os.getenv("PYTHON_SANDBOX_MAX_CODE", "20000"))
MAX_CONCURRENCY = max(1, int(os.getenv("PYTHON_SANDBOX_MAX_CONCURRENCY", "2")))
QUEUE_TIMEOUT_SECONDS = float(os.getenv("PYTHON_SANDBOX_QUEUE_TIMEOUT", "2"))

_sandbox_slots = asyncio.Semaphore(MAX_CONCURRENCY)
_runtime_checked = False

# Read at most this much from each pipe. The model only ever sees
# MAX_OUTPUT_CHARS, so this prevents a print loop from exhausting app RAM.
_READ_CAP_BYTES = max(MAX_OUTPUT_CHARS * 4, 16384)
_TRUNCATION_MARKER = "\n...[output truncated]"


def _clip(text: str, budget: int) -> str:
    if len(text) <= budget:
        return text
    if budget <= len(_TRUNCATION_MARKER):
        return text[:budget]
    return text[: budget - len(_TRUNCATION_MARKER)] + _TRUNCATION_MARKER


def _truncate(stdout: str, stderr: str) -> tuple[str, str]:
    """Cap the combined stdout+stderr at MAX_OUTPUT_CHARS, stdout first."""
    if len(stdout) + len(stderr) <= MAX_OUTPUT_CHARS:
        return stdout, stderr
    out = _clip(stdout, MAX_OUTPUT_CHARS)
    remaining = MAX_OUTPUT_CHARS - len(out)
    return out, _clip(stderr, remaining)


async def _read_capped(stream: asyncio.StreamReader | None, cap: int) -> bytes:
    """Read up to `cap` bytes, draining the rest without storing it.

    Draining prevents a chatty program from blocking on a full pipe while
    keeping the app's memory bounded no matter how much it prints.
    """
    if stream is None:
        return b""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await stream.read(8192)
        if not chunk:
            break
        if total < cap:
            take = chunk[: cap - total]
            chunks.append(take)
            total += len(take)
    return b"".join(chunks)


async def _force_remove(container_name: str) -> None:
    """Kill and remove a container after a timeout or CLI failure."""
    try:
        proc = await asyncio.create_subprocess_exec(
            DOCKER_BIN,
            "rm",
            "-f",
            container_name,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
        await asyncio.wait_for(proc.wait(), timeout=5)
    except Exception as exc:  # pragma: no cover - cleanup is best effort
        _log.warning("[PythonSandbox] force-remove failed for %s: %s", container_name, exc)


async def _runsc_available() -> bool:
    """Return True only if the Docker daemon advertises the gVisor runtime.

    The check is cached after the first success so normal requests pay no
    extra latency. Any error is treated as unavailable: the sandbox must never
    silently fall back to runc.
    """
    global _runtime_checked
    if _runtime_checked:
        return True

    try:
        proc = await asyncio.create_subprocess_exec(
            DOCKER_BIN,
            "info",
            "--format",
            "{{json .Runtimes}}",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
    except Exception as exc:
        _log.error("[PythonSandbox] could not query Docker runtimes: %s", exc)
        return False

    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=5)
    except asyncio.TimeoutError:
        with contextlib.suppress(Exception):
            proc.kill()
        _log.error("[PythonSandbox] Docker runtime query timed out")
        return False

    if proc.returncode != 0:
        _log.error(
            "[PythonSandbox] Docker runtime query failed (exit %s)", proc.returncode
        )
        return False

    try:
        runtimes = json.loads(out.decode("utf-8", errors="replace") or "{}")
    except json.JSONDecodeError:
        _log.error("[PythonSandbox] Docker runtime query returned invalid JSON")
        return False

    if isinstance(runtimes, dict) and SANDBOX_RUNTIME in runtimes:
        _runtime_checked = True
        return True

    return False


def _command(container_name: str) -> list[str]:
    """Build the complete docker-run command for one sandbox execution."""
    return [
        DOCKER_BIN,
        "run",
        "--rm",
        "-i",
        f"--runtime={SANDBOX_RUNTIME}",
        "--name",
        container_name,
        "--pull=never",
        "--network=none",
        "--read-only",
        "--tmpfs",
        "/tmp:rw,noexec,nosuid,size=16m",
        "--memory",
        "128m",
        "--memory-swap",
        "128m",
        "--cpus",
        "0.5",
        "--pids-limit",
        "32",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--user",
        "1000:1000",
        "--workdir",
        "/tmp",
        "--env",
        "PYTHONDONTWRITEBYTECODE=1",
        "--env",
        "PYTHONUNBUFFERED=1",
        "--env",
        "PYTHONUTF8=1",
        "--label",
        "aicalls.sandbox=1",
        SANDBOX_IMAGE,
        "python",
        "-I",
        "-",
    ]


def _unavailable(message: str, exit_code: int = 127) -> dict[str, object]:
    return {"stdout": "", "stderr": message, "exit_code": exit_code, "timed_out": False}


async def _run_python_container(code: str) -> dict[str, object]:
    """Run one Python snippet in a fresh, hardened sandbox container.

    The snippet is passed via stdin, so it never appears in the host process
    list and no host file is mounted into the container.

    Returns:
        ``{"stdout": str, "stderr": str, "exit_code": int, "timed_out": bool}``
    """
    if not isinstance(code, str) or not code.strip():
        return _unavailable("No Python code was provided.", exit_code=2)

    if len(code) > MAX_CODE_CHARS:
        return _unavailable(
            f"Python code is too large ({len(code)} chars); the limit is {MAX_CODE_CHARS}.",
            exit_code=2,
        )

    if not shutil.which(DOCKER_BIN):
        return _unavailable(
            "Python sandbox unavailable: the docker CLI is not installed in the AiCalls image."
        )

    if not await _runsc_available():
        return _unavailable(
            "Python sandbox unavailable: the 'runsc' (gVisor) OCI runtime is not "
            "registered on the Docker daemon. Refusing to fall back to runc.",
            exit_code=126,
        )

    container_name = f"aicalls-python-{uuid.uuid4().hex[:12]}"
    payload = code if code.endswith("\n") else code + "\n"

    try:
        proc = await asyncio.create_subprocess_exec(
            *_command(container_name),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
    except Exception as exc:
        _log.error("[PythonSandbox] could not start docker: %s", exc)
        return _unavailable(f"Python sandbox unavailable: {exc}")

    stdout_task = asyncio.create_task(_read_capped(proc.stdout, _READ_CAP_BYTES))
    stderr_task = asyncio.create_task(_read_capped(proc.stderr, _READ_CAP_BYTES))
    timed_out = False

    try:
        assert proc.stdin is not None
        proc.stdin.write(payload.encode("utf-8"))
        await proc.stdin.drain()
        proc.stdin.close()
        with contextlib.suppress(Exception):
            await proc.stdin.wait_closed()
        await asyncio.wait_for(proc.wait(), timeout=TIMEOUT_SECONDS)
    except asyncio.TimeoutError:
        timed_out = True
        _log.warning(
            "[PythonSandbox] wall-clock timeout after %.1fs; killing %s",
            TIMEOUT_SECONDS,
            container_name,
        )
        await _force_remove(container_name)
        if proc.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                proc.kill()
        with contextlib.suppress(asyncio.TimeoutError):
            await asyncio.wait_for(proc.wait(), timeout=3)
    except asyncio.CancelledError:
        # Client disconnected or the stream was stopped: never leave the
        # container running after the request is gone.
        _log.warning("[PythonSandbox] cancelled; killing %s", container_name)
        await _force_remove(container_name)
        if proc.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                proc.kill()
        stdout_task.cancel()
        stderr_task.cancel()
        raise
    except Exception as exc:
        _log.error("[PythonSandbox] execution error: %s", exc)
        await _force_remove(container_name)
        if proc.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                proc.kill()

    try:
        raw_out, raw_err = await asyncio.wait_for(
            asyncio.gather(stdout_task, stderr_task), timeout=3
        )
    except Exception:  # pragma: no cover - reader cleanup is best effort
        stdout_task.cancel()
        stderr_task.cancel()
        raw_out, raw_err = b"", b""

    stdout = raw_out.decode("utf-8", errors="replace")
    stderr = raw_err.decode("utf-8", errors="replace")

    if "Unable to find image" in stderr and "locally" in stderr:
        stderr = (
            f"Sandbox image '{SANDBOX_IMAGE}' is not available locally. Build it "
            f"from the repo root with: docker build -f AiCalls/Dockerfile.sandbox "
            f"-t {SANDBOX_IMAGE} AiCalls"
        )

    lowered = stderr.lower()
    if "unknown runtime" in lowered or (
        SANDBOX_RUNTIME in lowered and "not found" in lowered
    ):
        stderr = (
            "Python sandbox unavailable: the 'runsc' (gVisor) OCI runtime is not "
            "registered on the Docker daemon. Refusing to fall back to runc.\n"
            f"{stderr}"
        )

    stdout, stderr = _truncate(stdout, stderr)
    exit_code = 124 if timed_out else (proc.returncode if proc.returncode is not None else -1)

    return {
        "stdout": stdout,
        "stderr": stderr,
        "exit_code": exit_code,
        "timed_out": timed_out,
    }


async def run_python(code: str) -> dict[str, object]:
    """Run one Python snippet in a fresh, hardened sandbox container.

    A small process-wide semaphore caps concurrent containers so a burst of
    tool calls cannot exhaust the host (each container reserves 128 MB / 0.5 CPU).
    """
    try:
        await asyncio.wait_for(
            _sandbox_slots.acquire(), timeout=QUEUE_TIMEOUT_SECONDS
        )
    except asyncio.TimeoutError:
        return _unavailable(
            "Python sandbox is busy; please retry in a moment.",
            exit_code=429,
        )

    try:
        return await _run_python_container(code)
    finally:
        _sandbox_slots.release()