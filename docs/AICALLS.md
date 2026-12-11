# AiCalls

FastAPI service that runs the conversational agent for AiChatBot. It owns the
tool loop, provider routing (LiteLLM), document ingestion and the hardened
Python sandbox used by the `run_python` tool.

## Layout

| Path | Purpose |
|---|---|
| `main.py` | FastAPI app entry point |
| `routes/` | `chat`, `critiq`, `llmlite`, health/metrics |
| `services/vector_store/` | Qdrant client, collections, ingestion, retrieval, diagnostics |
| `services/python_sandbox.py` | Hardened Docker execution for `run_python` |
| `tools/` | LangChain tools: `web_search`, `scrape_url`, `vector_db_search`, `run_python` |
| `tools/registry.py` | Tool registration and per-mode schemas |
| `tools/guard.py` | Per-request duplicate/failure/runaway tool guard |
| `lib/litellm_config.py` | Provider router and structured LLM logging |
| `Dockerfile` | AiCalls app image (includes the Docker CLI) |
| `Dockerfile.sandbox` | Minimal stdlib-only image for `run_python` |

## Tools

- `web_search` - SearXNG search
- `scrape_url` - Crawl4AI page extraction
- `vector_db_search` - only offered when the chat has indexed documents
- `run_python` - exact calculations in an ephemeral Docker container

`small` mode gets only `run_python`; `large` and `thinking` get the full
toolset; `critiq` uses its own orchestrator.

## Python sandbox

> **Full developer guide:** [`SANDBOX.md`](SANDBOX.md) - architecture,
> security model, the 3-lock dev fallback, testing, and troubleshooting.

Build the sandbox image once per Docker daemon (from the repository root):

```bash
docker build -f AiCalls/Dockerfile.sandbox -t aicalls-sandbox:latest AiCalls
```

AiCalls calls the Docker CLI, so the container needs `/var/run/docker.sock`.
That socket is root-equivalent host access - keep the service internal, or put
a restricted socket proxy in front of it in production.

Every run uses gVisor (`runsc`) when the daemon advertises it, plus:

```text
--rm --runtime=runsc --network=none --read-only
--tmpfs /tmp:rw,noexec,nosuid,size=16m
--memory=128m --memory-swap=128m --cpus=0.5 --pids-limit=32
--cap-drop=ALL --security-opt=no-new-privileges --user 1000:1000
```

The Docker daemon the app talks to must register the `runsc` OCI runtime
(gVisor), and the image must be built on that same daemon. By default a missing
`runsc` fails closed with exit code `126`. A dev-only fallback is available
behind three locks (`runsc` absent + `SANDBOX_DEV_ALLOW_RUNC=1` + `APP_ENV`/`ENV`
not `production`); production can never use `runc`. See
[`SANDBOX.md`](SANDBOX.md).

Code arrives on stdin (`python -I -`), nothing is mounted from the host, output
is capped at 4,000 characters, and the container is force-removed after 10s.

Environment variables:

| Variable | Default |
|---|---|
| `PYTHON_SANDBOX_IMAGE` | `aicalls-sandbox:latest` |
| `PYTHON_SANDBOX_DOCKER_BIN` | `docker` |
| `PYTHON_SANDBOX_TIMEOUT` | `10` |
| `PYTHON_SANDBOX_MAX_OUTPUT` | `4000` |
| `PYTHON_SANDBOX_MAX_CODE` | `20000` |
| `PYTHON_SANDBOX_MAX_CONCURRENCY` | `2` |
| `PYTHON_SANDBOX_QUEUE_TIMEOUT` | `2` |
| `SANDBOX_DEV_ALLOW_RUNC` | unset (fallback disabled) |
| `APP_ENV` / `ENV` | unset (`production` blocks the fallback) |

Production requires `runsc` on the host daemon, the image built on that same
daemon, `APP_ENV=production`, and no `SANDBOX_DEV_ALLOW_RUNC`. See
[`SANDBOX.md`](SANDBOX.md#4-enabling-production-mode-properly).

Smoke test (repository root):

```bash
# host / production daemon (runsc required)
npm run test:sandbox

# dev workspace DinD (no runsc; all three locks must pass)
SANDBOX_DEV_ALLOW_RUNC=1 npm run test:sandbox
```

The smoke test loads the root `.env` first (like the app), so setting the gate
variables there also works; inline environment variables take precedence.

The sandbox image is **not** built automatically. Build it once per Docker
daemon with `npm run build:sandbox` (or `scripts/build-sandbox.sh`); Compose
builds only the AiCalls app image.

For the sandbox in the dev workspace, start the dependency containers with the
dev compose file and put the gate in `.env`:

```bash
docker compose -f docker-compose.dev.yaml up -d
# .env: APP_ENV=development and SANDBOX_DEV_ALLOW_RUNC=1
npm run build:sandbox
npm run dev
```

`docker-compose.dev.yaml` runs only Redis, Qdrant, MongoDB, SearXNG and
Crawl4AI; it does not build or start the app. Never set the fallback in
production. See [`SANDBOX.md`](SANDBOX.md).

## Run locally

```bash
uv sync
uv run main.py --active
```

The service reads the shared root `.env` (`REDIS_URL`, `MONGO_URI`, `QDRANT_URL`,
`SEARXNG_URL`, `CRAWL4AI_URL`, `ENCRYPTION_KEY`, provider keys, ...).
