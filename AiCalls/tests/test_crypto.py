"""AES-256-GCM helpers shared with the Node backend."""

import base64

import pytest

from lib import crypto

PREFIX = "enc:v1:"


@pytest.fixture(autouse=True)
def _reset_key(monkeypatch):
    """Use a deterministic test key and clear the lazily-derived cache."""
    monkeypatch.setenv("ENCRYPTION_KEY", "test-encryption-key")
    crypto._KEY_CACHE = None
    yield
    crypto._KEY_CACHE = None


def test_encrypt_empty_string_returns_empty():
    assert crypto.encrypt("") == ""


def test_round_trip_preserves_unicode():
    plain = "sk-live-🔐-hello-world"
    encrypted = crypto.encrypt(plain)

    assert encrypted.startswith(PREFIX)
    assert encrypted != plain
    assert crypto.decrypt(encrypted) == plain


def test_encrypt_is_idempotent_for_already_encrypted_values():
    encrypted = crypto.encrypt("secret")
    assert crypto.encrypt(encrypted) == encrypted


def test_encryption_uses_a_fresh_iv_each_time():
    first = crypto.encrypt("same-secret")
    second = crypto.encrypt("same-secret")

    assert first != second
    assert crypto.decrypt(first) == crypto.decrypt(second) == "same-secret"


@pytest.mark.parametrize("value", [None, "", "plaintext", "enc:v2:bad", "enc:v1:bad"])
def test_decrypt_rejects_empty_and_non_encrypted_values(value):
    assert crypto.decrypt(value) is None


def test_decrypt_rejects_tampered_ciphertext():
    encrypted = crypto.encrypt("top-secret")
    iv_b64, tag_b64, ct_b64 = encrypted[len(PREFIX):].split(":")

    tampered_ct = bytearray(base64.b64decode(ct_b64))
    tampered_ct[0] ^= 0x01
    tampered = (
        f"{PREFIX}{iv_b64}:{tag_b64}:"
        f"{base64.b64encode(bytes(tampered_ct)).decode()}"
    )

    assert crypto.decrypt(tampered) is None
