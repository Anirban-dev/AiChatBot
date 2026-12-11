# routes/speech.py
"""
Speech-to-text (ASR) endpoints backed by the admin-managed `speechllm` tier.
Audio bytes are forwarded to the litellm Router's transcription API.
"""
import os
import tempfile
from datetime import datetime, timezone
from fastapi import APIRouter, UploadFile, File, HTTPException, Body  # type: ignore
from lib.litellm_config import _llm_log, _schedule_log, get_current_config
from lib import litellm_config

speech_router = APIRouter()

MAX_AUDIO_BYTES = 25 * 1024 * 1024  # 25 MB
MAX_REFINE_CHARS = 8000


@speech_router.post("/agent/stt")
async def transcribe_audio(file: UploadFile = File(...)):
    # Pre-flight: a Speech (ASR) provider must be configured on the router.
    configured = any(
        entry.get("model_name") == "speechllm"
        for entry in get_current_config().get("model_list", [])
    )
    if not configured:
        raise HTTPException(
            status_code=503,
            detail="Speech-to-text is not configured yet. Ask an administrator to add a Speech (ASR) provider.",
        )

    filename   = file.filename or "speech.webm"
    ext        = os.path.splitext(filename)[1].lower() or ".webm"
    contents   = await file.read()

    if not contents:
        raise HTTPException(status_code=400, detail="Empty audio file received")
    if len(contents) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio file too large (max 25MB)")

    start       = datetime.now(timezone.utc)
    tmp         = tempfile.NamedTemporaryFile(delete=False, suffix=ext)
    tmp_path    = tmp.name
    text        = ""

    try:
        tmp.write(contents)
        tmp.close()
        with open(tmp_path, "rb") as audio_file:
            response = await litellm_config.router.atranscription(
                model="speechllm",
                file=audio_file,
            )
        text = response.get("text", "") if isinstance(response, dict) else getattr(response, "text", "") or ""
    except Exception as e:
        latency = int((datetime.now(timezone.utc) - start).total_seconds() * 1000)
        status_code = getattr(e, "status_code", None)
        short = str(e).split('\n')[0][:200]
        _llm_log.error(f"FAILURE tier=speechllm latency={latency}ms error={short!r}")
        _schedule_log(
            type="failure",
            virtual_model="speechllm",
            model="speechllm",
            latency_ms=latency,
            error=short,
            error_details={"status_code": status_code} if status_code else None,
            mode="speech-to-text",
        )
        raise HTTPException(status_code=502, detail=f"Speech-to-text failed: {short}")
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

    latency = int((datetime.now(timezone.utc) - start).total_seconds() * 1000)
    _llm_log.info(f"SUCCESS tier=speechllm latency={latency}ms chars={len(text)}")
    _schedule_log(
        type="success",
        virtual_model="speechllm",
        model="speechllm",
        latency_ms=latency,
        error=f"SUCCESS transcription ({len(text)} chars)",
        mode="speech-to-text",
    )
    return {"text": text}

def _tier_configured(name: str) -> bool:
    return any(entry.get("model_name") == name for entry in get_current_config().get("model_list", []))


@speech_router.post("/agent/stt/refine")
async def refine_transcript(payload: dict = Body(...)):
    """Clean up a raw speech transcript using a fast text LLM.

    This is intentionally lightweight: it fixes punctuation/casing and obvious
    ASR glitches without changing meaning. The result is meant to be placed in
    the chat input for the user to review/send.
    """
    raw = (payload.get("text") or "").strip()
    if not raw:
        return {"text": ""}

    raw = raw[:MAX_REFINE_CHARS]

    # Prefer the small tier (fast). Fall back to summaryllm if small isn't configured.
    tier = "small" if _tier_configured("small") else ("summaryllm" if _tier_configured("summaryllm") else None)
    if tier is None:
        # No text LLM configured; return the raw transcript rather than failing the UX.
        return {"text": raw, "refined": False}

    start = datetime.now(timezone.utc)
    try:
        resp = await litellm_config.router.acompletion(
            model=tier,
            messages=[
                {
                    "role": "system",
                    "content": (
                        "You clean up speech-to-text transcripts. "
                        "Return ONLY the cleaned transcript text. "
                        "Fix punctuation, capitalization, spacing, and obvious transcription mistakes. "
                        "Do not answer the user, do not add explanations, do not add quotes, "
                        "and do not invent content that was not spoken."
                    ),
                },
                {"role": "user", "content": raw},
            ],
            temperature=0.1,
            max_tokens=800,
        )
        choice = resp.choices[0]
        cleaned = (getattr(choice.message, "content", None) or "").strip()
        if not cleaned:
            cleaned = raw
    except Exception as e:
        latency = int((datetime.now(timezone.utc) - start).total_seconds() * 1000)
        short = str(e).split("\n")[0][:200]
        _llm_log.error(f"FAILURE tier={tier} latency={latency}ms mode=speech-refine error={short!r}")
        _schedule_log(
            type="failure",
            virtual_model=tier,
            model=tier,
            latency_ms=latency,
            error=short,
            mode="speech-refine",
        )
        # Fall back to raw transcript so the user's speech isn't lost.
        return {"text": raw, "refined": False, "warning": short}

    latency = int((datetime.now(timezone.utc) - start).total_seconds() * 1000)
    _llm_log.info(f"SUCCESS tier={tier} latency={latency}ms mode=speech-refine chars={len(cleaned)}")
    _schedule_log(
        type="success",
        virtual_model=tier,
        model=tier,
        latency_ms=latency,
        error=f"SUCCESS speech refine ({len(cleaned)} chars)",
        mode="speech-refine",
    )
    return {"text": cleaned, "refined": True, "tier": tier}
