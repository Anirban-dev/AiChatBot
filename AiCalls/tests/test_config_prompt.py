"""System-prompt assembly keeps the current date fresh per request."""

from config import CURRENT_DATE_TOKEN, build_system_prompt


def test_build_system_prompt_replaces_the_date_token():
    prompt = build_system_prompt()

    assert CURRENT_DATE_TOKEN not in prompt
    assert "Today's date:" in prompt


def test_build_system_prompt_keeps_the_identity_rules():
    prompt = build_system_prompt()

    assert "ChatAI" in prompt
    assert "AP Corporation" in prompt
