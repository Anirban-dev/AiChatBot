"""LangChain tool wrapper around the browser WebAssembly Python sandbox."""

from langchain_core.tools import tool

from services.client_python import TIMEOUT_SECONDS, run_client_python
from .context import current_tool_call


@tool
async def run_python(code: str) -> str:
    """Execute Python 3 code in the user's browser (Pyodide/WebAssembly) and return the result.

    Use this for EVERY non-trivial calculation: arithmetic beyond simple mental
    math, large-number arithmetic, primality checks, factorisation, exact
    decimal/fraction math, combinatorics, statistics, or validating a computed
    answer. Never guess a computed number and never use web_search for math.

    The sandbox runs client-side in the user's browser tab (CPython compiled to
    WebAssembly via Pyodide), has the Python standard library only, no network,
    no host files, and a hard time limit. Put the answer in print(...) so it is
    returned to you. The tool result is added back to the conversation so you
    can verify it before replying to the user.

    Args:
        code: A self-contained Python 3 script. Use print() for the answer.
    """
    context = current_tool_call.get()
    if context is None:
        return (
            "PERMANENT TOOL ERROR (do not retry run_python in this conversation): "
            "no browser Python session is attached to this request. "
            "The user must keep the chat tab open while Python runs."
        )

    chat_id, tool_call_id = context
    result = await run_client_python(chat_id, tool_call_id, code)

    stdout = str(result.get("stdout", ""))
    stderr = str(result.get("stderr", ""))
    exit_code = result.get("exit_code")
    timed_out = bool(result.get("timed_out", False))

    if timed_out:
        return (
            f"TIMED OUT: the browser sandbox was stopped after {TIMEOUT_SECONDS:g}s.\n"
            f"Hint: optimize your algorithm (e.g. use Miller-Rabin for large primes "
            f"instead of trial division) or reduce the search space.\n"
            f"stdout:\n{stdout}\n"
            f"stderr:\n{stderr}"
        )

    if exit_code in (126, 127):
        return (
            f"PERMANENT TOOL ERROR (do not retry run_python in this conversation): "
            f"exit_code={exit_code}\n"
            f"stdout:\n{stdout}\n"
            f"stderr:\n{stderr}"
        )

    if exit_code == 0 and not stdout.strip() and not stderr.strip():
        return (
            "exit_code: 0\n"
            "stdout: (empty - nothing was printed; use print(...) to output your result)\n"
            "stderr:\n"
        )

    return (
        f"exit_code: {exit_code}\n"
        f"stdout:\n{stdout}\n"
        f"stderr:\n{stderr}"
    )
