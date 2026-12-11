# Declarative Admin Configuration (`config/admin/*.yml`)

Subscription **tiers** and **AI providers** managed in the **Admin Portal** UI are stored in two separate YAML files under [`config/admin/`](../config/admin/):

| File | Manages |
| :--- | :--- |
| [`config/admin/tiers.yml`](../config/admin/tiers.yml) | Subscription & rate-limit tiers (`TierConfig` collection) |
| [`config/admin/ai-providers.yml`](../config/admin/ai-providers.yml) | LLM, vision, speech, and embedding providers (`AiProvider` collection) |

## Two-Way Sync (Code ↔ Admin UI)

1. **YAML → Database (Startup & CLI):**
   - **Automatic on startup:** When the Backend starts (`Backend/src/server.ts`), it reads `tiers.yml` and `ai-providers.yml` from `config/admin/` (or `ADMIN_CONFIG_DIR`), validates them with Zod, and upserts them into MongoDB.
   - **Manual sync (without restarting):** Run from `Backend/`:
     ```bash
     # Apply config/admin/*.yml
     npm run sync:admin

     # Validate and preview changes without writing to MongoDB
     npm run sync:admin -- --dry-run

     # Use a custom directory
     npm run sync:admin -- --dir /path/to/admin-config-dir

     # In Docker (apply without restarting the container):
     docker compose exec backend node dist/scripts/syncAdminConfig.js
     ```
   > **Note:** There is no file watcher on `config/admin/*.yml`. After editing a `.yml` file on disk, either restart the `backend` service (`docker compose restart backend`) or run the sync command above.
2. **Admin UI → YAML (Live Auto-Export):**
   - Whenever you create, update, or delete a **tier** or **AI provider** in the Admin Portal UI, the Backend automatically re-exports that collection to `config/admin/tiers.yml` or `config/admin/ai-providers.yml`.
   - **Secrets safety during export:** In `ai-providers.yml`, if an entry used a `${ENV_VAR}` placeholder (e.g. `${OPENAI_API_KEY}`) and the stored key still matches `process.env[ENV_VAR]`, the placeholder is preserved. Otherwise, only the AES-256-GCM encrypted ciphertext (`enc:v1:...`) is written—never plaintext keys.
3. **Docker support:** [`docker-compose.yaml`](../docker-compose.yaml) mounts `./config/admin:/app/config/admin` into the `backend` container (read-write so UI edits stay synced to disk).

### Config Directory Resolution Order

The Backend checks the following locations in order:
1. Explicit `--dir` CLI argument (when running `npm run sync:admin`)
2. `ADMIN_CONFIG_DIR` environment variable
3. `./config/admin` (relative to current working directory)
4. `../../config/admin` / `../../../config/admin` (relative to `Backend/src` or `Backend/dist`)

---

## Environment Variable Interpolation

Never commit raw API keys to git. Any string value in `config/admin/*.yml` supports `${VAR_NAME}` placeholders, which are resolved from `process.env` (including `.env`) at load time:

```yaml
ai_providers:
  - tier: small
    provider: openai
    model: gpt-4o-mini
    api_key: ${OPENAI_API_KEY}
```

If a referenced variable is not set, a warning is logged and an empty string `""` is substituted.

---

## Schema Reference

### 1. `config/admin/tiers.yml` (`tiers`)

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `name` | `string` | Yes | Unique lowercase slug matching `^[a-z0-9_-]+$` (e.g. `free`, `pro`, `team`). |
| `models` | `object` | Yes | Limits for each of the 4 chat modes: `small`, `large`, `thinking`, `critiq`. |
| `models.<mode>.rpm` | `integer >= 1` | Yes | Requests per period. |
| `models.<mode>.tpm` | `integer >= 1` | Yes | Tokens per period. |
| `models.<mode>.period` | `string` | No | `hourly` (default), `daily`, `weekly`, or `monthly`. |
| `uploads` | `object` | Yes | Limits for each upload category: `image`, `video`, `other`. |
| `uploads.<cat>.max` | `integer >= 1` | Yes | Max uploads allowed per window. |
| `uploads.<cat>.windowSec` | `integer >= 1` | Yes | Window duration in seconds (e.g. `3600` for 1h, `86400` for 24h). |
| `uploads.<cat>.label` | `string` | Yes | Display label (e.g. `image`, `video`, `file`). |
| `uploads.<cat>.period` | `string` | No | `hourly` (default), `daily`, `weekly`, or `monthly`. |

Example `config/admin/tiers.yml`:
```yaml
tiers:
  - name: pro
    models:
      small:    { rpm: 60, tpm: 80000, period: hourly }
      large:    { rpm: 20, tpm: 30000, period: hourly }
      thinking: { rpm: 10, tpm: 20000, period: hourly }
      critiq:   { rpm: 10, tpm: 20000, period: hourly }
    uploads:
      image: { max: 20, windowSec: 3600,  label: image, period: hourly }
      video: { max: 2,  windowSec: 86400, label: video, period: daily }
      other: { max: 10, windowSec: 3600,  label: file,  period: hourly }
```

---

### 2. `config/admin/ai-providers.yml` (`ai_providers`)

Entries are matched idempotently by `(tier, provider, model, api_base)`.

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `tier` | `string` | Yes | One of: `small`, `large`, `thinking`, `critiq`, `summaryllm`, `visionllm`, `speechllm`, `free-embed`. |
| `provider` | `string` | No | LiteLLM provider name (e.g. `openai`, `groq`, `openrouter`, `anthropic`, `gemini`, `huggingface`, `deepinfra`, `mistral`, `together`, `fireworks`, `moonshot`, `custom`). Defaults to `openai`. |
| `model` | `string` | Yes | Model identifier (e.g. `gpt-4o-mini`, `llama-3.3-70b-versatile`). |
| `api_base` | `string` | No | Custom base URL starting with `http://` or `https://`. |
| `api_key` | `string` | No | Plaintext key, `${ENV_VAR}`, or `enc:v1:...` ciphertext. Plaintext keys are encrypted with AES-256-GCM (`ENCRYPTION_KEY`) before storing in MongoDB. If omitted on an existing provider, the stored key is preserved. |
| `enabled` | `boolean` | No | Whether the provider is active. Defaults to `true`. |
| `priority` | `integer >= 0` | No | Routing priority (lower = higher priority). Defaults to `0`. |

> [!IMPORTANT]
> **Single Embeddings Provider Rule:** Only **one** `free-embed` provider can be `enabled: true` at a time, because mixed embedding dimensions break Qdrant document search.

Example `config/admin/ai-providers.yml`:
```yaml
ai_providers:
  - tier: small
    provider: openai
    model: gpt-4o-mini
    api_base: https://api.openai.com/v1
    api_key: ${OPENAI_API_KEY}
    enabled: true
    priority: 0

  - tier: free-embed
    provider: openai
    model: text-embedding-3-small
    api_base: https://api.openai.com/v1
    api_key: ${OPENAI_API_KEY}
    enabled: true
    priority: 0
```
