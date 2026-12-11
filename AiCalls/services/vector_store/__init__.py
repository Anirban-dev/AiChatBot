"""Vector-store infrastructure for uploaded documents.

This package is deliberately **not** the LLM tool. It owns Qdrant client
lifecycle, per-chat collections, ingestion, retrieval, deletion, and admin
diagnostics. The LLM-callable ``vector_db_search`` tool in
``tools/vector_db_search.py`` is a thin adapter over :func:`search`.
"""

from .client import (
    collection_exists,
    ensure_collection,
    get_client,
    get_collection_name,
    instantiate_vector_store,
    type_filter,
)
from .diagnostics import embed_vector_info
from .store import (
    add_documents,
    delete_by_source,
    get_store,
    has_documents,
    search,
)

__all__ = [
    "add_documents",
    "collection_exists",
    "delete_by_source",
    "embed_vector_info",
    "ensure_collection",
    "get_client",
    "get_collection_name",
    "get_store",
    "has_documents",
    "instantiate_vector_store",
    "search",
    "type_filter",
]
