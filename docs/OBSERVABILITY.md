# Observability (Prometheus + Grafana + Langfuse)

Three different systems, with different jobs:

| System | What it stores | Where you look |
|---|---|---|
| **Prometheus / Grafana** | numeric time series: request rate, p95 latency, token throughput, cost totals | Grafana |
| **Langfuse** | per-LLM-call traces: prompt, completion, tokens, cost, latency | Langfuse UI |
| **Mongo audit logs** | per-event records with `userId`, IP, user-agent, action, path, status, details | Admin → Activity / Admin → LLM |

Prometheus and Langfuse do not replace the Mongo audit logs: they have no user
identity, IP, action, or deletable per-event history. The admin pages read
`logs` and `llmlogs` from Mongo and remain the product-facing audit trail.

## 1. Environment (`.env`)

```dotenv
PROMETHEUS_METRICS_ENABLED=true
LANGFUSE_PUBLIC_KEY=pk-lf-...
LANGFUSE_SECRET_KEY=sk-lf-...
LANGFUSE_HOST="http://langfuse:3000"
```

- `LANGFUSE_HOST` must be reachable **from the AiCalls container**. If Langfuse
  is another container on the same network, `http://langfuse:3000` is correct.
  If it runs on the Docker host, use `http://host.docker.internal:3000` and give
  the AiCalls service `extra_hosts: ["host.docker.internal:host-gateway"]`.
- Copy the keys from the Langfuse project settings. A 21-character key
  (`pk-lf-xxxxx-xxxxxxxxx`) is almost certainly truncated; real keys are longer.

## 2. Prometheus

Both services expose `/metrics`:

- Backend: `:3000/metrics` inside the compose network (host `127.0.0.1:3001`)
- AiCalls: `:8000/metrics` inside the compose network (host `127.0.0.1:8005`)

The recommended setup keeps the ports private and lets Prometheus join the app
network:

```bash
docker network connect chatai_backend_net <prometheus-container>
```

Then merge `config/observability/prometheus.yml` into the Prometheus config and
reload it:

```bash
curl -X POST http://<prometheus-host>:9090/-/reload
```

The jobs scrape `backend:3000` and `aicalls:8000`. If Prometheus runs directly on
the host instead, use `127.0.0.1:3001` and `127.0.0.1:8005`.

Verify from Prometheus:

```bash
curl -s http://<prometheus-host>:9090/api/v1/targets \
  | jq '.data.activeTargets[] | {job: .labels.job, health, lastError}'
```

Both `chatai-backend` and `chatai-aicalls` should be `up`.

## 3. Grafana

1. Add the Prometheus instance as a data source.
2. Import `config/observability/grafana/dashboards/chatai-overview.json`.

## 4. Langfuse

AiCalls targets **Langfuse v3+ only**. The client is `langfuse>=3` and LiteLLM
uses the OTLP-based `langfuse_otel` callback. There is no v2 fallback: a v2
server cannot ingest OTLP, and keeping both trace formats would mean carrying
dead compatibility code.

At startup AiCalls probes the server and logs one of:

```
[Langfuse] <host> rejected the configured keys (401). ...
[Langfuse] Server 2.95.11 is legacy (v2). This app requires Langfuse v3+ ...
[Langfuse] Tracing enabled (callback=langfuse_otel, server=3.x, host=...)
```

If you see neither `Tracing enabled` nor an error, tracing was disabled before
the probe — check that the keys are not empty/placeholders.

Each completion attaches `trace_user_id`, `session_id` (chat id), `tags`
(mode), and `generation_name`.
