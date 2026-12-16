import asyncio
import json
import logging
import re
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Request, BackgroundTasks, HTTPException
from fastapi.responses import StreamingResponse
from litellm.exceptions import (
    RateLimitError,
    AuthenticationError,
    InternalServerError,
    ServiceUnavailableError,
    APIConnectionError,
    APIError,
)

from config import LLM_SMALL_MODEL, client, LLM_HIGH_MODEL, build_system_prompt, CONCURRENT_STREAMS
from services import vector_store as vs
from services import session_state as ss
from services.client_python import resolve_client_python
from state import active_streams, StreamState
from tools import registry as tool_registry
from tools.context import current_tool_call
from tools.guard import ToolExecutionGuard
from tools.web_search import set_research_paper_mode, reset_research_paper_mode
from lib.mongodb import chat_logs
from routes.critiq import run_critiq
from lib.agent_config import get_max_tool_iterations, DEFAULT_MAX_TOOL_ITERATIONS

router = APIRouter()

_log  = logging.getLogger("chat")
_IST  = ZoneInfo("Asia/Kolkata")

concurrency_limit    = asyncio.Semaphore(CONCURRENT_STREAMS)
_active_stream_count = 0

MAX_ITERATIONS  = DEFAULT_MAX_TOOL_ITERATIONS
MAX_TOOL_RESULT = 4000
_WINDOW_SIZE    = 10


def build_thinking_kwargs(mode: str, enable_thinking: bool) -> dict:
    if mode != "thinking" or not enable_thinking:
        return {}
    return {"thinking": {"type": "enabled", "budget_tokens": 8000}}


def build_tool_schemas(mode: str, include_vector_db: bool) -> list[dict]:
    """Tool schemas offered to the model for this request.

    The `small` fast tier does not support tool calling and receives no tools.
    All tool-capable tiers get their normal toolset.
    """
    if mode == "small":
        return []
    return tool_registry.get_schemas(mode, include_vector_db=include_vector_db)


async def _write_chat_log(doc: dict):
    try:
        doc["timestamp"] = datetime.now(_IST)
        await chat_logs.insert_one(doc)
    except Exception as exc:
        _log.error(f"[ChatLog] MongoDB write error: {exc}")


@router.post("/agent/chat")
async def stream_chat(request: Request, background_tasks: BackgroundTasks):
    global _active_stream_count

    user_id     = request.headers.get("X-User-Id", "unknown")
    chat_id_hdr = request.headers.get("X-Chat-Id", "")

    # ── 1. CAPACITY CHECK ─────────────────────────────────────────────────────
    if _active_stream_count >= CONCURRENT_STREAMS or concurrency_limit.locked():
        _log.warning(f"[Capacity] At capacity. user={user_id}")
        raise HTTPException(status_code=503, detail="AI Engine is at capacity. Please wait a few seconds.")

    try:
        await asyncio.wait_for(concurrency_limit.acquire(), timeout=2.0)
        _active_stream_count += 1
    except asyncio.TimeoutError:
        _log.warning(f"[Capacity] Semaphore timeout. user={user_id}")
        raise HTTPException(status_code=503, detail="AI Engine is at capacity. Please wait a few seconds.")

    slot_acquired = True

    try:
        body            = await request.json()
        chat_id         = body.get("chat_id", chat_id_hdr or "unknown")
        user_prompt     = body.get("message", "")
        active_path     = body.get("activePath", [])
        enable_thinking = body.get("enable_thinking", False)
        mode            = body.get("mode", "small")
        research_paper_mode = bool(body.get("research_paper_mode", False)) and mode != "small"

        user_text       = body.get("text", "")
        file_info       = body.get("fileInfo")
        file_data       = body.get("file")

        # Map current user content and text for LLM message format
        current_prompt = user_prompt
        current_text = user_text
        if file_info and file_data:
            current_prompt = file_data
            current_text = user_prompt

        _log.info(
            f"[Request] chat={chat_id} user={user_id} mode={mode} "
            f"history_len={len(active_path)} prompt_len={len(user_prompt)}"
        )

        # ── 2. BUILD SYSTEM PROMPT ────────────────────────────────────────────
        system = build_system_prompt()

        # Gate vector DB tool & prompt hint on whether uploaded documents exist or are referenced
        has_documents = bool(
            file_info
            or any(msg.get("fileInfo") for msg in active_path)
        )
        if not has_documents and tool_registry.is_vector_db_available(mode):
            try:
                has_documents = await asyncio.to_thread(vs.has_documents, chat_id)
            except Exception as e:
                _log.debug(f"[VectorDB] Document check failed for chat={chat_id}: {e}")

        vector_db_available = tool_registry.is_vector_db_available(mode) and has_documents

        # If vector DB is available and documents exist, note it in system prompt
        if vector_db_available:
            system += "\n\n━━━ VECTOR DATABASE ━━━\n- You have access to a vector database containing uploaded documents.\n- Use the vector_db_search tool when you need information from files.\n- Only call this tool for questions about the user's uploaded documents."

        if mode == "thinking":
            system += (
                "\n\n━━━ MODE DIRECTIVE: NATIVE REASONING ━━━\n"
                "- Use your native thinking capabilities to break down logic step-by-step.\n"
            )

        if research_paper_mode:
            system += (
                "\n\n━━━ RESEARCH PAPER MODE ━━━\n"
                "- Research Paper Mode is ACTIVE: `web_search` is restricted to SearXNG's `science` category (academic & scientific research papers only).\n"
                "- Formulate concise academic search queries (paper titles, authors, technical terms) to find peer-reviewed or preprint research papers.\n"
            )

        def format_message_content(role: str, content: str, text: str = None, file_info: dict = None):
            is_image = False
            if file_info:
                ext = file_info.get("extension", "").lower()
                mime = file_info.get("mimeType", "").lower()
                if ext in {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tiff"} or mime.startswith("image/"):
                    is_image = True
            elif content and content.startswith("data:image/"):
                is_image = True

            if is_image:
                content_list = [
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": content
                        }
                    }
                ]
                if text:
                    content_list.append({
                        "type": "text",
                        "text": text
                    })
                return content_list
            elif file_info:
                filename = file_info.get("name", "Unknown File")
                val = f"[Uploaded File: {filename}]\n{content}"
                if text:
                    val += f"\n\nUser Message:\n{text}"
                return val
            else:
                return content

        # ── 4. BUILD MESSAGE HISTORY ──────────────────────────────────────────
        # Use only active linear path for conversation branching
        messages = [{"role": "system", "content": system}]
        for msg in active_path:
            msg_content = msg.get("content", "")
            msg_text = msg.get("text")
            if msg.get("fileInfo") and msg.get("file"):
                msg_content = msg.get("file", "")
                msg_text = msg.get("content", "")

            messages.append({
                "role": msg["role"],
                "content": format_message_content(
                    msg["role"],
                    msg_content,
                    msg_text,
                    msg.get("fileInfo")
                )
            })
        messages.append({
            "role": "user",
            "content": format_message_content(
                "user",
                current_prompt,
                current_text,
                file_info
            )
        })

        # ── 5. SLIDING WINDOW STATE UPDATE ───────────────────────────────────
        if len(active_path) >= _WINDOW_SIZE and len(active_path) % _WINDOW_SIZE == 0:
            sliding_out = active_path[:_WINDOW_SIZE]
            background_tasks.add_task(ss.schedule_update, chat_id, sliding_out)

        thinking_kwargs = build_thinking_kwargs(mode, enable_thinking)

    except Exception as e:
        if slot_acquired:
            concurrency_limit.release()
            _active_stream_count = max(0, _active_stream_count - 1)
        _log.error(f"[Request] Setup error for chat={chat_id_hdr} user={user_id}: {e}")
        raise HTTPException(status_code=500, detail=str(e))

    # ── Streaming generator ───────────────────────────────────────────────────
    async def generate():
        global _active_stream_count

        gen_start        = time.monotonic()
        ttft_logged      = False
        total_tokens     = 0
        tool_calls_count = 0
        paper_token      = set_research_paper_mode(research_paper_mode)

        try:
            state = StreamState()
            active_streams[chat_id] = state

            if mode == "thinking":
                from config import LLM_THINKING_MODEL
                target_model = LLM_THINKING_MODEL
            elif mode == "small":
                target_model = LLM_SMALL_MODEL
            else:
                target_model = LLM_HIGH_MODEL

            _log.info(f"[Generate] Starting: tier={target_model} mode={mode} chat={chat_id}")

            # ── CRITIQ MODE: multi-agent orchestrator + up to 2 sub-workers ──
            if mode == "critiq":
                async for sse_chunk in run_critiq(
                    chat_id=chat_id,
                    user_id=user_id,
                    messages=messages,
                    active_path=active_path,
                    mode=mode,
                    enable_thinking=enable_thinking,
                    include_vector_db=vector_db_available,
                ):
                    if not active_streams.get(chat_id, StreamState()).active:
                        return
                    yield sse_chunk
                return

            # ── ALL MODES: stream and run tool calls (small has no tools) ──
            tool_schemas = build_tool_schemas(mode, vector_db_available)
            tool_kwargs = {"tools": tool_schemas, "tool_choice": "auto"} if tool_schemas else {}
            max_iterations = await get_max_tool_iterations()
            tool_guard = ToolExecutionGuard(max_calls_per_tool=3)
            for iteration in range(max_iterations):
                st = active_streams.get(chat_id)
                if st is None or not st.active:
                    return

                _log.info(f"[LLM Call] iteration={iteration+1}/{max_iterations} tier={target_model} chat={chat_id}")

                stream = await client.chat.completions.create(
                    model=target_model,
                    messages=messages,
                    stream=True,
                    user_id=user_id,
                    chat_id=chat_id,
                    mode=mode,
                    **tool_kwargs,
                    **thinking_kwargs,
                )
                state.raw_stream = stream._raw_stream

                tool_calls_buffer:   dict = {}
                text_content_buffer: list = []
                is_tool_call = False

                # Inline tag streaming state
                _think_buffer      = ""   # accumulates text seen inside <think>...</think>
                _in_think_block    = False
                _residual          = ""   # partial tag seen at the edge of a chunk

                async for chunk in stream:
                    if not active_streams.get(chat_id, StreamState()).active:
                        if hasattr(stream, 'aclose'):
                            await stream.aclose()
                        return

                    if not chunk.choices:
                        continue

                    delta = chunk.choices[0].delta

                    # A. Tool call delta chunks — accumulate, don't yield yet
                    if getattr(delta, "tool_calls", None) is not None:
                        is_tool_call = True
                        for tc in delta.tool_calls:
                            idx = tc.index
                            if idx not in tool_calls_buffer:
                                tool_calls_buffer[idx] = {
                                    "id":       tc.id or "",
                                    "type":     "function",
                                    "function": {"name": tc.function.name or "", "arguments": ""}
                                }
                            if tc.id:
                                tool_calls_buffer[idx]["id"] = tc.id
                            if tc.function and tc.function.name:
                                tool_calls_buffer[idx]["function"]["name"] = tc.function.name
                                _log.debug(f"[ToolCall] name={tc.function.name} chat={chat_id}")
                            if tc.function and tc.function.arguments:
                                tool_calls_buffer[idx]["function"]["arguments"] += tc.function.arguments

                    elif (
                        getattr(delta, "content", None) is not None or
                        getattr(delta, "reasoning_content", None) is not None
                    ):
                        native_reasoning = getattr(delta, "reasoning_content", None)
                        content = getattr(delta, "content", None)

                        # Native reasoning field → pass straight through
                        if native_reasoning:
                            yield f"data: {json.dumps({'reasoning_token': native_reasoning})}\n\n"

                        if content:
                            # Combine with any unprocessed residual from the previous chunk
                            working = _residual + content
                            _residual = ""
                            out_tokens = ""

                            i = 0
                            while i < len(working):
                                if _in_think_block:
                                    end = working.find("</think>", i)
                                    if end == -1:
                                        # Stream reasoning live while guarding against partial "</think>" at chunk tail
                                        tail = working[i:]
                                        CLOSE_TAG = "</think>"
                                        partial = ""
                                        for k in range(1, len(CLOSE_TAG)):
                                            if tail.endswith(CLOSE_TAG[:k]):
                                                partial = CLOSE_TAG[:k]
                                                break
                                        emit_part = tail[: len(tail) - len(partial)] if partial else tail
                                        if partial:
                                            _residual = partial
                                        if emit_part:
                                            yield f"data: {json.dumps({'reasoning_token': emit_part})}\n\n"
                                        i = len(working)
                                    else:
                                        # Found </think> — emit remaining reasoning up to it
                                        emit_part = working[i:end]
                                        _in_think_block = False
                                        i = end + len("</think>")
                                        if emit_part:
                                            yield f"data: {json.dumps({'reasoning_token': emit_part})}\n\n"
                                else:
                                    start = working.find("<think>", i)
                                    if start == -1:
                                        # No opening tag found — check for a partial tag at the tail
                                        # so we don't accidentally yield "<thi" as a token
                                        tail = working[i:]
                                        OPEN_TAG = "<think>"
                                        partial = ""
                                        for k in range(1, len(OPEN_TAG)):
                                            if tail.endswith(OPEN_TAG[:k]):
                                                partial = OPEN_TAG[:k]
                                                break
                                        if partial:
                                            out_tokens += tail[: len(tail) - len(partial)]
                                            _residual = partial
                                        else:
                                            out_tokens += tail
                                        i = len(working)
                                    else:
                                        # Yield everything before the tag, then enter think mode
                                        out_tokens += working[i:start]
                                        _in_think_block = True
                                        i = start + len("<think>")

                            if out_tokens:
                                if not ttft_logged:
                                    ttft_ms = int((time.monotonic() - gen_start) * 1000)
                                    _log.info(f"[TTFT] chat={chat_id} ttft={ttft_ms}ms iter={iteration+1} tier={target_model}")
                                    ttft_logged = True
                                text_content_buffer.append(out_tokens)
                                total_tokens += 1
                                yield f"data: {json.dumps({'token': out_tokens})}\n\n"
                                await asyncio.sleep(0)

                # Flush any unclosed <think> block (model didn't emit </think>)
                if _in_think_block and _think_buffer.strip():
                    yield f"data: {json.dumps({'reasoning_token': _think_buffer})}\n\n"
                    _think_buffer = ""
                # Flush any partial-tag residual as normal content
                if _residual:
                    text_content_buffer.append(_residual)
                    yield f"data: {json.dumps({'token': _residual})}\n\n"
                    _residual = ""

                # Stream finished for this iteration
                full_text = "".join(text_content_buffer)

                # Clean up Qwen/DeepSeek control tokens & inline tool tokens if model outputted them into text
                if not is_tool_call and ("<|message|>" in full_text or "commentary" in full_text or "<function>" in full_text or "<tool_call>" in full_text):
                    # Check for inline function / tool call patterns (e.g. commentary<|message|>... or <function>web_search{...}</function>)
                    tool_matches = re.findall(
                        r"(?:<function>|<tool_call>|commentary<\|message\|>)?\s*(\w+)\s*(?:\{.*?\})?\s*(?:</function>|</tool_call>|<\|end\|>|$)",
                        full_text,
                        re.DOTALL,
                    )
                    tool_names_known = set(tool_registry.get_tools().keys())

                    if "<function>" in full_text or "<tool_call>" in full_text:
                        func_matches = re.findall(
                            r"(?:<function>|<tool_call>)\s*(\w+)\s*(\{.*?\})?\s*(?:</function>|</tool_call>|$)",
                            full_text,
                            re.DOTALL,
                        )
                        if func_matches:
                            is_tool_call = True
                            for idx, (func_name, raw_args) in enumerate(func_matches):
                                raw_args = raw_args.strip() if raw_args else "{}"
                                try:
                                    json.loads(raw_args)
                                    args_str = raw_args
                                except json.JSONDecodeError:
                                    args_str = "{}"
                                call_id = f"call_inline_{iteration}_{idx}"
                                tool_calls_buffer[len(tool_calls_buffer)] = {
                                    "id": call_id,
                                    "type": "function",
                                    "function": {"name": func_name, "arguments": args_str},
                                }

                if not is_tool_call:
                    # Clean any leaked control tokens from visible output buffer
                    clean_text = re.sub(r"<\|message\|>|<\|end\|>|commentary<\|message\|>", "", full_text).strip()
                    if clean_text != full_text:
                        text_content_buffer = [clean_text]

                    # No tools called → text was already streamed → done
                    _log.info(f"[Generate] Complete: chat={chat_id} iter={iteration+1} tokens={total_tokens}")
                    break

                # ── Execute tool calls ────────────────────────────────────────
                tool_calls = list(tool_calls_buffer.values())
                tool_calls_count += len(tool_calls)
                tool_names = [tc["function"]["name"] for tc in tool_calls]
                _log.info(f"[Tools] Executing: {tool_names} chat={chat_id}")

                # 1. Inform Node.js that tools are running (Triggers MongoDB log)
                for tc in tool_calls:
                    func_name = tc["function"]["name"]
                    code = tool_registry.extract_tool_code(func_name, tc["function"].get("arguments"))
                    tool_payload = {
                        "tool_call": {
                            "id": tc["id"],
                            "name": func_name,
                        },
                        "status": "running",
                        **({"code": code} if code is not None else {}),
                    }
                    yield f"data: {json.dumps(tool_payload)}\n\n"

                messages.append({
                    "role":       "assistant",
                    "tool_calls": tool_calls,
                    "content":    "".join(text_content_buffer) if text_content_buffer else None,
                })

                async def _run(tc):
                    func_name = tc["function"]["name"]
                    extra_args = (
                        {"active_path": active_path, "chat_id": chat_id}
                        if func_name == "vector_db_search"
                        else None
                    )
                    if extra_args:
                        _log.debug(f"[Tool] vector_db_search with chat_id={chat_id} and active_path of {len(active_path)} messages")
                    token = current_tool_call.set((str(chat_id), str(tc["id"])))
                    try:
                        return await tool_guard.execute(
                            func_name,
                            tc["function"].get("arguments"),
                            extra_args=extra_args,
                            max_result_chars=MAX_TOOL_RESULT,
                        )
                    finally:
                        current_tool_call.reset(token)

                results = await asyncio.gather(*[_run(tc) for tc in tool_calls])

                for tc, (result, is_error) in zip(tool_calls, results):
                    # 1. Tell Node.js the tool finished (Updates MongoDB)
                    func_name = tc["function"]["name"]
                    code = tool_registry.extract_tool_code(func_name, tc["function"].get("arguments"))
                    urls = (
                        tool_registry.extract_web_search_urls(result)
                        if func_name == "web_search" and not is_error
                        else []
                    )
                    tool_payload = {
                        "tool_call": {
                            "id": tc["id"],
                            "name": func_name,
                        },
                        "status": "failed" if is_error else "completed",
                        "result": result if not is_error else "",
                        "error": result if is_error else "",
                        **({"code": code} if code is not None else {}),
                        **({"urls": urls} if urls else {}),
                    }
                    yield f"data: {json.dumps(tool_payload)}\n\n"

                    # 2. Append to Python's internal history
                    messages.append({
                        "role":         "tool",
                        "tool_call_id": tc["id"],
                        "name":         tc["function"]["name"],
                        "content":      result,
                    })

            else:
                _log.warning(f"[Generate] Hit max tool iterations={max_iterations}; running final synthesis without tools chat={chat_id}")
                messages.append({
                    "role": "system",
                    "content": (
                        "Tool call limit reached. Do NOT attempt any more tool calls. "
                        "Provide your best final answer now using the tool outputs already in the conversation, "
                        "or concisely explain why the task could not be completed."
                    ),
                })
                synthesis_stream = await client.chat.completions.create(
                    model=target_model,
                    messages=messages,
                    stream=True,
                    user_id=user_id,
                    chat_id=chat_id,
                    mode=mode,
                    **thinking_kwargs,
                )
                state.raw_stream = synthesis_stream._raw_stream
                synthesis_tokens = 0
                async for chunk in synthesis_stream:
                    if not active_streams.get(chat_id, StreamState()).active:
                        if hasattr(synthesis_stream, 'aclose'):
                            await synthesis_stream.aclose()
                        return
                    if not chunk.choices:
                        continue
                    delta = chunk.choices[0].delta
                    native_reasoning = getattr(delta, "reasoning_content", None)
                    content = getattr(delta, "content", None)
                    if native_reasoning:
                        yield f"data: {json.dumps({'reasoning_token': native_reasoning})}\n\n"
                    if content:
                        synthesis_tokens += 1
                        total_tokens += 1
                        yield f"data: {json.dumps({'token': content})}\n\n"
                        await asyncio.sleep(0)
                if synthesis_tokens == 0:
                    fallback_notice = "\n\n[Agent hit the maximum iteration limit without a final answer.]"
                    yield f"data: {json.dumps({'token': fallback_notice})}\n\n"

        except RateLimitError:
            _log.warning(f"[RateLimit] Quota hit: chat={chat_id} user={user_id}")
            # Use standard SSE error event
            yield f"event: error\ndata: {json.dumps({'message': 'Rate limit hit — please wait a moment and try again.'})}\n\n"

        except (AuthenticationError, InternalServerError, ServiceUnavailableError, APIConnectionError, APIError) as e:
            # Every routed provider failed (litellm retried each deployment).
            # Forward the actual provider message (truncated) so the UI can
            # show WHY it failed instead of a generic "unavailable" message.
            # Ping bypasses the router, so this is where router-only failures surface.
            _log.error(f"[ProviderDown] chat={chat_id} user={user_id} error={e}", exc_info=True)
            detail = str(e).splitlines()[0][:400] if str(e).strip() else type(e).__name__
            yield f"event: error\ndata: {json.dumps({'message': f'LLM request failed: {detail}'})}\n\n"

        except Exception as e:
            _log.error(f"[Generate] Pipeline error: chat={chat_id} user={user_id} error={e}", exc_info=True)
            yield f"event: error\ndata: {json.dumps({'message': f'Engine Error: {str(e)}'})}\n\n"

        finally:
            elapsed = int((time.monotonic() - gen_start) * 1000)
            _log.info(
                f"[Done] chat={chat_id} user={user_id} elapsed={elapsed}ms "
                f"tokens={total_tokens} tool_calls={tool_calls_count}"
            )
            asyncio.ensure_future(_write_chat_log({
                "chat_id":      chat_id,
                "user_id":      user_id,
                "mode":         mode,
                "elapsed_ms":   elapsed,
                "total_tokens": total_tokens,
                "tool_calls":   tool_calls_count,
            }))

            st = active_streams.get(chat_id)
            if st and st.raw_stream and hasattr(st.raw_stream, 'aclose'):
                try:
                    await st.raw_stream.aclose()
                except Exception:
                    pass
            active_streams.pop(chat_id, None)
            reset_research_paper_mode(paper_token)
            concurrency_limit.release()
            _active_stream_count = max(0, _active_stream_count - 1)

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
        },
    )



@router.post("/agent/tool-result")
async def client_tool_result(request: Request):
    """Receive a browser (Pyodide/WebAssembly) execution result.

    The Node backend authenticates the user and forwards only the matching
    chat/tool-call pair, so a result can never resolve another chat's call.
    """
    body = await request.json()
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Invalid JSON body")

    chat_id = body.get("chat_id")
    tool_call_id = body.get("tool_call_id")
    if not isinstance(chat_id, str) or not chat_id or not isinstance(tool_call_id, str) or not tool_call_id:
        raise HTTPException(status_code=400, detail="chat_id and tool_call_id are required")

    payload = {
        "stdout": body.get("stdout") if isinstance(body.get("stdout"), str) else "",
        "stderr": body.get("stderr") if isinstance(body.get("stderr"), str) else "",
        "exit_code": body.get("exit_code", 1),
        "timed_out": bool(body.get("timed_out", False)),
    }
    if not resolve_client_python(chat_id, tool_call_id, payload):
        raise HTTPException(status_code=404, detail="No pending browser Python execution for this tool call")

    _log.info(f"[ClientPython] result chat={chat_id} tool_call={tool_call_id} exit={payload['exit_code']}")
    return {"ok": True}


@router.post("/agent/stop")
async def stop_chat(request: Request):
    body    = await request.json()
    chat_id = body.get("chat_id")
    state   = active_streams.get(chat_id)
    if not state:
        return {"message": "No active stream for this chat"}

    state.active = False

    if state.completion_task and not state.completion_task.done():
        state.completion_task.cancel()
    for task in state.tool_tasks:
        if not task.done():
            task.cancel()
    if state.raw_stream and hasattr(state.raw_stream, 'aclose'):
        try:
            await state.raw_stream.aclose()
        except Exception:
            pass

    active_streams.pop(chat_id, None)
    _log.info(f"[Stop] Stream stopped: chat={chat_id}")
    return {"message": "Stream stopped"}