import os
from lib.mongodb import db

_COLLECTION = db["agentconfigs"]
_DOC_ID = "tool_settings"
DEFAULT_MAX_TOOL_ITERATIONS = 5
MIN_MAX_TOOL_ITERATIONS = 1
MAX_MAX_TOOL_ITERATIONS = 20


def _clamp_iterations(value) -> int:
    try:
        n = int(value)
    except Exception:
        n = DEFAULT_MAX_TOOL_ITERATIONS
    return max(MIN_MAX_TOOL_ITERATIONS, min(MAX_MAX_TOOL_ITERATIONS, n))


async def get_tool_settings() -> dict:
    doc = await _COLLECTION.find_one({"_id": _DOC_ID}) or {}
    return {
        "maxToolIterations": _clamp_iterations(doc.get("maxToolIterations", DEFAULT_MAX_TOOL_ITERATIONS)),
        "defaultMaxToolIterations": DEFAULT_MAX_TOOL_ITERATIONS,
        "minMaxToolIterations": MIN_MAX_TOOL_ITERATIONS,
        "maxMaxToolIterationsLimit": MAX_MAX_TOOL_ITERATIONS,
    }


async def get_max_tool_iterations() -> int:
    settings = await get_tool_settings()
    return settings["maxToolIterations"]


async def update_tool_settings(max_tool_iterations) -> dict:
    value = _clamp_iterations(max_tool_iterations)
    await _COLLECTION.update_one(
        {"_id": _DOC_ID},
        {"$set": {"maxToolIterations": value}},
        upsert=True,
    )
    return await get_tool_settings()
