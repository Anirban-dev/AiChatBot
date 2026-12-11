"""Admin-facing diagnostics about embedding/vector-store compatibility."""

from .client import _embed_signature, _get_vector_size, get_client


def embed_vector_info() -> dict:
    """Dimension of the live embeddings model vs. dimensions of existing Qdrant
    collections. Used so the admin is warned when a configured embedding model
    would not be compatible with already-indexed documents."""
    model = _embed_signature() or None

    dimension = None
    error: str | None = None
    try:
        dimension = _get_vector_size()
    except Exception as e:
        error = str(e).splitlines()[0][:300]

    indexed_collections = 0
    indexed_dimensions: list[int] = []
    try:
        cols = get_client().get_collections().collections
        indexed_collections = len(cols)
        seen = set()
        for c in cols:
            try:
                info = get_client().get_collection(c.name)
                vs = info.config.params.vectors
                if isinstance(vs, dict):
                    sizes = [v.get("size") for v in vs.values() if v]
                else:
                    sizes = [getattr(vs, "size", None)]
                for s in sizes:
                    if s:
                        seen.add(int(s))
            except Exception:
                continue
        indexed_dimensions = sorted(seen)
    except Exception as e:
        if error is None:
            error = str(e).splitlines()[0][:300]

    return {
        "model": model,
        "dimension": dimension,
        "error": error,
        "indexed_collections": indexed_collections,
        "indexed_dimensions": indexed_dimensions,
    }
