"""Tool-run policy: duplicate, runaway, and permanent-failure protection."""

import json

import pytest

from tools import registry
from tools.guard import ToolExecutionGuard, is_tool_error_result


@pytest.fixture
def calls(monkeypatch):
    """Record tool invocations and give each test a clean fake registry."""
    recorded: list[tuple[str, dict]] = []

    async def fake_execute(name, args):
        recorded.append((name, args))
        return "ok"

    monkeypatch.setattr(registry, "execute", fake_execute)
    return recorded


@pytest.mark.parametrize(
    "result",
    [
        "Tool error: boom",
        "PERMANENT TOOL ERROR: nope",
        "TIMED OUT: too slow",
        "Duplicate tool call blocked: x",
    ],
)
def test_error_prefixes_are_detected(result):
    assert is_tool_error_result("web_search", result) is True


def test_run_python_success_requires_exit_code_zero():
    assert is_tool_error_result("run_python", "exit_code: 0\nstdout:\n42") is False
    assert is_tool_error_result("run_python", "exit_code: 1\nstdout:") is True


async def test_duplicate_call_is_blocked_and_executed_once(calls):
    guard = ToolExecutionGuard()

    first, first_error = await guard.execute("web_search", '{"query": "x"}')
    second, second_error = await guard.execute("web_search", '{"query": "x"}')

    assert (first, first_error) == ("ok", False)
    assert second_error is True
    assert "Duplicate tool call blocked" in second
    assert len(calls) == 1


async def test_argument_order_does_not_defeat_deduplication(calls):
    guard = ToolExecutionGuard()

    await guard.execute("web_search", '{"query": "x", "limit": 3}')
    _, is_error = await guard.execute(
        "web_search", '{"limit": 3, "query": "x"}'
    )

    assert is_error is True
    assert len(calls) == 1


@pytest.mark.parametrize("raw", ["not-json", '["a list"]'])
async def test_invalid_arguments_are_rejected(calls, raw):
    guard = ToolExecutionGuard()

    result, is_error = await guard.execute("web_search", raw)

    assert is_error is True
    assert result.startswith("Tool error:")
    assert calls == []


async def test_per_tool_limit_blocks_runaway_loops(calls):
    guard = ToolExecutionGuard(max_calls_per_tool=2)

    for i in range(2):
        result, is_error = await guard.execute(
            "web_search", json.dumps({"query": f"q{i}"})
        )
        assert (result, is_error) == ("ok", False)

    result, is_error = await guard.execute("web_search", '{"query": "q3"}')

    assert is_error is True
    assert "per-request call limit" in result
    assert len(calls) == 2


async def test_permanent_failure_blocks_the_tool_for_the_turn(monkeypatch):
    calls: list[tuple[str, dict]] = []

    async def failing(name, args):
        calls.append((name, args))
        return "Tool error: SEARXNG_URL is not configured"

    monkeypatch.setattr(registry, "execute", failing)
    guard = ToolExecutionGuard()

    first, first_error = await guard.execute("web_search", '{"query": "a"}')
    second, second_error = await guard.execute("web_search", '{"query": "b"}')

    assert first_error is True
    assert second_error is True
    assert "permanently unavailable" in second
    assert len(calls) == 1


async def test_extra_args_are_merged_into_the_tool_call(calls):
    guard = ToolExecutionGuard()

    await guard.execute(
        "vector_db_search",
        '{"query": "docs"}',
        extra_args={"chat_id": "chat-1", "active_path": []},
    )

    name, args = calls[0]
    assert name == "vector_db_search"
    assert args == {"query": "docs", "chat_id": "chat-1", "active_path": []}


async def test_exceptions_become_error_results(monkeypatch):
    async def explode(name, args):
        raise RuntimeError("boom")

    monkeypatch.setattr(registry, "execute", explode)
    guard = ToolExecutionGuard()

    result, is_error = await guard.execute("run_python", '{"code": "print(1)"}')

    assert is_error is True
    assert result == "Tool error: boom"
