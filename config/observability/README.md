# External Observability Setup (Prometheus + Grafana + Langfuse)

This project exposes metrics and LLM traces for **already-running, outside-docker** Prometheus, Grafana, and Langfuse instances.

## 1. Environment Variables (`.env`)

Copy the observability variables from `.env.example` into your `.env`:

- `PROMETHEUS_METRICS_ENABLED=true`
- `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` from your Langfuse project settings
- `LANGFUSE_HOST="http://host.docker.internal:3000"` (adjust port to match your outside-docker Langfuse)

## 2. Prometheus

Both services expose `/metrics`:
- **Backend**: `http://localhost:3001/metrics` (or `host.docker.internal:3001` from another container)
- **AiCalls**: `http://localhost:8005/metrics` (or `host.docker.internal:8005` from another container)

Add the jobs from `config/observability/prometheus.yml` to your external Prometheus config and reload Prometheus.

## 3. Grafana

1. Ensure your Prometheus instance is added as a **Prometheus** data source in Grafana.
2. Import `config/observability/grafana/dashboards/chatai-overview.json` in Grafana (**Dashboards → Import**).

## 4. Langfuse

When `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` are set, `AiCalls` automatically enables LiteLLM's Langfuse callback (`langfuse_otel` for Langfuse v3+, `langfuse` for v2) and attaches `user_id`, `chat_id` (`session_id`), `mode` (`tags`), and `generation_name` to every completion.
