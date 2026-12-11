"""Document indexing, retrieval, and deletion for per-chat Qdrant collections."""

import asyncio

from cachetools import LRUCache
from langchain_core.documents import Document
from langchain_qdrant import QdrantVectorStore  # type: ignore
from qdrant_client.models import (  # type: ignore
    FieldCondition,
    Filter,
    FilterSelector,
    MatchValue,
)

from config import TOP_K_RESULTS

from .client import (
    collection_exists,
    get_client,
    get_collection_name,
    instantiate_vector_store,
)

# ---------------------------------------------------------------------------
# Locks and Memory Cache Configuration
# ---------------------------------------------------------------------------
_store_locks: dict[str, asyncio.Lock] = {}
_MAX_CACHED_STORES = 20


def _get_lock(chat_id: str) -> asyncio.Lock:
    if chat_id not in _store_locks:
        _store_locks[chat_id] = asyncio.Lock()
    return _store_locks[chat_id]


_stores: LRUCache[str, QdrantVectorStore] = LRUCache(maxsize=_MAX_CACHED_STORES)

# ---------------------------------------------------------------------------
# Visual query routing heuristics
# ---------------------------------------------------------------------------
_VISUAL_KEYWORDS = {
    "image", "images", "picture", "pictures", "photo", "photos",
    "diagram", "diagrams", "figure", "figures", "chart", "charts",
    "illustration", "graphic", "visual", "screenshot",
    "what does it look like", "show", "depicted", "drawn", "displayed",
}


def _is_visual_query(query: str) -> bool:
    q = query.lower()
    return any(kw in q for kw in _VISUAL_KEYWORDS)


# ---------------------------------------------------------------------------
# Public Business Logic API
# ---------------------------------------------------------------------------
def get_store(chat_id: str) -> QdrantVectorStore | None:
    if chat_id in _stores:
        return _stores[chat_id]

    name = get_collection_name(chat_id)
    if not collection_exists(name):
        return None

    store = instantiate_vector_store(name)
    _stores[chat_id] = store
    return store


def has_documents(chat_id: str) -> bool:
    """True only when this chat has a Qdrant collection with at least one point."""
    if not chat_id:
        return False

    name = get_collection_name(chat_id)
    try:
        if not collection_exists(name):
            return False
        return get_client().count(collection_name=name).count > 0
    except Exception as e:
        print(f"[VectorStore] Document check failed for chat '{chat_id}': {e}")
        return False


async def add_documents(docs: list[Document], chat_id: str) -> None:
    async with _get_lock(chat_id):
        name = get_collection_name(chat_id)

        if chat_id not in _stores:
            store = instantiate_vector_store(name)
            _stores[chat_id] = store

        store = _stores[chat_id]
        await asyncio.to_thread(store.add_documents, docs)
        print(f"[VectorStore] Upserted {len(docs)} chunks for chat '{chat_id}'")


async def search(
    query: str,
    chat_id: str,
    k: int = TOP_K_RESULTS,
    active_path: list | None = None,
) -> list[Document]:
    store = get_store(chat_id)
    if store is None:
        return []

    # If active_path is provided, build condition for message IDs in active linear path
    path_filter_conditions: list[FieldCondition] = []
    if active_path:
        message_ids = [msg.get("_id") for msg in active_path if msg.get("_id")]
        for msg_id in message_ids:
            path_filter_conditions.append(
                FieldCondition(key="metadata.message_id", match=MatchValue(value=str(msg_id)))
            )

    def _build_filter(doc_type: str) -> Filter:
        must = [FieldCondition(key="metadata.type", match=MatchValue(value=doc_type))]
        if path_filter_conditions:
            must.extend(path_filter_conditions)
        return Filter(must=must)

    text_task = asyncio.to_thread(
        store.similarity_search, query, k=k, filter=_build_filter("content")
    )
    image_task = asyncio.to_thread(
        store.similarity_search, query, k=k, filter=_build_filter("embedded_image")
    )

    text_chunks, image_chunks = await asyncio.gather(text_task, image_task)

    if _is_visual_query(query):
        merged = (image_chunks + text_chunks)[:k]
    else:
        merged = (text_chunks + image_chunks)[:k]

    return merged


def delete_by_source(filename: str, chat_id: str) -> None:
    client = get_client()
    name = get_collection_name(chat_id)

    if not collection_exists(name):
        print(f"[VectorStore] No collection for chat '{chat_id}' — skipping delete")
        return

    client.delete(
        collection_name=name,
        points_selector=FilterSelector(
            filter=Filter(must=[FieldCondition(key="metadata.source", match=MatchValue(value=filename))])
        ),
    )

    remaining = client.count(collection_name=name).count
    if remaining == 0:
        client.delete_collection(collection_name=name)
        _stores.pop(chat_id, None)
        print(f"[VectorStore] Dropped empty collection '{name}' after purging '{filename}'")
    else:
        print(f"[VectorStore] Deleted '{filename}' in '{chat_id}'. Remaining points: {remaining}")