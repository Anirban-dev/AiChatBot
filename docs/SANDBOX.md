# Python Sandbox (`run_python`) - Developer Guide

The `run_python` tool executes LLM-supplied Python in a throwaway Docker
container. This document covers the runtime architecture, the security model,
the three-lock development fallback, the build/test scripts, the dev dependency Compose
file, testing, and troubleshooting.

> Default posture: **fail closed**. If the Docker daemon does not advertise the
> gVisor (`runsc`) runtime, the sandbox returns exit code `126` with the message
> `Refusing to fall back to runc`.

## 1. Architecture

Two independent Docker daemons are involved. They never share a socket.

### Production / host (`oci-vcin`)

```text
AiCalls (container or host process)
   |  /var/run/docker.sock
   v
host Docker daemon  -- runtimes: runc, runsc, sysbox-runc
   |  --runtime=runsc
   v
gVisor sandbox container (aicalls-sandbox:latest)
```

- `runsc` (gVisor) is installed on the host.
- `aicalls-sandbox:latest` is built on the host daemon.
- AiCalls mounts the host Docker socket so it can create the ephemeral sandbox
  container.

### Development workspace (`dev@workspace`)

```text
AiCalls (run inside dev@workspace)
   |  inner /var/run/docker.sock
   v
workspace DinD daemon  -- runtimes: runc, io.containerd.runc.v2 (no runsc)
   |  default runc (dev fallback only)
   v
sandbox container (aicalls-sandbox:latest)
```

- The workspace is a Sysbox-isolated container with its **own** Docker daemon.
  The workspace container itself is launched by the host's `sysbox-runc`; the
  inner daemon advertises only `runc` / `io.containerd.runc.v2` and has no
  `runsc`.
- That daemon has no `runsc`; installing gVisor there is unsupported.
- Build the sandbox image in the inner daemon for local tests.
- The **host socket is never mounted into the workspace**: doing so would give
  the dev container root-equivalent control of the host and collapse the
  isolation boundary Sysbox provides.

### Why two images?

`--pull=never` is enforced, so the daemon the app talks to must already have
`aicalls-sandbox:latest`. Build it once per daemon:

```bash
# host daemon (production)
npm run build:sandbox

# workspace DinD (from the host shell)
docker exec -u 1002 workspace bash -lc \
  'cd /workspace/Codes/Projects/AiChatBot && npm run build:sandbox'
```

Inside `dev@workspace`, run `npm run build:sandbox` directly. Both forms
wrap `docker build -f AiCalls/Dockerfile.sandbox -t aicalls-sandbox:latest AiCalls`.

## 2. Execution flow

1. `tools/run_python.py` calls `services/python_sandbox.run_python(code)`.
2. A process-wide semaphore caps concurrent sandboxes
   (`PYTHON_SANDBOX_MAX_CONCURRENCY`, default 2; queue wait
   `PYTHON_SANDBOX_QUEUE_TIMEOUT`, default 2s).
3. Input validation: non-empty and <= `PYTHON_SANDBOX_MAX_CODE` (20,000 chars).
4. Runtime gate: probe `docker info --format '{{json .Runtimes}}'` once, apply
   the three locks, then use `runsc`, use `runc`, or return `126`.
5. `docker run` with the hardened profile; the code is written to stdin.
6. stdout/stderr are drained with a byte cap; the model sees at most
   `PYTHON_SANDBOX_MAX_OUTPUT` (4,000 chars).
7. On timeout the container is force-removed and `exit_code=124` is returned.

## 3. The three-lock dev fallback

The fallback exists only so the workspace DinD can run tests without gVisor.
All three locks must pass; the default is fail-closed.

| Lock | Condition | Behaviour |
|---|---|---|
| 1 - Prefer gVisor | `runsc` is registered on the daemon | Always `--runtime=runsc`, ignoring every env var |
| 2 - Explicit opt-in | `runsc` absent and `SANDBOX_DEV_ALLOW_RUNC=1` | Fallback becomes eligible |
| 3 - Production block | `APP_ENV` or `ENV` equals `production` (case-insensitive) | Always exit `126`, even with lock 2 set |

Truth table:

| runsc on daemon | `SANDBOX_DEV_ALLOW_RUNC` | `APP_ENV` / `ENV` | Result |
|---|---|---|---|
| yes | any | any | `runsc` |
| no | unset / not `1` | any | exit `126` |
| no | `1` | `production` | exit `126` |
| no | `1` | not production | `runc` + warning |

When the fallback is active the command omits `--runtime` (Docker's default is
`runc`) and logs:

```text
[PythonSandbox] DEV FALLBACK ACTIVE: runsc is not registered; running container
aicalls-python-... with Docker's default runc runtime. All other hardening flags
are still enforced. Never enable SANDBOX_DEV_ALLOW_RUNC in production.
```

Everything else is unchanged: `--network=none`, `--read-only`, `--tmpfs`,
`--cap-drop ALL`, `--security-opt no-new-privileges`, `--user 1000:1000`,
memory/CPU/PID limits, the timeout, and the output cap.

## 4. Enabling production mode properly

Production means all four things are true:

1. the host Docker daemon advertises `runsc`,
2. `aicalls-sandbox:latest` is built on that same daemon,
3. `APP_ENV=production` (or `ENV=production`) is set for AiCalls, and
4. `SANDBOX_DEV_ALLOW_RUNC` is unset (or `0`).

### 4.1 Register gVisor on the host daemon

Run these on the host, not inside `dev@workspace`:

```bash
# 1. Install runsc and note the binary path (usually /usr/bin/runsc).
runsc --version
command -v runsc

# 2. Back up the daemon config before editing it.
sudo cp /etc/docker/daemon.json /etc/docker/daemon.json.bak
```

Merge this into `/etc/docker/daemon.json` (keep any existing keys):

```json
{
  "runtimes": {
    "runsc": {
      "path": "/usr/bin/runsc"
    }
  }
}
```

```bash
# 3. Restart Docker and confirm the daemon advertises runsc.
sudo systemctl restart docker
docker info --format '{{json .Runtimes}}'
# {"runc":...,"runsc":{"path":"/usr/bin/runsc"},...}
```

If `runsc` is not in that output, stop: the app will fail closed with `126`.

### 4.2 Build the sandbox image on the same daemon

`--pull=never` is enforced, so the image must already exist locally on the
daemon AiCalls talks to. Building it only in the workspace DinD does not help
the host.

```bash
npm run build:sandbox
# equivalent:
docker build -f AiCalls/Dockerfile.sandbox -t aicalls-sandbox:latest AiCalls

docker images aicalls-sandbox
```

### 4.3 Set the production environment

In the production `.env` (or the `aicalls` service environment):

```dotenv
APP_ENV=production
# ENV=production is an alias; either one is enough.
# SANDBOX_DEV_ALLOW_RUNC must be unset or 0.
```

If AiCalls runs in Compose, also make sure the `aicalls` service mounts
`/var/run/docker.sock` and receives `APP_ENV=production` (from `.env` or its
`environment:` list).

Never set `SANDBOX_DEV_ALLOW_RUNC=1` in production. Even if it is set, lock 1
still forces `runsc` when the daemon advertises it, and lock 3 blocks the
fallback when `APP_ENV`/`ENV` is `production`.

### 4.4 Verify before trusting it

```bash
# 1. The daemon advertises gVisor.
docker info --format '{{json .Runtimes}}' | grep -o runsc

# 2. The image exists on that daemon.
docker images aicalls-sandbox

# 3. A container really runs on gVisor, not the host kernel.
docker run --rm --runtime=runsc aicalls-sandbox:latest cat /proc/version
# Linux version 4.19.0-gvisor ...

# 4. The app-path smoke test passes.
npm run test:sandbox
```

Expected for step 4: `[PASS] math`, `[PASS] network`, `[PASS] timeout`,
exit `0`, and **no** `DEV FALLBACK ACTIVE` warning.

If you see `DEV FALLBACK ACTIVE`, the app is not reaching `runsc` - check the
socket and the daemon, not the code. If you see `126`, the gate failed closed
as designed; fix the daemon registration before retrying.

### 4.5 Production invariants

| Requirement | Check |
|---|---|
| `runsc` registered on the daemon AiCalls uses | `docker info --format '{{json .Runtimes}}'` |
| Sandbox image built on that daemon | `docker images aicalls-sandbox` |
| `APP_ENV=production` (or `ENV=production`) | `docker compose exec aicalls printenv APP_ENV` |
| `SANDBOX_DEV_ALLOW_RUNC` unset/0 | `docker compose exec aicalls printenv SANDBOX_DEV_ALLOW_RUNC` |
| Smoke test passes without the fallback warning | `npm run test:sandbox` |

## 5. Security model (defense in depth)

| Layer | Control | Purpose |
|---|---|---|
| Runtime | `--runtime=runsc` (gVisor) | User-space kernel; drastically reduces host kernel attack surface. Dev fallback only when all locks pass. |
| Network | `--network=none` | No DNS, no egress, no lateral movement. |
| Filesystem | `--read-only` | Root filesystem cannot be modified. |
| Scratch | `--tmpfs /tmp:rw,noexec,nosuid,size=16m` | Small writable area; no exec, no setuid. |
| Memory | `--memory 128m --memory-swap 128m` | Hard RAM cap, swap disabled. |
| CPU | `--cpus 0.5` | Caps CPU consumption. |
| Processes | `--pids-limit 32` | Blocks fork bombs. |
| Capabilities | `--cap-drop ALL` | No Linux capabilities. |
| Privilege escalation | `--security-opt no-new-privileges` | Blocks setuid/setgid escalation. |
| User | `--user 1000:1000` | Non-root inside the container. |
| Mounts | none | No host paths, no socket, no volumes. |
| Image | `--pull=never` + minimal `python:3.12-slim` | No surprise pulls; small attack surface. |
| Input | stdin (`python -I -`) | Code never appears in the host process list. |
| Time | 10s wall clock (default) | Kills infinite loops; container force-removed. |
| Output | 4,000 chars | Bounded memory/response size. |
| Concurrency | 2 | Prevents sandbox flooding. |
| Gate | 3 locks | Production can never run `runc`. |

## 6. Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `SANDBOX_DEV_ALLOW_RUNC` | unset | Dev-only. Must be exactly `1` to allow `runc` when `runsc` is absent. |
| `APP_ENV` | unset | `production` (case-insensitive) forces fail-closed. |
| `ENV` | unset | Alias for `APP_ENV`; either set to `production` blocks the fallback. |
| `PYTHON_SANDBOX_IMAGE` | `aicalls-sandbox:latest` | Sandbox image name. |
| `PYTHON_SANDBOX_DOCKER_BIN` | `docker` | Docker CLI binary. |
| `PYTHON_SANDBOX_TIMEOUT` | `10` | Wall-clock seconds per run. |
| `PYTHON_SANDBOX_MAX_OUTPUT` | `4000` | Max returned stdout+stderr chars. |
| `PYTHON_SANDBOX_MAX_CODE` | `20000` | Max input code chars. |
| `PYTHON_SANDBOX_MAX_CONCURRENCY` | `2` | Concurrent sandbox containers. |
| `PYTHON_SANDBOX_QUEUE_TIMEOUT` | `2` | Seconds to wait for a slot. |

### `.env` examples

Local development in `dev@workspace` (no `runsc` in the inner daemon):

```dotenv
APP_ENV=development
SANDBOX_DEV_ALLOW_RUNC=1
```

Production / host (gVisor required):

```dotenv
APP_ENV=production
# SANDBOX_DEV_ALLOW_RUNC must be unset (or 0)
```

Use one block per environment. `ENV` is an alias for `APP_ENV`; setting either
to `production` is enough. Host development with `runsc` installed needs no
fallback variable - the gate selects `runsc` regardless.

> `SANDBOX_DEV_ALLOW_RUNC` is read at call time. Changing `.env` requires
> restarting the AiCalls process (the app loads `.env` at startup).

## 7. Scripts, images, and the dev compose file

### 7.1 Scripts

| Command | What it does |
|---|---|
| `npm run build:sandbox` | Builds `aicalls-sandbox:latest` from `AiCalls/Dockerfile.sandbox` on the **current** Docker daemon. |
| `./scripts/build-sandbox.sh` | Same build as a shell wrapper. Resolves the repo root itself and honours `PYTHON_SANDBOX_IMAGE`. |
| `npm run test:sandbox` | Runs the smoke test through `uv`: `uv run --no-sync --project AiCalls python scripts/test_sandbox.py`. |
| `python scripts/test_sandbox.py` | Same smoke test without `uv` (or `AiCalls/.venv/bin/python scripts/test_sandbox.py`). |

The smoke test runs three cases and exits non-zero if any fails:

| Case | Expected result |
|---|---|
| `math` | exit `0`, stdout contains the exact large-number result |
| `network` | non-zero exit (no DNS / no egress) |
| `timeout` | `timed_out: true`, exit `124` after the wall clock |

Nothing in the application imports these scripts; they are operator tooling.

### 7.2 Image lifecycle - never built automatically

The sandbox image is **not** built on first use. `services/python_sandbox.py`
always runs `docker run ... --pull=never` and never calls `docker build`.

Consequences:

- The daemon the app talks to must already contain `aicalls-sandbox:latest`.
- If the image is missing, `run_python` returns a normal tool result (it does not
  crash): `Sandbox image 'aicalls-sandbox:latest' is not available locally ...`.
- `docker compose up` builds the **AiCalls app** image only; the sandbox image is
  separate by design.
- Each daemon has its own image store. Building on the host does not populate the
  workspace DinD, and vice versa. Build once on whichever daemon AiCalls uses.

Rebuild only when `AiCalls/Dockerfile.sandbox` changes:

```bash
npm run build:sandbox
# equivalent:
docker build -f AiCalls/Dockerfile.sandbox -t aicalls-sandbox:latest AiCalls
```

### 7.3 Dev dependency compose (`docker-compose.dev.yaml`)

`docker-compose.dev.yaml` is a standalone stack for the **supporting services
only** - Redis, Qdrant, MongoDB, SearXNG and Crawl4AI. It has no `build:`
sections and does not start the frontend, backend or AiCalls; run those locally
with `npm run dev` / `uv run main.py`.

```bash
# Start the dependencies.
docker compose -f docker-compose.dev.yaml up -d

# Check them.
docker compose -f docker-compose.dev.yaml ps

# Stop them (data stays in the named volumes).
docker compose -f docker-compose.dev.yaml down
```

The services bind to `127.0.0.1` only. When the apps run on the host, point
`.env` at those ports:

```dotenv
REDIS_URL=redis://localhost:6379
QDRANT_URL=http://localhost:6333
SEARXNG_URL=http://localhost:8888
CRAWL4AI_URL=http://localhost:11235
MONGO_URI=mongodb://localhost:27017/AiAssistant
```

When the apps run inside Compose instead, use the service names (`redis`,
`qdrant`, `searxng`, `crawl4ai`, `mongodb`) as in the base
`docker-compose.yaml`.

The dev compose file does **not** enable the sandbox fallback. That is an
application setting, so put it in `.env` (loaded by both local and container
runs):

```dotenv
APP_ENV=development
SANDBOX_DEV_ALLOW_RUNC=1
```

How the three locks are satisfied:

| Lock | Source |
|---|---|
| 1 - gVisor wins if present | The workspace DinD has no `runsc`, so lock 1 does not trigger |
| 2 - explicit opt-in | `SANDBOX_DEV_ALLOW_RUNC=1` in `.env` |
| 3 - production block | `APP_ENV=development` in `.env` |

Caveats:

- Never deploy with `SANDBOX_DEV_ALLOW_RUNC=1` or `APP_ENV=development` in
  production. Lock 3 still blocks the fallback when `APP_ENV`/`ENV` is
  `production`, but the opt-in does not belong there.
- On a host with `runsc`, do not set the opt-in; gVisor is selected
  automatically.
- The dev compose stack is for local dependencies only; it never builds the
  AiCalls or sandbox images. Build those separately (section 7.2).

## 8. Developer testing guide

Run everything from the repository root (`AiChatBot/`).

### 8.1 Unit tests (no Docker required)

These exercise the gate and the command builder directly:

```bash
AiCalls/.venv/bin/python - <<'PY'
import os, sys
sys.path.insert(0, "AiCalls")
import services.python_sandbox as ps

def env(**kw):
    for k in ("SANDBOX_DEV_ALLOW_RUNC", "APP_ENV", "ENV"):
        os.environ.pop(k, None)
    os.environ.update({k: v for k, v in kw.items() if v is not None})

# Lock 1: gVisor wins even with the dev opt-in and production set.
env(SANDBOX_DEV_ALLOW_RUNC="1", APP_ENV="production")
assert ps._resolve_runtime(True) == ("runsc", None)
assert "--runtime=runsc" in ps._command("t", "runsc")

# Lock 2: no opt-in -> fail closed.
env()
runtime, msg = ps._resolve_runtime(False)
assert runtime is None and "Refusing to fall back to runc" in msg

# Lock 3: production -> fail closed even with the opt-in (case-insensitive).
env(SANDBOX_DEV_ALLOW_RUNC="1", APP_ENV="Production")
runtime, msg = ps._resolve_runtime(False)
assert runtime is None and "production" in msg

# All locks pass -> runc, and the runtime flag is omitted.
env(SANDBOX_DEV_ALLOW_RUNC="1", APP_ENV="development")
assert ps._resolve_runtime(False) == ("runc", None)
assert not any(a.startswith("--runtime") for a in ps._command("t", "runc"))

print("gate unit tests passed")
PY
```

### 8.2 End-to-end: fail-closed (no `runsc`, no opt-in)

```bash
env -u SANDBOX_DEV_ALLOW_RUNC -u APP_ENV -u ENV \
  AiCalls/.venv/bin/python - <<'PY'
import asyncio, json, sys
sys.path.insert(0, "AiCalls")
from services.python_sandbox import run_python
print(json.dumps(asyncio.run(run_python("print(6 * 7)")), indent=2))
PY
```

Expected: `exit_code: 126` and `Refusing to fall back to runc`.

### 8.3 End-to-end: production lock

```bash
env -u ENV SANDBOX_DEV_ALLOW_RUNC=1 APP_ENV=production \
  AiCalls/.venv/bin/python - <<'PY'
import asyncio, json, sys
sys.path.insert(0, "AiCalls")
from services.python_sandbox import run_python
print(json.dumps(asyncio.run(run_python("print(6 * 7)")), indent=2))
PY
```

Expected: `exit_code: 126` and a `production` refusal.

### 8.4 End-to-end: dev fallback (math, network, timeout)

```bash
env -u APP_ENV -u ENV SANDBOX_DEV_ALLOW_RUNC=1 \
  AiCalls/.venv/bin/python scripts/test_sandbox.py
```

Expected: `[PASS] math`, `[PASS] network`, `[PASS] timeout`, exit `0`, plus the
`DEV FALLBACK ACTIVE` warning.

The script loads the root `.env` before importing the sandbox, matching the app
boot. Putting the gate variables in `.env` therefore works without a prefix;
inline environment variables still take precedence.

### 8.5 Host verification (gVisor)

With the host daemon:

```bash
python3 scripts/test_sandbox.py
```

and confirm the runtime:

```bash
docker run --rm --runtime=runsc aicalls-sandbox:latest cat /proc/version
# Linux version 4.19.0-gvisor ...
```

## 9. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `exit_code: 126` + `Refusing to fall back to runc` | `runsc` not registered and no dev opt-in | Host: install/register `runsc`. Dev: set `SANDBOX_DEV_ALLOW_RUNC=1` and keep `APP_ENV` not production (in `.env` or inline). |
| All three smoke tests return `126` | The test ran without the dev opt-in | The script prints the exact command; set the two gate variables in `.env` and re-run. |
| `exit_code: 126` + `APP_ENV/ENV is 'production'` | Production lock | Unset `APP_ENV`/`ENV` only in dev. Production must use the host gVisor daemon. |
| `Sandbox image 'aicalls-sandbox:latest' is not available locally` | Image missing on the daemon the app uses | Build it on that daemon (host vs workspace DinD). `--pull=never` blocks auto-pull. |
| `unknown runtime runsc` | Runtime name/path mismatch | Check `docker info --format '{{json .Runtimes}}'`; verify `/usr/bin/runsc`. |
| `exit_code: 124` / `timed_out: true` | Code exceeded the wall clock | Optimize the code or raise `PYTHON_SANDBOX_TIMEOUT` cautiously. |
| `exit_code: 429` | Concurrency slots busy | Retry, or raise `PYTHON_SANDBOX_MAX_CONCURRENCY`. |
| `docker CLI is not installed` | `docker` not on PATH in the AiCalls image | Use the provided `AiCalls/Dockerfile` (installs the CLI). |
| Leftover `aicalls-python-*` containers | Timeout/cancel cleanup failed | `docker ps -a --filter label=aicalls.sandbox=1`, then `docker rm -f <name>`. |

## 10. Rollback

- **Disable the dev fallback:** unset `SANDBOX_DEV_ALLOW_RUNC` and restart
  AiCalls. The sandbox returns to strict fail-closed.
- **Force fail-closed immediately:** set `APP_ENV=production` (or
  `ENV=production`) and restart.
- **Revert the code:** `git revert <commit>` or restore the previous
  `AiCalls/services/python_sandbox.py`.
- **Remove the dev image (optional):**
  `docker exec -u 1002 workspace bash -lc 'docker rmi aicalls-sandbox:latest'`.
- **Host gVisor:** do not remove `runsc` from the host daemon; if you must,
  restore the `daemon.json` backup and restart Docker.

## 11. File map

| Path | Role |
|---|---|
| `AiCalls/services/python_sandbox.py` | Runtime gate, command builder, execution, timeout/cleanup |
| `AiCalls/tools/run_python.py` | LangChain tool wrapper |
| `AiCalls/Dockerfile.sandbox` | Minimal stdlib-only sandbox image |
| `scripts/test_sandbox.py` | Math / network / timeout smoke test |
| `scripts/build-sandbox.sh` | Builds the sandbox image |
| `docker-compose.dev.yaml` | Dev-only dependency stack (Redis, Qdrant, MongoDB, SearXNG, Crawl4AI) |
| `AiCalls/Dockerfile` | AiCalls app image (includes Docker CLI) |