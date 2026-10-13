"""Registry and invocation helpers for the application's LangChain tools."""

import logging
from copy import deepcopy
from functools import lru_cache

from langchain_core.utils.function_calling import convert_to_openai_tool
from tools.scrap_url import scrape_url
from tools.web_search import web_search
from tools.vector_db_search import vector_db_tool

_log = logging.getLogger(__name__)

_BASE_TOOLS = (web_search, scrape_url)
_vector_db_tool = vector_db_tool
_ALL_TOOLS = (*_BASE_TOOLS, _vector_db_tool)
_TOOL_MAP = {tool.name: tool for tool in _ALL_TOOLS}
_VECTOR_DB_MODES = frozenset(("large", "thinking", "critiq"))


def _vector_db_enabled(mode: str) -> bool:
    return mode in _VECTOR_DB_MODES


@lru_cache(maxsize=None)
def _schemas_for_mode(mode: str) -> tuple[dict, ...]:
    tools = (*_BASE_TOOLS, _vector_db_tool) if _vector_db_enabled(mode) else _BASE_TOOLS
    schemas = []

    for tool_obj in tools:
        try:
            schemas.append(convert_to_openai_tool(tool_obj))
        except Exception:
            _log.exception("Unable to build schema for tool %r", tool_obj)

    return tuple(schemas)


def get_schemas(mode: str = 'large') -> list[dict]:
    """
    Return OpenAI-format function schemas for available tools based on mode.
    
    Args:
        mode: The current mode ('small', 'large', 'thinking', 'critiq')
              Vector DB is available for 'large', 'thinking' and 'critiq' modes
    """
    return list(deepcopy(_schemas_for_mode(mode)))


def get_tools(mode: str = 'large') -> dict:
    """
    Get the available tools map for the current mode.
    
    Args:
        mode: The current mode ('small', 'large', 'thinking', 'critiq', or another value)
    """
    available_tools = _TOOL_MAP.copy()
    
    # Remove vector DB tool for small mode
    if mode == 'small':
        available_tools.pop(_vector_db_tool.name)
    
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