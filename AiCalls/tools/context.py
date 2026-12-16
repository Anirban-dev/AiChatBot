"""Per-tool-call context propagated through LangChain tool execution."""

from contextvars import ContextVar

# (chat_id, tool_call_id) for the tool currently awaiting a browser result.
current_tool_call: ContextVar[tuple[str, str] | None] = ContextVar(
    "current_tool_call", default=None
)
