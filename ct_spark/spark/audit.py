"""Deterministic checks that do not trust the model, plus live-caption alignment.

These catch the errors that matter most in a project meeting (a changed number, a dropped name)
even when the model reports no concerns. Known limits: spelled-out numbers ("three") are not compared.
"""
from __future__ import annotations

import re
from collections import Counter

_NUM = re.compile(r"\d[\d.,]*\d|\d")


def numbers(text: str) -> Counter:
    """Digits only, separators removed, so 1,000 / 1.000 / 1000 compare equal (and 3.5 == 3,5)."""
    return Counter(re.sub(r"[.,]", "", m) for m in _NUM.findall(text))


def deterministic_flags(source: str, translation: str, glossary: list[str], source_lang: str, target_lang: str) -> list[dict]:
    flags: list[dict] = []
    src_n, tgt_n = numbers(source), numbers(translation)
    if src_n != tgt_n:
        missing, extra = sorted((src_n - tgt_n).elements()), sorted((tgt_n - src_n).elements())
        flags.append({"type": "number", "note": f"Numbers differ from the source (missing {missing or 'none'}, added {extra or 'none'})."})
    low_t = translation.lower()
    for term in glossary:
        if term and term.lower() in source.lower() and term.lower() not in low_t:
            flags.append({"type": "name_or_term", "note": f"'{term}' appears in the source but not verbatim in the translation."})
    words = len(source.split())
    if source_lang != target_lang and words >= 4 and translation.strip().lower() == source.strip().lower():
        flags.append({"type": "other", "note": "Translation is identical to the source; it may be untranslated."})
    if len(source) >= 25 and not (0.3 <= len(translation) / max(len(source), 1) <= 3.0):
        flags.append({"type": "meaning_drift", "note": "Translation length is very different from the source; check for an omission or addition."})
    return flags


def merge_flags(*groups: list[dict]) -> list[dict]:
    seen, out = set(), []
    for g in groups:
        for f in g:
            key = (f["type"], f["note"].strip().lower())
            if key not in seen:
                seen.add(key)
                out.append({"type": f["type"], "note": f["note"].strip()[:240]})
    return out


DEFAULT_CAPTION_LAG_S = 2.0     # captions arrive roughly this long after the words were spoken


def align_live_captions(utterances: list[dict], captions: list[dict], window_s: float = 10.0,
                        lag_s: float = DEFAULT_CAPTION_LAG_S) -> dict[str, dict[str, str]]:
    """Attach each live caption line to the utterance that was being spoken lag_s seconds BEFORE the
    caption arrived (captions trail speech and carry no utterance id). Person 1B measures the real lag
    (`measured_lag_ms`); pass it as caption_lag_seconds. Still approximate: a short utterance can slip
    to its neighbour, which is why the prompt tells the model to ignore a clear mismatch.
    Returns {utterance_id: {target_language: text}}."""
    timed = [u for u in utterances if "start_seconds" in u and "end_seconds" in u]
    timed.sort(key=lambda u: u["start_seconds"])
    out: dict[str, dict[str, str]] = {}
    for c in sorted(captions, key=lambda c: c.get("received_seconds", 0)):
        r = c.get("received_seconds")
        if r is None:
            continue
        spoken_at = r - lag_s
        owner = None
        for u in timed:
            if u["start_seconds"] <= spoken_at:
                owner = u
            else:
                break
        if owner and spoken_at <= owner["end_seconds"] + window_s:
            per = out.setdefault(owner["utterance_id"], {})
            tl = c["target_language"]
            per[tl] = f"{per[tl]} {c['text']}".strip() if tl in per else c["text"]
    return out
