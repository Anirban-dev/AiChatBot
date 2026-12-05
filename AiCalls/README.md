# AiCalls

FastAPI service that runs the conversational agent for AiChatBot. It owns the
tool loop, provider routing (LiteLLM), document ingestion and the hardened
Python sandbox used by the `run_python` tool.

## Layout

| Path | Purpose |
|---|---|
| `main.py` | FastAPI app entry point |
| `routes/` | `chat`, `critiq`, `llmlite`, health/metrics |
| `services/tool_manager.py` | Tool registration and per-mode schemas |
| `services/python_sandbox.py` | Hardened Docker execution for `run_python` |
| `services/vector_store.py` | Qdrant collections and document checks |
| `tools/` | LangChain wrappers: `web_search`, `scrape_url`, `vector_db_search`, `run_python` |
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

Build the sandbox image once per Docker daemon (from the repository root):

```bash
docker build -f AiCalls/Dockerfile.sandbox -t aicalls-sandbox:latest AiCalls
```

AiCalls calls the Docker CLI, so the container needs `/var/run/docker.sock`.
That socket is root-equivalent host access - keep the service internal, or put
a restricted socket proxy in front of it in production.

Every run uses gVisor (`runsc`) and:

```text
--rm --runtime=runsc --network=none --read-only
--tmpfs /tmp:rw,noexec,nosuid,size=16m
--memory=128m --memory-swap=128m --cpus=0.5 --pids-limit=32
--cap-drop=ALL --security-opt=no-new-privileges --user 1000:1000
```

The host Docker daemon must register the `runsc` OCI runtime (gVisor) and the
image must be built on that same daemon. If `runsc` is missing the sandbox
fails closed with a non-zero result; it never falls back to `runc`.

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

Smoke test (repository root):

```bash
npm run test:sandbox
```

## Run locally

```bash
uv sync
uv run main.py --active
```

The service reads the shared root `.env` (`REDIS_URL`, `MONGO_URI`, `QDRANT_URL`,
`SEARXNG_URL`, `CRAWL4AI_URL`, `ENCRYPTION_KEY`, provider keys, ...).
