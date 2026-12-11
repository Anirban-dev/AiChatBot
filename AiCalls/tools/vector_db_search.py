"""LLM-facing tool: search the chat's uploaded documents.

All Qdrant and embedding logic lives in ``services.vector_store`` because the
same infrastructure is used by uploads, retrieval, and the admin compatibility
check. This module only defines the tool schema and formats results for the
model.

Only offered for `large`, `thinking`, and `critiq` modes, and only when the
chat actually has indexed documents.
"""

import logging
from typing import Optional

from langchain_core.documents import Document  # type: ignore
from langchain_core.tools import tool  # type: ignore

from services.vector_store import search as vector_store_search

_log = logging.getLogger("tools.vector_db_search")

_MAX_RESULTS = 2
_MAX_SNIPPET_CHARS = 350


def _format_results(results: list[Document]) -> str:
    """Render search hits as a compact block for the model's context window."""
    if not results:
        return "No relevant documents found in the uploaded files for this chat."

    formatted = [f"Found {len(results)} relevant snippet(s):"]
    for i, doc in enumerate(results, 1):
        metadata = doc.metadata or {}
        content = doc.page_content
        if len(content) > _MAX_SNIPPET_CHARS:
            content = content[:_MAX_SNIPPET_CHARS] + "..."
        formatted.append(
            f"[{i}] Source: {metadata.get('source', 'Unknown')} | Content:\n{content}"
        )

    return "\n\n".join(formatted)


@tool
async def vector_db_search(
    query: str,
    chat_id: Optional[str] = None,
    k: int = 4,
    active_path: Optional[list] = None,
) -> str:
    """Search ONLY the user's uploaded documents or files attached to this chat.

    DO NOT use this tool for math, arithmetic, prime checks, calculations,
    general knowledge, coding help, web lookups, or anything not contained in
    the uploaded files. Use run_python for calculations and web_search for
    current information.
    Only invoke it when the user has uploaded files or explicitly asks about
    their documents.

    Args:
        query: The search query string
        chat_id: The current chat ID
        k: Number of top results to return (default: 4)
        active_path: List of messages in the active conversation path (auto-injected by system)

    Returns:
        A formatted string containing the search results
    """
    try:
        results = await vector_store_search(
            query=query,
            chat_id=chat_id,
            k=min(k, _MAX_RESULTS),
        )
        return _format_results(results)
    except Exception as e:
        _log.error("Vector DB search error: %s", e)
        return f"Error searching vector database: {str(e)}"
