"""
Prometheus metrics and Langfuse tracing setup for AiCalls.
"""

import importlib.metadata
import logging
import os
from typing import Optional

import litellm
from fastapi import FastAPI
from prometheus_client import Counter, Histogram
from prometheus_fastapi_instrumentator import Instrumentator

_log = logging.getLogger("observability")

_LANGFUSE_ENABLED = False

# ── Prometheus LLM Metrics ────────────────────────────────────────────────────
llm_requests_total = Counter(
    "chatai_llm_requests_total",
    "Total number of LLM completion requests",
    ["tier", "model", "status", "stream"],
)

llm_request_duration_seconds = Histogram(
    "chatai_llm_request_duration_seconds",
    "LLM completion request duration in seconds",
    ["tier", "model", "stream"],
    buckets=(0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0, 60.0),
)

llm_ttft_seconds = Histogram(
    "chatai_llm_ttft_seconds",
    "Time to first token for streaming LLM responses in seconds",
    ["tier", "model"],
    buckets=(0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0),
)

llm_tokens_total = Counter(
    "chatai_llm_tokens_total",
    "Total LLM tokens processed",
    ["tier", "model", "token_type"],
)

llm_cost_dollars_total = Counter(
    "chatai_llm_cost_dollars_total",
    "Total estimated LLM cost in USD",
    ["tier", "model"],
)


def setup_prometheus(app: FastAPI) -> None:
    """Instrument FastAPI routes and expose /metrics for Prometheus."""
    enabled = os.getenv("PROMETHEUS_METRICS_ENABLED", "true").strip().lower()
    if enabled in ("false", "0", "no"):
        _log.info("[Prometheus] Metrics disabled via PROMETHEUS_METRICS_ENABLED")
        return

    Instrumentator(
        should_group_status_codes=False,
        excluded_handlers=["/metrics"],
    ).instrument(app).expose(app, endpoint="/metrics", include_in_schema=False)
    _log.info("[Prometheus] /metrics endpoint enabled")


def _is_placeholder(value: Optional[str]) -> bool:
    if not value:
        return True
    cleaned = value.strip()
    return not cleaned or cleaned.endswith("...") or "your-" in cleaned.lower()


def configure_langfuse() -> bool:
    """Enable LiteLLM -> Langfuse tracing when valid credentials are present."""
    global _LANGFUSE_ENABLED

    public_key = os.getenv("LANGFUSE_PUBLIC_KEY", "").strip()
    secret_key = os.getenv("LANGFUSE_SECRET_KEY", "").strip()
    host = os.getenv("LANGFUSE_HOST", "").strip() or os.getenv("LANGFUSE_BASE_URL", "").strip()

    if _is_placeholder(public_key) or _is_placeholder(secret_key):
        _log.info("[Langfuse] Keys not configured; tracing disabled")
        _LANGFUSE_ENABLED = False
        return False

    if host:
        os.environ.setdefault("LANGFUSE_HOST", host)
        os.environ.setdefault("LANGFUSE_BASE_URL", host)

    # Langfuse v3+ uses OpenTelemetry via LiteLLM's `langfuse_otel` callback;
    # Langfuse v2 uses the legacy `langfuse` callback.
    callback_name = "langfuse_otel"
    try:
        major = int(importlib.metadata.version("langfuse").split(".")[0])
        if major < 3:
            callback_name = "langfuse"
    except Exception:
        pass

    callbacks = list(getattr(litellm, "callbacks", []) or [])
    if callback_name not in callbacks:
        callbacks.append(callback_name)
    litellm.callbacks = callbacks

    _LANGFUSE_ENABLED = True
    _log.info(
        "[Langfuse] Tracing enabled (callback=%s, host=%s)",
        callback_name,
        host or "default",
    )
    return True


def is_langfuse_enabled() -> bool:
    return _LANGFUSE_ENABLED


def build_langfuse_metadata(
    tier_name: str,
    user_id: Optional[str] = None,
    chat_id: Optional[str] = None,
    mode: Optional[str] = None,
) -> dict:
    """Build LiteLLM metadata fields recognized by Langfuse callbacks."""
    meta: dict = {"generation_name": f"chat-{tier_name}"}
    if user_id:
        meta["trace_user_id"] = str(user_id)
    if chat_id:
        meta["session_id"] = str(chat_id)
    if mode:
        meta["tags"] = [str(mode)]
    return meta


def record_llm_success(
    tier: str,
    model: str,
    stream: bool,
    latency_ms: int,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    cost: float = 0.0,
    ttft_ms: Optional[int] = None,
) -> None:
    """Record Prometheus metrics for a successful LLM completion."""
    model_label = model or tier
    stream_label = "true" if stream else "false"

    llm_requests_total.labels(
        tier=tier, model=model_label, status="success", stream=stream_label
    ).inc()
    llm_request_duration_seconds.labels(
        tier=tier, model=model_label, stream=stream_label
    ).observe(max(0.0, latency_ms / 1000.0))

    if ttft_ms is not None:
        llm_ttft_seconds.labels(tier=tier, model=model_label).observe(
            max(0.0, ttft_ms / 1000.0)
        )
    if prompt_tokens > 0:
        llm_tokens_total.labels(
            tier=tier, model=model_label, token_type="prompt"
        ).inc(prompt_tokens)
    if completion_tokens > 0:
        llm_tokens_total.labels(
            tier=tier, model=model_label, token_type="completion"
        ).inc(completion_tokens)
    if cost > 0:
        llm_cost_dollars_total.labels(tier=tier, model=model_label).inc(cost)


def record_llm_failure(tier: str, stream: bool, latency_ms: int) -> None:
    """Record Prometheus metrics for a failed LLM completion."""
    stream_label = "true" if stream else "false"
    llm_requests_total.labels(
        tier=tier, model=tier, status="failure", stream=stream_label
    ).inc()
    llm_request_duration_seconds.labels(
        tier=tier, model=tier, stream=stream_label
    ).observe(max(0.0, latency_ms / 1000.0))
