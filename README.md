# AiChatBot: Multi-Agent Conversational AI Platform

An interviewer-ready, full-stack conversational AI platform featuring a multi-agent backend, Google OAuth authentication, administrative dashboards, and real-time streaming capabilities.

## 🚀 Architectural Overview

```mermaid
graph TD
    A[React Client / Vite] <-->|HTTP/REST| B[Express Gateway & Server]
    B <-->|Auth & State| C[(MongoDB)]
    B <-->|Agent RPC| D[AiCalls Python Service]
    D <-->|Vector Store| E[Vector Database]
    D <-->|Web Intelligence| F[Searxng Engine]
```

The system is split into three main components:

1. **Frontend**: A single-page application built using React, Vite, Tailwind CSS 4, and React Router. Highlights include full Google OAuth authentication flows, secure routing, markdown rendering with Github Flavored Markdown (GFM), and an Admin Dashboard.
2. **Backend**: An Express server written in TypeScript. It coordinates authentication, handles session state, interacts with MongoDB, and exposes APIs for conversation logging, user permissions, and AI-provider configuration.
3. **AiCalls Engine**: A high-performance Python microservice (managed by `uv`) that acts as the agentic brain. It manages scraping (`scrape_url.py`), vector searches (`vector_db_search.py`), web searches via `searxng`, and hardened Python execution through the `run_python` tool (`services/python_sandbox.py`).

> All environment defaults live in the root `.env.example`. Copy it to `.env` and fill in your secrets before starting.

---

## ✨ Key Features

* **Secure Authentication**: End-to-end user signup and login utilizing Google OAuth 2.0 (JWT session tokens backed by `JWT_SECRET` / `JWT_REFRESH_SECRET`).
* **Agentic Tools**: Fully capable of executing web searches, vector database lookups, and URL scraping on the fly.
* **Admin Dashboard**: Manage user access, view chat activity logs, provision admins, and configure AI providers — all from the protected `/admin` area.
* **AI Provider Configuration**: Administrators centrally manage AI providers (API keys, base URLs, tiers, and models) from **Admin → AI APIs**. Keys are encrypted at rest using `ENCRYPTION_KEY`. Every configuration route is authenticated (`authMiddleware`); admin-only endpoints additionally require `adminAuthMiddleware`. The backend gates AI requests and the frontend shows an actionable notice when no provider is enabled.
* **Modern CSS 4 Layout**: Beautiful modern layout styling built on top of Tailwind CSS v4.

---

## 🛠️ Tech Stack & Dependencies

* **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, Axios, React Router, React Markdown, GFM.
* **Backend**: Node.js, Express, TypeScript, MongoDB (Mongoose), `dotenv`.
* **AI Core**: Python 3.13, FastAPI, LiteLLM, LangChain, Qdrant, SearXNG, and an ephemeral gVisor (`runsc`) Docker sandbox (`run_python`) for untrusted calculations. All code execution goes through `run_python`; the browser never executes Python.

---

## 📚 Documentation

All project documentation lives in [`docs/`](docs/):

| Document | Contents |
|---|---|
| [`docs/AICALLS.md`](docs/AICALLS.md) | AiCalls service layout, tools, and configuration |
| [`docs/SANDBOX.md`](docs/SANDBOX.md) | Python sandbox architecture, security model, and dev fallback |
| [`docs/OBSERVABILITY.md`](docs/OBSERVABILITY.md) | Prometheus, Grafana, and Langfuse setup |
| [`docs/ADMIN_CONFIG.md`](docs/ADMIN_CONFIG.md) | Two-way YAML configuration (`config/admin/{tiers,ai-providers}.yml`) |

Root-level guides: [`README.md`](README.md) (this file) and [`QUICKSTART.md`](QUICKSTART.md).

## 💻 Setup & Installation

### Prerequisites

- Docker & Docker Compose
- Node.js v18+
- Python 3.13 (`uv` recommended)
- Docker socket access for the Python sandbox (`/var/run/docker.sock`)

### Quick Start

1. **Configure environment** — copy the canonical example and edit secrets:
   ```bash
   cp .env.example .env
   # then edit .env: set JWT_SECRET, ENCRYPTION_KEY, MONGO_URI, GOOGLE_CLIENT_ID, AI_API, LLM API keys, etc.
   ```

2. **Build the Python sandbox image** (required by the `run_python` tool):
   ```bash
   npm run build:sandbox
   ```

3. **Run the AI infrastructure** (Qdrant, SearXNG, Redis, Mongo, Crawl4AI):
   ```bash
   docker compose -f docker-compose.dev.yaml up -d
   ```
   This starts only the dependency containers; it does not build the app.
   Or run the whole stack (app included) in Docker:
   ```bash
   docker compose up -d --build
   ```
   > `docker compose up` builds the AiCalls app image, but **not** the sandbox image. The sandbox is a separate image by design, so build it once per Docker daemon (step 2).

4. **Start everything from the repo root** (one command):
   ```bash
   npm run dev     # runs Frontend + Backend + AiCalls concurrently
   ```
   Or start pieces individually: `npm run server` (Frontend + Backend) and `npm run ai` (AiCalls only).

   Or go per-service:
   ```bash
   cd Frontend && npm install && npm run dev
   cd ../Backend && npm install && npm run dev
   cd ../AiCalls && uv run main.py --active
   ```

5. **Configure AI Providers (Admin)**
   Sign in as an admin, open **Admin → AI APIs**, and add at least one *enabled* provider (API key + base URL).
   > Before any provider is enabled, the chat shows **"AI APIs have not been configured yet."** and sends return a friendly `503` instead of a cryptic litellm failure.

   **Declarative configuration via YAML (`config/admin/*.yml`)** (optional): define tiers
   and AI providers in [`config/admin/`](config/admin/) (`tiers.yml`, `ai-providers.yml`)
   using `${ENV_VAR}` placeholders. Changes stay in two-way sync with the Admin Portal UI
   (auto-applied on startup, auto-exported on UI edits, or synced manually via):
   ```bash
   cd Backend && npm run sync:admin
   ```
   See [`docs/ADMIN_CONFIG.md`](docs/ADMIN_CONFIG.md) for the full schema and examples.

### Python Sandbox (`run_python`)

The `run_python` tool executes LLM-written Python in a throwaway Docker
container. It is used for exact math, primality checks, factorisation and any
calculation the model should not guess.

Build the image once on every Docker daemon that will run AiCalls:

```bash
docker build -f AiCalls/Dockerfile.sandbox -t aicalls-sandbox:latest AiCalls
```

The `aicalls` service mounts `/var/run/docker.sock` so it can create those
containers. That socket is **root-equivalent host access**: keep AiCalls
trusted and do not expose it directly to the internet. For a hardened
production setup, put a restricted socket proxy in front of it.

Every run is started with:

```text
--rm --network=none --read-only
--tmpfs /tmp:rw,noexec,nosuid,size=16m
--memory=128m --memory-swap=128m --cpus=0.5 --pids-limit=32
--cap-drop=ALL --security-opt=no-new-privileges --user 1000:1000
```

Code is streamed on stdin (`python -I -`), nothing is mounted from the host,
output is capped at 4,000 characters, and the container is force-removed after
10 seconds. Only the Python standard library is available.

Tunables (all optional, shown with defaults):

| Variable | Default | Purpose |
|---|---|---|
| `PYTHON_SANDBOX_IMAGE` | `aicalls-sandbox:latest` | Sandbox image name |
| `PYTHON_SANDBOX_DOCKER_BIN` | `docker` | Docker CLI path/name |
| `PYTHON_SANDBOX_TIMEOUT` | `10` | Hard wall-clock limit (seconds) |
| `PYTHON_SANDBOX_MAX_OUTPUT` | `4000` | Combined stdout+stderr cap (chars) |
| `PYTHON_SANDBOX_MAX_CODE` | `20000` | Maximum submitted code size (chars) |
| `PYTHON_SANDBOX_MAX_CONCURRENCY` | `2` | Concurrent sandbox containers |
| `PYTHON_SANDBOX_QUEUE_TIMEOUT` | `2` | Seconds to wait for a free slot |

Smoke-test the sandbox from the repo root:

```bash
npm run test:sandbox          # or: python scripts/test_sandbox.py
```

Expected: the math test exits 0, the network test fails with a DNS error, and
the infinite loop reports `timed_out: true` after about 10 seconds.

The sandbox image is never built automatically. `npm run build:sandbox` builds
it once per Docker daemon; Compose builds only the AiCalls app image.

Inside the dev workspace (inner DinD without `runsc`) start the dependency
containers with the dev compose file and set the gate in `.env`:

```bash
docker compose -f docker-compose.dev.yaml up -d
# .env: APP_ENV=development and SANDBOX_DEV_ALLOW_RUNC=1
npm run build:sandbox
npm run dev
```

`docker-compose.dev.yaml` contains only the supporting services (Redis, Qdrant,
MongoDB, SearXNG, Crawl4AI); it does not build the app. Production must not set
the fallback. The production checklist (register `runsc`, build on the host
daemon, set `APP_ENV=production`) is in
[`docs/SANDBOX.md`](docs/SANDBOX.md).

### Administrative Scripts

Admin privileges and user management are handled from the **Admin Dashboard**. There is no root-level `make-admin` CLI script in this repo.

### Testing

Run every suite from the repository root:

```bash
npm test
```

Or run one stack at a time:

```bash
npm run test:aicalls    # pytest
npm run test:backend    # Jest (ts-jest)
npm run test:frontend   # Vitest + Testing Library
npm run test:coverage   # same suites with coverage
```

GitHub Actions runs the same three suites in
[`.github/workflows/ci.yml`](.github/workflows/ci.yml). Tests are isolated from
live services: they use fakes/mocks for Mongo, Redis, Qdrant, and Docker.

---

## 🌐 API Routes (all mounted under `/api`)

| Route | Description |
|---|---|
| `login`, `logout`, `refresh`, `status` | OAuth / auth session endpoints |
| `chats`, `chats/:id` | Chat CRUD (create, list, fetch, branch) |
| `chats/:chatId/msgs` | Message CRUD + streaming send (`POST` opens an SSE stream) |
| `files`, `files/:id` | File upload / listing / deletion |
| `admin/users`, `admin/logs`, `admin/ai-providers`, … | Admin-only management (users, activity logs, AI provider config) |
| `user` | Authenticated user profile & settings |
| `config-status` | Authenticated provider-config probe (`GET /api/config-status`) |

> Sub-routes are mounted under `/api/admin/*` and are enforced by `adminAuthMiddleware` in addition to the global `authMiddleware`.

### Config Status API

`GET /api/config-status` is authenticated (`authMiddleware`) and returns:
```json
{ "configured": true, "enabledCount": 2, "providerCount": 3 }
```
No secrets are returned. The frontend polls this on chat open to decide whether to render the "AI APIs not configured" notice.
