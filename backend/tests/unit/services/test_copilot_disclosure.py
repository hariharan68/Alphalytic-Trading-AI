"""
The mandatory SEBI/AI disclosure must be present on EVERY copilot answer,
enforced server-side (never left to the LLM to include).
"""
from app.api.v1.routers.copilot import _DISCLOSURE, _ensure_disclosure


def test_appends_when_missing():
    out = _ensure_disclosure("NIFTY looks bullish at 24,300.")
    assert out.endswith(_DISCLOSURE)
    assert "not investment advice" in out.lower()


def test_does_not_duplicate_when_present():
    text = "Some analysis. This is AI-generated market intelligence, not investment advice."
    assert _ensure_disclosure(text) == text
    assert out_count(text) == 1


def test_empty_answer_still_gets_disclosure():
    assert _ensure_disclosure("") == _DISCLOSURE
    assert _ensure_disclosure("   ") == _DISCLOSURE


def out_count(text: str) -> int:
    return _ensure_disclosure(text).lower().count("not investment advice")
