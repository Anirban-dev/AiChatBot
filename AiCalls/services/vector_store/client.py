"""Qdrant client lifecycle, collection naming, and embedding-dimension metadata.

This module is infrastructure, not an LLM tool. It is shared by document
ingestion, retrieval, and the admin compatibility check.
"""

from langchain_qdrant import QdrantVectorStore  # type: ignore
from qdrant_client import QdrantClient  # type: ignore
from qdrant_client.models import (  # type: ignore
    Distance,
    FieldCondition,
    Filter,
    MatchValue,
    VectorParams,
)

from config import settings
from lib.litellm_config import get_current_config
from services.embeddings import get_embeddings

EMBED_TIER = "free-embed"

# ---------------------------------------------------------------------------
# Singleton Qdrant Client Initialization & Metadata
# ---------------------------------------------------------------------------
_qdrant_client: QdrantClient | None = None
_vector_size: int | None = None
_vector_size_key: str | None = None


def get_client() -> QdrantClient:
    global _qdrant_client
    if _qdrant_client is None:
        _qdrant_client = QdrantClient(url=settings.QDRANT_URL, api_key=settings.QDRANT_API_KEY)
        print(f"[VectorStore] Connected to Qdrant at {settings.QDRANT_URL}")
    return _qdrant_client


def get_collection_name(chat_id: str) -> str:
    """Compute the physical collection name in Qdrant for a chat."""
    return f"{settings.QDRANT_COLLECTION_PREFIX}_{chat_id}" if chat_id else settings.QDRANT_COLLECTION_PREFIX


def _embed_signature() -> str:
    """Signature of the live embeddings model (name + base URL), so the cached
    vector dimension is invalidated whenever the admin switches providers."""
    for entry in get_current_config().get("model_list", []):
        if entry.get("model_name") == EMBED_TIER:
            p = entry.get("litellm_params", {}) or {}
            return f"{p.get('model')}|{p.get('api_base')}"
    return ""


def _get_vector_size() -> int:
    global _vector_size, _vector_size_key
    sig = _embed_signature()
    if _vector_size is None or sig != _vector_size_key:
        _vector_size = len(get_embeddings().embed_query("ping"))
        _vector_size_key = sig
        print(f"[VectorStore] Detected embedding dimension: {_vector_size}")
    return _vector_size


def collection_exists(name: str) -> bool:
    return any(c.name == name for c in get_client().get_collections().collections)


def ensure_collection(name: str) -> None:
    if not collection_exists(name):
        get_client().create_collection(
            collection_name=name,
            vectors_config=VectorParams(size=_get_vector_size(), distance=Distance.COSINE),
        )
        print(f"[VectorStore] Created Qdrant collection '{name}'")


def type_filter(doc_type: str) -> Filter:
    return Filter(
        must=[FieldCondition(key="metadata.type", match=MatchValue(value=doc_type))]
    )


def instantiate_vector_store(collection_name: str) -> QdrantVectorStore:
    """Wrap the Qdrant client in LangChain's vector-store interface."""
    return QdrantVectorStore(
        client=get_client(),
        collection_name=collection_name,
        embedding=get_embeddings(),
    )
