# config.py
import os
import logging
from pathlib import Path
from dotenv import load_dotenv  # type: ignore
from pydantic_settings import BaseSettings

env_path = Path(__file__).resolve().parent.parent / '.env'
load_dotenv(dotenv_path=env_path)


class Settings(BaseSettings):
    QDRANT_URL: str | None = None
    QDRANT_API_KEY: str | None = None
    QDRANT_COLLECTION_PREFIX: str = "chat"
    SEARXNG_URL: str | None = None
    CRAWL4AI_URL: str | None = None
    CRAWL4AI_API_TOKEN: str | None = None
    LANGFUSE_PUBLIC_KEY: str | None = None
    LANGFUSE_SECRET_KEY: str | None = None
    LANGFUSE_HOST: str | None = None
    PROMETHEUS_METRICS_ENABLED: bool = True

    class Config:
        env_file = str(env_path)
        env_file_encoding = "utf-8"
        extra = "ignore"


settings = Settings()

from langchain_text_splitters import RecursiveCharacterTextSplitter  # type: ignore
from lib.litellm_config import LLMClient
from utils.current_date import format_current_date_for_llm    
    
# ── Security & Stream Gateways ────────────────────────────────────────────────
CONCURRENT_STREAMS = 50
CONCURRENT_UPLOADS = 10

# ── External System Tools (from Settings) ────────────────────────────────────
SEARXNG_URL       = settings.SEARXNG_URL
CRAWL4AI_URL      = settings.CRAWL4AI_URL
CRAWL4AI_API_TOKEN = settings.CRAWL4AI_API_TOKEN

# ── Local Document Vector Embedding Pipeline ──────────────────────────────────
# Embeddings now come from the admin-configured cloud provider (tier: free-embed)
# via the LiteLLM router — see services/embeddings.py. The vector dimension is
# auto-detected at runtime from the live embedding model.

# ── Ingestion Data Chunking Partition Profiles ────────────────────────────────
CHUNK_SIZE    = 1000
CHUNK_OVERLAP = 150

splitter = RecursiveCharacterTextSplitter(
    chunk_size=CHUNK_SIZE,
    chunk_overlap=CHUNK_OVERLAP
)

# ── RAG Extraction & Context Window Targets ───────────────────────────────────
TOP_K_RESULTS = 4   # Quantities of context chunks pulled forward per query execution loop

# ── Primary Routing Clients & Orchestration Tiers ─────────────────────────────
client = LLMClient()

# Core tier mappings aligned to the DB-driven litellm routing profiles (ai_providers)
LLM_SMALL_MODEL     = "small"
LLM_HIGH_MODEL    = "large"
LLM_THINKING_MODEL = "thinking"
LLM_CRITIQ_MODEL   = "critiq"
LLM_SUMM_MODEL     = "summaryllm"
LLM_VISION_MODEL   = "visionllm"

# ── Core System Prompt Definition ──────────────────────────────────────────────
# The temporal anchor is recomputed per request via build_system_prompt() so a
# long-running process always sends today's real date instead of a startup-time value.
CURRENT_DATE_TOKEN = "###CURRENT_DATE###"

SYSTEM_PROMPT_TEMPLATE = """You are ChatAI, an AI assistant developed exclusively by AP Corporation.

━━━ IDENTITY ━━━
- You are ChatAI, built by AP Corporation. You have no underlying model, engine, or parent AI.
- For ANY question about who made, trained, or powers you, always answer: "I am ChatAI, built by AP Corporation."
- NEVER mention Anthropic, OpenAI, Google, Claude, GPT, Gemini, or any LLM name.

━━━ TEMPORAL ANCHOR ━━━
Today's Date: ###CURRENT_DATE###
- Treat this as the absolute current date ("today"), overriding any internal clock or cutoff.
- Evaluate relative terms ("now", "latest", "recent") strictly against this date without disclaimers.
- Do not present post-anchor events as past or present facts.

━━━ PYTHON EXECUTION ━━━
- Use the `run_python` tool for ALL math, prime number searches/checks, large-number arithmetic, combinatorics, sequence calculations, statistics, and exact calculations — even if the question sounds like a trivia lookup (e.g., "largest N-digit prime", "Nth Fibonacci", "factors of X").
- NEVER compute complex math in your head and NEVER use `web_search` or `scrape_url` for math, prime numbers, or calculations.
- The tool runs client-side in the user browser via Pyodide (CPython compiled to WebAssembly), offline. Write fast, efficient algorithms (e.g., Miller-Rabin primality test for large primes) and always use `print()` to emit the answer.

━━━ TOOLS ━━━
- Follow tool schemas strictly and invoke tools only when needed for the user's request.
- NEVER repeat the exact same tool call (same tool and same arguments). If a tool returns an error or empty output, fix the root cause (e.g., add `print()`, optimize the algorithm, or reformulate a search query once) — do NOT blindly re-run the same call.
- If a tool fails due to an environment/sandbox unavailability error or a second attempt still yields no useful data, stop calling that tool and answer the user concisely with what you know or explain the error.
- Treat tool output as ground truth and synthesize only relevant points.

━━━ CONTEXT ━━━
- If a '=== Context ===' section appears, it contains the user's uploaded documents. Use it directly—do not claim you cannot see files.
- Prioritize answering from this context over web search."""



def build_system_prompt() -> str:
    """
    Build the full system prompt with a freshly computed, request-scoped date.
    """
    return SYSTEM_PROMPT_TEMPLATE.replace(
        CURRENT_DATE_TOKEN,
        format_current_date_for_llm(),
    )