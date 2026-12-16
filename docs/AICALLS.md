# AiCalls

FastAPI service that runs the conversational agent for AiChatBot. It owns the
tool loop, provider routing (LiteLLM), document ingestion, and the bridge that
lets LLM tool calls execute Python in the user browser with Pyodide
(WebAssembly).

## Layout

| Path | Purpose |
|---|---|
| `main.py` | FastAPI app entry point |
| `routes/` | `chat`, `critiq`, `llmlite`, health/metrics |
| `services/vector_store/` | Qdrant client, collections, ingestion, retrieval, diagnostics |
| `services/client_python.py` | In-flight browser execution registry + timeout handling |
| `tools/` | LangChain tools: `web_search`, `scrape_url`, `vector_db_search`, `run_python` |
| `tools/registry.py` | Tool registration and per-mode schemas |
| `tools/guard.py` | Per-request duplicate/failure/runaway tool guard |
| `tools/context.py` | Per-tool-call `(chat_id, tool_call_id)` context |
| `lib/litellm_config.py` | Provider router and structured LLM logging |
| `Dockerfile` | AiCalls app image (no Docker CLI, no socket access) |

## Tools

- `web_search` - SearXNG search
- `scrape_url` - Crawl4AI page extraction
- `vector_db_search` - only offered when the chat has indexed documents
- `run_python` - exact calculations executed in the user browser (Pyodide)

`small` mode gets no tools; `large` and `thinking` get the full toolset;
`critiq` uses its own orchestrator.

## Client-side Python sandbox

`run_python` does not execute code on the server. The flow is:

1. The model emits a `run_python` tool call.
2. AiCalls streams a `tool` SSE event (`status=running`) containing the code
   and the tool-call id.
3. The frontend runs the code in a Web Worker with Pyodide (CPython compiled
   to WebAssembly), using fresh globals and capped stdout/stderr.
4. The frontend posts the result to the Node backend at
   `POST /api/chats/:chatId/msgs/tool-result/:toolCallId`.
5. The backend forwards it to `POST /agent/tool-result` on AiCalls, which
   resolves the waiting tool call and continues the model loop.

There is no `/var/run/docker.sock`, no Docker CLI in the image, no sandbox
container and no `runsc`/gVisor dependency. The server only waits for the
browser and fails closed if the tab is closed or does not answer.

Environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `CLIENT_PYTHON_TIMEOUT` | `60` | Seconds AiCalls waits for the browser |
| `CLIENT_PYTHON_MAX_OUTPUT` | `4000` | Combined stdout+stderr cap (chars) |
| `CLIENT_PYTHON_MAX_CODE` | `20000` | Maximum submitted code size (chars) |

The tab must stay open while the assistant runs Python. The browser timeout is
30 seconds; the server timeout is 60 seconds.

## Run locally

```bash
uv sync
uv run main.py --active
```

The service reads the shared root `.env` (`REDIS_URL`, `MONGO_URI`, `QDRANT_URL`,
`SEARXNG_URL`, `CRAWL4AI_URL`, `ENCRYPTION_KEY`, provider keys, ...).
