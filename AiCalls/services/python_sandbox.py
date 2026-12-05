"""Hardened, ephemeral Docker sandbox for LLM-requested Python execution.

The model's code is sent on stdin to a throwaway ``python -I -`` container.
No host path is mounted. Every run enforces the same isolation profile:

  --rm, --runtime=runsc (gVisor; omitted only by the dev fallback),
  --network=none, --read-only,
  --tmpfs /tmp:rw,noexec,nosuid,size=16m, 128m RAM (no swap), 0.5 CPU,
  32 PIDs, all capabilities dropped, no-new-privileges, non-root UID/GID 1000,
  and a hard 10s wall-clock timeout.

The sandbox is fail-closed by default: if the Docker daemon does not advertise
the ``runsc`` (gVisor) OCI runtime, the run is refused with exit code 126
rather than silently falling back to ``runc``.

Development fallback (three locks, all required):
  1. ``runsc`` is not registered on the daemon (if it is, gVisor always wins),
  2. ``SANDBOX_DEV_ALLOW_RUNC=1`` is explicitly set, and
  3. neither ``APP_ENV`` nor ``ENV`` is ``production``.
Only then is ``--runtime`` omitted so Docker uses its default ``runc``. Every
other hardening flag is still applied and a warning is logged. Production can
never take this path.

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
# gVisor OCI runtime. gVisor always wins when the daemon advertises it.
SANDBOX_RUNTIME = "runsc"
# Docker's default runtime, used only by the dev-only 3-lock fallback below.
DEV_RUNTIME = "runc"
DEV_ALLOW_RUNC_ENV = "SANDBOX_DEV_ALLOW_RUNC"
TIMEOUT_SECONDS = float(os.getenv("PYTHON_SANDBOX_TIMEOUT", "10"))
MAX_OUTPUT_CHARS = int(os.getenv("PYTHON_SANDBOX_MAX_OUTPUT", "4000"))
MAX_CODE_CHARS = int(os.getenv("PYTHON_SANDBOX_MAX_CODE", "20000"))
MAX_CONCURRENCY = max(1, int(os.getenv("PYTHON_SANDBOX_MAX_CONCURRENCY", "2")))
QUEUE_TIMEOUT_SECONDS = float(os.getenv("PYTHON_SANDBOX_QUEUE_TIMEOUT", "2"))

_sandbox_slots = asyncio.Semaphore(MAX_CONCURRENCY)
# None = not probed yet, True/False = cached daemon capability.
_runsc_registered: bool | None = None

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
    """Return True if the Docker daemon advertises the gVisor runtime.

    The probe result is cached for the process lifetime so normal requests pay
    no extra latency. Any error is treated as unavailable; the caller then
    applies the 3-lock fallback gate.
    """
    global _runsc_registered
    if _runsc_registered is not None:
        return _runsc_registered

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
        _runsc_registered = False
        return False

    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=5)
    except asyncio.TimeoutError:
        with contextlib.suppress(Exception):
            proc.kill()
        _log.error("[PythonSandbox] Docker runtime query timed out")
        _runsc_registered = False
        return False

    if proc.returncode != 0:
        _log.error(
            "[PythonSandbox] Docker runtime query failed (exit %s)", proc.returncode
        )
        _runsc_registered = False
        return False

    try:
        runtimes = json.loads(out.decode("utf-8", errors="replace") or "{}")
    except json.JSONDecodeError:
        _log.error("[PythonSandbox] Docker runtime query returned invalid JSON")
        _runsc_registered = False
        return False

    _runsc_registered = isinstance(runtimes, dict) and SANDBOX_RUNTIME in runtimes
    return _runsc_registered


def _is_production() -> bool:
    """True when APP_ENV or ENV is 'production' (case-insensitive)."""
    return any(
        (os.getenv(name) or "").strip().lower() == "production"
        for name in ("APP_ENV", "ENV")
    )


def _resolve_runtime(runsc_available: bool) -> tuple[str | None, str | None]:
    """Apply the three-lock gate and return ``(runtime, refusal_message)``.

    Lock 1: gVisor always wins when the daemon advertises it.
    Lock 2: the dev fallback needs ``SANDBOX_DEV_ALLOW_RUNC=1``.
    Lock 3: production always fails closed, even with the opt-in.
    """
    if runsc_available:
        return SANDBOX_RUNTIME, None

    if os.getenv(DEV_ALLOW_RUNC_ENV, "").strip() != "1":
        return None, (
            "Python sandbox unavailable: the 'runsc' (gVisor) OCI runtime is not "
            "registered on the Docker daemon. Refusing to fall back to runc."
        )

    if _is_production():
        return None, (
            "Python sandbox unavailable: the 'runsc' (gVisor) OCI runtime is not "
            "registered and APP_ENV/ENV is 'production'. Refusing to fall back "
            "to runc."
        )

    return DEV_RUNTIME, None


def _command(container_name: str, runtime: str = SANDBOX_RUNTIME) -> list[str]:
    """Build the complete docker-run command for one sandbox execution.

    ``--runtime`` is emitted only for gVisor. In the dev fallback it is omitted
    so Docker uses its default runtime (``runc``); every other hardening flag
    is identical.
    """
    cmd = [DOCKER_BIN, "run", "--rm", "-i"]
    if runtime == SANDBOX_RUNTIME:
        cmd.append(f"--runtime={SANDBOX_RUNTIME}")
    cmd += [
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
    return cmd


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

    runtime, refusal = _resolve_runtime(await _runsc_available())
    if refusal:
        return _unavailable(refusal, exit_code=126)

    container_name = f"aicalls-python-{uuid.uuid4().hex[:12]}"
    if runtime == DEV_RUNTIME:
        _log.warning(
            "[PythonSandbox] DEV FALLBACK ACTIVE: runsc is not registered; running "
            "container %s with Docker's default runc runtime. All other hardening "
            "flags are still enforced. Never enable %s in production.",
            container_name,
            DEV_ALLOW_RUNC_ENV,
        )
    payload = code if code.endswith("\n") else code + "\n"

    try:
        proc = await asyncio.create_subprocess_exec(
            *_command(container_name, runtime),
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
    if runtime == SANDBOX_RUNTIME and (
        "unknown runtime" in lowered
        or (SANDBOX_RUNTIME in lowered and "not found" in lowered)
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