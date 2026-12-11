"""Pure helpers in the hardened Python sandbox (no Docker required)."""

import pytest

from services import python_sandbox as sandbox


def test_clip_leaves_short_text_untouched():
    assert sandbox._clip("hello", 10) == "hello"


def test_clip_adds_truncation_marker():
    clipped = sandbox._clip("abcdefghij" * 10, 40)
    assert len(clipped) <= 40
    assert clipped.endswith(sandbox._TRUNCATION_MARKER)


def test_truncate_passes_through_when_under_limit(monkeypatch):
    monkeypatch.setattr(sandbox, "MAX_OUTPUT_CHARS", 100)
    assert sandbox._truncate("out", "err") == ("out", "err")


def test_truncate_caps_combined_output(monkeypatch):
    monkeypatch.setattr(sandbox, "MAX_OUTPUT_CHARS", 20)

    stdout, stderr = sandbox._truncate("a" * 50, "b" * 50)

    assert len(stdout) + len(stderr) <= 20
    assert stdout.startswith("a")
    assert stderr.startswith("b") or stderr == ""


@pytest.mark.parametrize("env", ["APP_ENV", "ENV"])
def test_is_production_recognizes_production(monkeypatch, env):
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.delenv("ENV", raising=False)
    monkeypatch.setenv(env, "PRODUCTION")

    assert sandbox._is_production() is True


def test_is_production_defaults_to_false(monkeypatch):
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.delenv("ENV", raising=False)

    assert sandbox._is_production() is False


def test_gvisor_wins_even_when_dev_fallback_is_enabled(monkeypatch):
    monkeypatch.setenv("SANDBOX_DEV_ALLOW_RUNC", "1")
    assert sandbox._resolve_runtime(True) == ("runsc", None)


def test_missing_gvisor_refuses_to_run(monkeypatch):
    monkeypatch.delenv("SANDBOX_DEV_ALLOW_RUNC", raising=False)

    runtime, message = sandbox._resolve_runtime(False)

    assert runtime is None
    assert "Refusing to fall back to runc" in message


def test_dev_fallback_allows_runc_outside_production(monkeypatch):
    monkeypatch.setenv("SANDBOX_DEV_ALLOW_RUNC", "1")
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.delenv("ENV", raising=False)

    assert sandbox._resolve_runtime(False) == ("runc", None)


def test_dev_fallback_is_blocked_in_production(monkeypatch):
    monkeypatch.setenv("SANDBOX_DEV_ALLOW_RUNC", "1")
    monkeypatch.setenv("APP_ENV", "production")

    runtime, message = sandbox._resolve_runtime(False)

    assert runtime is None
    assert "production" in message


def test_command_includes_hardening_flags_and_runtime():
    runsc_cmd = sandbox._command("sandbox-test", "runsc")
    runc_cmd = sandbox._command("sandbox-test", "runc")

    for cmd in (runsc_cmd, runc_cmd):
        assert "--network=none" in cmd
        assert "--read-only" in cmd
        assert "--name" in cmd
        assert "sandbox-test" in cmd

    assert "--runtime=runsc" in runsc_cmd
    assert "--runtime=runsc" not in runc_cmd
