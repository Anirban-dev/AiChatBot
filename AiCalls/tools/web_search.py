import asyncio
from contextvars import ContextVar, Token

import httpx  # type: ignore
from langchain_core.tools import tool  # type: ignore
from config import SEARXNG_URL

_research_paper_mode: ContextVar[bool] = ContextVar("research_paper_mode", default=False)


def set_research_paper_mode(enabled: bool) -> Token[bool]:
    """Scope SearXNG research-paper-only mode to the current async request."""
    return _research_paper_mode.set(bool(enabled))


def reset_research_paper_mode(token: Token[bool]) -> None:
    """Restore the previous research-paper-only mode for the async context."""
    _research_paper_mode.reset(token)

# SearXNG runs on the local Docker network, so failures are usually transient
# (container restart, 429 bot-detection, brief 502). Retry once before giving up.
MAX_ATTEMPTS = 2
RETRY_BACKOFF_SECONDS = 0.5
RETRYABLE_STATUS = frozenset({429, 500, 502, 503, 504})
REQUEST_TIMEOUT_SECONDS = 12.0


def _clean_query(query: str) -> str:
    """Normalize an LLM-supplied query before sending it to SearXNG."""
    cleaned = " ".join((query or "").split()).strip()
    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in {'"', "'"}:
        cleaned = cleaned[1:-1].strip()
    return cleaned


@tool
async def web_search(query: str) -> str:
    """Search the web using SearXNG with concise keyword queries. Returns top titles, URLs, and snippets.

    DO NOT use this tool for math, prime numbers, arithmetic, sequences,
    combinatorics, or anything computable with `run_python`. Use `run_python`
    for all mathematical or algorithmic questions.
    """

    if not SEARXNG_URL:
        return "Search engine error: SEARXNG_URL is not configured."

    clean_query = _clean_query(query)
    if not clean_query:
        return "Search query cannot be empty."

    base_url = SEARXNG_URL.rstrip("/")

    # SearXNG's botdetection middleware blocks requests that lack X-Forwarded-For
    # or X-Real-IP headers. Direct Docker container-to-container calls never go
    # through a proxy, so these headers must be set explicitly.
    proxy_headers = {
        "X-Forwarded-For": "127.0.0.1",
        "X-Real-IP": "127.0.0.1",
    }

    search_res: httpx.Response | None = None
    last_error = "unknown error"

    paper_only = _research_paper_mode.get()
    search_category = "science" if paper_only else "general"

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(REQUEST_TIMEOUT_SECONDS),
        follow_redirects=True,
    ) as client:
        for attempt in range(1, MAX_ATTEMPTS + 1):
            try:
                response = await client.get(
                    f"{base_url}/search",
                    params={
                        "q": clean_query,
                        "format": "json",
                        "categories": search_category,
                    },
                    headers=proxy_headers,
                )
            except httpx.TransportError as exc:
                last_error = str(exc)
                if attempt < MAX_ATTEMPTS:
                    await asyncio.sleep(RETRY_BACKOFF_SECONDS)
                    continue
                return (
                    f"Failed to connect to SearXNG at {base_url} after "
                    f"{MAX_ATTEMPTS} attempts. Error: {exc}"
                )

            if response.status_code in RETRYABLE_STATUS and attempt < MAX_ATTEMPTS:
                last_error = f"HTTP {response.status_code}"
                delay = RETRY_BACKOFF_SECONDS
                retry_after = response.headers.get("Retry-After", "").strip()
                if retry_after.isdigit():
                    delay = min(float(retry_after), 3.0)
                await asyncio.sleep(delay)
                continue

            try:
                response.raise_for_status()
            except httpx.HTTPStatusError as exc:
                return (
                    f"Search engine error: {exc.response.status_code}. "
                    "Check SearXNG config."
                )

            search_res = response
            break

    if search_res is None:
        return f"Search engine error: {last_error}. Check SearXNG config."

    try:
        payload = search_res.json()
    except ValueError:
        return f"SearXNG returned non-JSON format: {search_res.text[:200]}"

    raw_results = payload.get("results", [])
    answers = payload.get("answers", [])

    if not raw_results and not answers:
        if paper_only:
            return "SearXNG returned zero research paper results for this query."
        return "SearXNG returned zero search results for this query."

    # Preserve SearXNG's relevance score ordering (highest score first)
    # instead of burying authoritative reference sites behind low-score results.
    valid_results = [
        item for item in raw_results
        if item.get("url") and item.get("title")
    ]
    valid_results.sort(key=lambda item: item.get("score", 0), reverse=True)
    top_results = valid_results[:8]

    search_output = []
    if answers:
        search_output.append("Direct Answer: " + " | ".join(str(a) for a in answers[:3]))

    for idx, item in enumerate(top_results, 1):
        title = item.get("title", "No Title").strip()
        url = item.get("url", "").strip()
        snippet = (item.get("content") or "No snippet available.").strip()

        meta_parts = []
        if paper_only:
            if item.get("journal"):
                meta_parts.append(f"Journal: {item['journal']}")
            if item.get("publishedDate"):
                meta_parts.append(f"Published: {item['publishedDate']}")
            if item.get("authors"):
                authors = item["authors"]
                if isinstance(authors, list):
                    authors = ", ".join(str(a) for a in authors[:5])
                meta_parts.append(f"Authors: {authors}")

        meta_line = f"\n   {' | '.join(meta_parts)}" if meta_parts else ""
        search_output.append(
            f"{idx}. Title: {title}\n"
            f"   URL: {url}{meta_line}\n"
            f"   Snippet: {snippet}"
        )

    return "\n\n".join(search_output)