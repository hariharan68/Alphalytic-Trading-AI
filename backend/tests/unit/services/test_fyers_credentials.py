"""Fyers credential-management + env_file tests (no DB, no network).

Covers the new credential layer: App ID/Secret validation + masking, the atomic
comment-preserving .env writer, and the credentials_status shape (secret never
returned).
"""
import pytest

from app.core import env_file
from app.services import fyers_auth_service as svc
from app.services.fyers_auth_service import FyersAuthError


# ── validation & masking ─────────────────────────────────────────
def test_validate_app_id_normalizes_and_accepts():
    assert svc.validate_app_id(" abcde123xy-100 ") == "ABCDE123XY-100"


@pytest.mark.parametrize("bad", ["", "NOHYPHEN", "abcde-1", "ABCDE123XY-", "ABCDE123XY-12345"])
def test_validate_app_id_rejects_bad(bad):
    with pytest.raises(FyersAuthError):
        svc.validate_app_id(bad)


def test_validate_secret_id_rules():
    assert svc.validate_secret_id("goodsecret") == "goodsecret"
    with pytest.raises(FyersAuthError):
        svc.validate_secret_id("x")           # too short
    with pytest.raises(FyersAuthError):
        svc.validate_secret_id("has#hash")    # illegal char


def test_mask_hides_middle():
    m = svc.mask("ABCDE123XY-100")
    assert m.startswith("ABCD") and m.endswith("00") and "123XY" not in m
    assert svc.mask("") is None


def test_credentials_status_never_returns_secret(monkeypatch):
    from app.core.config import settings
    monkeypatch.setattr(settings, "FYERS_APP_ID", "ABCDE123XY-100", raising=False)
    monkeypatch.setattr(settings, "FYERS_SECRET_ID", "supersecretvalue", raising=False)
    status = svc.credentials_status()
    assert status["configured"] is True
    assert "supersecretvalue" not in str(status)
    assert "secret" not in {k.lower() for k in status}  # no secret key at all


# ── env_file: atomic, comment/order/unrelated-key preserving ─────
def test_env_file_preserves_and_updates(tmp_path, monkeypatch):
    envp = tmp_path / ".env"
    envp.write_text(
        "# header comment\n"
        "APP_NAME=Strikfin\n"
        "\n"
        "# fyers\n"
        "FYERS_APP_ID=OLD-100\n"
        "DB_PASSWORD=keepme\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(env_file, "get_env_path", lambda: envp)

    env_file.set_env_values({"FYERS_APP_ID": "NEW-100", "FYERS_SECRET_ID": "s1"})
    env_file.remove_env_keys(["DB_PASSWORD"])
    text = envp.read_text(encoding="utf-8")

    lines = text.splitlines()
    assert "# header comment" in lines            # comment preserved
    assert "# fyers" in lines                      # section comment preserved
    assert "" in lines                             # blank line preserved
    assert "APP_NAME=Strikfin" in lines            # unrelated key preserved
    assert "FYERS_APP_ID=NEW-100" in lines         # updated in place
    assert any(l.startswith("FYERS_SECRET_ID=") for l in lines)  # appended
    assert all(not l.startswith("DB_PASSWORD") for l in lines)   # removed
    # in-place update keeps original position (before the appended new key)
    assert lines.index("FYERS_APP_ID=NEW-100") < lines.index("APP_NAME=Strikfin") + 5


def test_env_file_quotes_values_with_spaces_or_hash(tmp_path, monkeypatch):
    envp = tmp_path / ".env"
    envp.write_text("", encoding="utf-8")
    monkeypatch.setattr(env_file, "get_env_path", lambda: envp)
    env_file.set_env_values({"K1": "a b", "K2": "no#hash", "K3": "plain"})
    text = envp.read_text(encoding="utf-8")
    assert 'K1="a b"' in text
    assert 'K2="no#hash"' in text
    assert "K3=plain" in text  # simple value unquoted
