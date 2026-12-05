"""Per-request guard against duplicate, failing, or runaway tool calls."""

from __future__ import annotations

import json
import logging

from services import tool_manager

_log = logging.getLogger("tool_guard")

_PERMANENT_ERROR_MARKERS = (
    "PERMANENT TOOL ERROR",
    "SEARXNG_URL is not configured",
)

_ERROR_PREFIXES = (
    "Tool error:",
    "PERMANENT TOOL ERROR",
    "TIMED OUT:",
    "Duplicate tool call blocked:",
)


def is_tool_error_result(func_name: str, result: str) -> bool:
    """Return True when a tool result represents an error or failed execution."""
    if result.startswith(_ERROR_PREFIXES):
        return True
    if func_name == "run_python" and "exit_code: 0\n" not in result:
        return True
    return False


class ToolExecutionGuard:
    """Tracks tool calls within a single chat turn to prevent duplicate or runaway loops."""

    def __init__(self, max_calls_per_tool: int = 3) -> None:
        self.max_calls_per_tool = max_calls_per_tool
        self._seen_calls: dict[tuple[str, str], str] = {}
        self._in_flight: set[tuple[str, str]] = set()
        self._permanent_failures: set[str] = set()
        self._call_counts: dict[str, int] = {}

    async def execute(
        self,
        func_name: str,
        raw_arguments: str | None,
        *,
        extra_args: dict | None = None,
        max_result_chars: int = 4000,
    ) -> tuple[str, bool]:
        """Validate, deduplicate, and execute a single tool call.

        Returns:
            ``(result_text, is_error)``
        """
        try:
            args = json.loads(raw_arguments or "{}")
            if not isinstance(args, dict):
                return (
                    f"Tool error: arguments for {func_name} must be a JSON object.",
                    True,
                )
        except json.JSONDecodeError as exc:
            return (
                f"Tool error: invalid JSON arguments for {func_name}: {exc}",
                True,
            )

        canonical_args = json.dumps(args, sort_keys=True, ensure_ascii=False)
        call_key = (func_name, canonical_args)

        if func_name in self._permanent_failures:
            _log.info("[ToolGuard] Blocked permanently failed tool=%s", func_name)
            return (
                f"Tool error: {func_name} is permanently unavailable in this environment. "
                "Do not call it again; answer the user directly.",
                True,
            )

        if call_key in self._seen_calls:
            _log.info("[ToolGuard] Blocked duplicate tool=%s", func_name)
            prev = self._seen_calls[call_key][:500]
            return (
                f"Duplicate tool call blocked: {func_name} was already called with these "
                "exact arguments. Do not repeat it; use the previous result or provide "
                f"your final answer now.\nPrevious result:\n{prev}",
                True,
            )

        if call_key in self._in_flight:
            _log.info("[ToolGuard] Blocked concurrent duplicate tool=%s", func_name)
            return (
                f"Duplicate tool call blocked: {func_name} is already running with these "
                "exact arguments in this batch.",
                True,
            )

        count = self._call_counts.get(func_name, 0)
        if count >= self.max_calls_per_tool:
            _log.info(
                "[ToolGuard] Per-tool limit (%d) reached for tool=%s",
                self.max_calls_per_tool,
                func_name,
            )
            return (
                f"Tool error: {func_name} has reached its per-request call limit "
                f"({self.max_calls_per_tool}). Stop calling {func_name} and synthesize "
                "your final answer from the results already gathered.",
                True,
            )

        self._call_counts[func_name] = count + 1
        self._in_flight.add(call_key)

        exec_args = {**args, **(extra_args or {})}
        try:
            raw_result = await tool_manager.execute(func_name, exec_args)
            result = str(raw_result)[:max_result_chars]
        except Exception as exc:
            _log.warning("[ToolGuard] %s raised error: %s", func_name, exc)
            result = f"Tool error: {exc}"
        finally:
            self._in_flight.discard(call_key)

        if any(marker in result for marker in _PERMANENT_ERROR_MARKERS):
            self._permanent_failures.add(func_name)

        self._seen_calls[call_key] = result
        return result, is_tool_error_result(func_name, result)
