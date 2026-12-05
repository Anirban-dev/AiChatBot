# Quick Start

Get the full AiChatBot stack running locally in ~3 minutes.

## Prerequisites

- Docker & Docker Compose
- Node.js v18+
- Python 3.13 (`uv` recommended)
- Docker socket access for the Python sandbox (`/var/run/docker.sock`)

## 1. Configure environment

All defaults live in the repo root `.env.example`. Copy and edit it:

```bash
cp .env.example .env
# Edit .env: set JWT_SECRET, ENCRYPTION_KEY (32 chars), MONGO_URI,
# GOOGLE_CLIENT_ID, AI_API, and at least one LLM API key.
```

> `ENCRYPTION_KEY` is an AES-256-GCM key shared by **both** Backend and AiCalls — use the same value in both (the `.env` is loaded by both).

## 2. Build the Python sandbox image

The `run_python` tool runs in its own image, which Compose does not build.
The easiest way, from the repo root:

```bash
npm run build:sandbox
```

Equivalent alternatives:

```bash
./scripts/build-sandbox.sh
# or
docker build -f AiCalls/Dockerfile.sandbox -t aicalls-sandbox:latest AiCalls
```

## 3. Run the AI infrastructure

```bash
docker compose -f docker-compose.dev.yaml up -d
```

This starts only the dependency containers (Redis, Qdrant, MongoDB, SearXNG,
Crawl4AI); it does not build the app.

Or run the whole stack (app included) in Docker:

```bash
docker compose up -d --build
```

> Compose builds the AiCalls app image, but not the sandbox image. Build the
> sandbox once per Docker daemon (step 2).

### Dev workspace without gVisor

The Sysbox dev workspace runs its own Docker daemon, which has no `runsc`.
Start the dependency containers with the dev compose file, set the gate in
`.env`, then run the apps locally:

```bash
docker compose -f docker-compose.dev.yaml up -d
# .env: APP_ENV=development and SANDBOX_DEV_ALLOW_RUNC=1
npm run build:sandbox
npm run dev
```

`docker-compose.dev.yaml` runs only Redis, Qdrant, MongoDB, SearXNG and
Crawl4AI; it does not build the app. Never set the fallback in production. See
[`docs/SANDBOX.md`](docs/SANDBOX.md).

## 4. Start the stack

One command from the repo root (Frontend + Backend + AiCalls concurrently):

```bash
npm run dev
```

Or per-service if you prefer:

```bash
npm run server   # Frontend + Backend
npm run ai       # AiCalls only
```

Or step into each folder:

```bash
cd Frontend && npm install && npm run dev
cd ../Backend && npm install && npm run dev
cd ../AiCalls && uv run main.py --active
```

## 5. Configure AI Providers

1. Open `http://localhost:5173`, sign in with Google.
2. As an admin, open **Admin → AI APIs**.
3. Add at least one provider and toggle **Enabled**.

> Until a provider is enabled, the chat shows **"AI APIs have not been configured yet."** and replies return a friendly `503` — no cryptic litellm errors.

## 6. Verify

- Frontend UI:            `http://localhost:5173`
- Config probe (auth):    `curl` of `GET /api/config-status` → `{ "configured": true, ... }`
- Admin provider list:    `Admin → AI APIs` page
- Python sandbox:         `npm run test:sandbox` (or `python scripts/test_sandbox.py`)
- Production sandbox:     register `runsc` on the host daemon, build the image
                          there, set `APP_ENV=production`, and leave
                          `SANDBOX_DEV_ALLOW_RUNC` unset. See `docs/SANDBOX.md`.
