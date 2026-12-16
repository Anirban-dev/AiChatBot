"""Registry, schemas, and invocation helpers for the LangChain tools.

This is tool-layer orchestration, so it lives beside the tool definitions
instead of under ``services/``.
"""

import json
import logging
import re
from copy import deepcopy
from functools import lru_cache

from langchain_core.utils.function_calling import convert_to_openai_tool
from .scrap_url import scrape_url
from .web_search import web_search
from .vector_db_search import vector_db_search
from .run_python import run_python

_log = logging.getLogger(__name__)

_BASE_TOOLS = (web_search, scrape_url, run_python)
_vector_db_tool = vector_db_search
_ALL_TOOLS = (*_BASE_TOOLS, _vector_db_tool)
_TOOL_MAP = {tool.name: tool for tool in _ALL_TOOLS}
_VECTOR_DB_MODES = frozenset(("large", "thinking", "critiq"))

# Presentation metadata for the admin catalog. Native tools are compiled into
# this service — they cannot be created or removed from the UI; only code
# changes / a redeploy can add a new native tool.
_NATIVE_TOOL_META: dict[str, dict] = {
    "web_search": {
        "category": "Web",
        "module": "tools/web_search.py",
        "requires": ["SEARXNG_URL"],
        "notes": "Searches the self-hosted SearXNG instance.",
    },
    "scrape_url": {
        "category": "Web",
        "module": "tools/scrap_url.py",
        "requires": ["CRAWL4AI_URL", "CRAWL4AI_API_TOKEN"],
        "notes": "Fetches pages through Crawl4AI; handles YouTube transcripts and image description.",
    },
    "run_python": {
        "category": "Compute",
        "module": "tools/run_python.py",
        "requires": [],
        "notes": "Runs code in the user browser via Pyodide (WebAssembly, offline).",
    },
    "vector_db_search": {
        "category": "Documents",
        "module": "tools/vector_db_search.py",
        "requires": ["QDRANT_URL", "Embedding provider (free-embed tier)"],
        "notes": "Searches only documents uploaded to the current chat.",
    },
}

_MODE_LABELS = {
    "small": "Small",
    "large": "Large",
    "thinking": "Thinking",
    "critiq": "Critiq",
}


def _vector_db_enabled(mode: str) -> bool:
    return mode in _VECTOR_DB_MODES


@lru_cache(maxsize=None)
def _schemas_for_mode(mode: str, include_vector_db: bool = True) -> tuple[dict, ...]:
    tools = (
        (*_BASE_TOOLS, _vector_db_tool)
        if (_vector_db_enabled(mode) and include_vector_db)
        else _BASE_TOOLS
    )
    schemas = []

    for tool_obj in tools:
        try:
            schemas.append(convert_to_openai_tool(tool_obj))
        except Exception:
            _log.exception("Unable to build schema for tool %r", tool_obj)

    return tuple(schemas)


def get_schemas(mode: str = 'large', include_vector_db: bool = True) -> list[dict]:
    """
    Return OpenAI-format function schemas for available tools based on mode.

    Args:
        mode: The current mode ('small', 'large', 'thinking', 'critiq')
              Vector DB is available for 'large', 'thinking' and 'critiq' modes
        include_vector_db: Whether uploaded documents exist/are referenced in the chat
    """
    return list(deepcopy(_schemas_for_mode(mode, include_vector_db)))


def get_tool_catalog() -> list[dict]:
    """Describe every native tool for the admin dashboard.

    The catalog is built from the same LangChain objects the agent actually
    uses, so names, descriptions and argument schemas cannot drift from the
    runtime toolset.
    """
    catalog: list[dict] = []

    for tool_obj in _ALL_TOOLS:
        meta = _NATIVE_TOOL_META.get(tool_obj.name, {})
        schema = convert_to_openai_tool(tool_obj)["function"]
        modes = ["large", "thinking", "critiq"]
        requires_documents = tool_obj.name == _vector_db_tool.name

        catalog.append({
            "name": schema["name"],
            "description": schema.get("description", ""),
            "source": "native",
            "category": meta.get("category", "Other"),
            "module": meta.get("module", ""),
            "requires": meta.get("requires", []),
            "notes": meta.get("notes", ""),
            "modes": modes,
            "mode_labels": [_MODE_LABELS[m] for m in modes],
            "requires_documents": requires_documents,
            "parameters": schema.get("parameters", {}),
        })

    return catalog


def get_tools(mode: str = 'large', include_vector_db: bool = True) -> dict:
    """
    Get the available tools map for the current mode.

    Args:
        mode: The current mode ('small', 'large', 'thinking', 'critiq', or another value)
        include_vector_db: Whether uploaded documents exist for this chat
    """
    available_tools = _TOOL_MAP.copy()

    # Vector DB is only offered for capable modes and only when the chat
    # actually has indexed documents in Qdrant.
    if mode == 'small' or not (_vector_db_enabled(mode) and include_vector_db):
        available_tools.pop(_vector_db_tool.name, None)

    return available_tools


async def execute(tool_name: str, args: dict):
    """
    Directly invoke a tool by name.
    
    Args:
        tool_name: The name of the registered tool to call
        args: Dictionary of arguments to pass to the tool's execution function
    """
    tool_obj = _TOOL_MAP.get(tool_name)
    if tool_obj is None:
        raise ValueError(f"Tool '{tool_name}' not found. Available: {list(_TOOL_MAP)}")
    return await tool_obj.ainvoke(args)


def is_vector_db_available(mode: str) -> bool:
    """
    Check if vector DB tool is available for the given mode.
    
    Args:
        mode: The current mode ('small', 'large', 'thinking', 'critiq')
    
    Returns:
        True if vector DB is available for 'large', 'thinking', or 'critiq' mode
    """
    return _vector_db_enabled(mode)


_SEARCH_URL_RE = re.compile(r"^\s*URL:\s*(https?://\S+)", re.MULTILINE)


def extract_tool_code(func_name: str, raw_arguments: str | None) -> str | None:
    """Extract the `code` string from a `run_python` tool call's JSON arguments."""
    if func_name != "run_python" or not raw_arguments:
        return None
    try:
        parsed = json.loads(raw_arguments)
    except (json.JSONDecodeError, TypeError):
        return None
    if isinstance(parsed, dict):
        code = parsed.get("code")
        return code if isinstance(code, str) else None
    return None


def extract_web_search_urls(result: str) -> list[str]:
    """Extract unique fetched URLs from `web_search` tool output."""
    if not result:
        return []
    seen: set[str] = set()
    urls: list[str] = []
    for url in _SEARCH_URL_RE.findall(result):
        if url not in seen:
            seen.add(url)
            urls.append(url)
    return urls