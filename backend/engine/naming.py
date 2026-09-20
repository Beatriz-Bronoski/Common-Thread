"""Who someone is and what language they speak, from what they say.

The design lets people introduce themselves out loud ("Hi, I'm Lily") and appear as a named bubble.
Transcripts carry no names and no language, so both come from the text:
  * names: an introduction phrase followed by a capitalized word (English, Spanish, Portuguese, French, German, Italian)
  * language: langdetect on the text, only when it is confident, with the introduction phrase itself as a strong hint
"""
from __future__ import annotations

import re

_NAME = r"([A-ZÀ-ÖØ-Þ][A-Za-zÀ-ÖØ-öø-ÿ'’\-]{1,24})"
_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("en", re.compile(r"\b(?i:i'?m|i am|my name is|this is|it'?s)\s+" + _NAME)),
    ("es", re.compile(r"\b(?i:soy|me llamo|mi nombre es)\s+" + _NAME)),
    ("pt", re.compile(r"\b(?i:eu sou|sou|me chamo|meu nome é)\s+(?:(?i:a|o)\s+)?" + _NAME)),
    ("fr", re.compile(r"\b(?i:je suis|je m'appelle|je m’appelle|moi c'est)\s+" + _NAME)),
    ("de", re.compile(r"\b(?i:ich bin|ich heiße|mein name ist)\s+" + _NAME)),
    ("it", re.compile(r"\b(?i:sono|mi chiamo)\s+" + _NAME)),
]
# Capitalized words that follow "I'm" without being names
_NOT_NAMES = {"Sorry", "Fine", "Good", "Great", "Here", "Ready", "Back", "Not", "Just", "Still", "Also", "Happy", "Glad", "Sure",
              "Okay", "OK", "Tired", "Late", "Going", "Trying", "Working", "Thinking", "Thanks", "Really", "Very", "So", "Yes", "No",
              "Bien", "Aquí", "Listo", "Tarde", "Não", "Aqui", "Pronto", "Bom", "Bem", "Gut", "Hier", "Bereit", "Ici", "Prêt", "Qui", "Pronto"}


def intro(text: str) -> tuple[str, str] | None:
    """-> (name, language hint) if the text introduces the speaker."""
    for lang, pat in _PATTERNS:
        for m in pat.finditer(text):
            name = m.group(1).strip("'’-")
            if name and name not in _NOT_NAMES:
                return name, lang
    return None


def intro_name(text: str) -> str | None:
    hit = intro(text)
    return hit[0] if hit else None


def detect_language(text: str, allowed: set[str], fallback: str) -> str:
    """The language of a piece of speech. Trusts an introduction phrase, then langdetect when it is sure."""
    hit = intro(text)
    if hit and hit[1] in allowed and hit[1] != "en":                 # "soy"/"sono"/... are unambiguous; English "it's" is not
        return hit[1]
    if len(text.split()) < 3:
        return hit[1] if hit and hit[1] in allowed else fallback
    try:
        from langdetect import DetectorFactory, detect_langs
        DetectorFactory.seed = 0
        best = detect_langs(text)[0]
    except Exception:
        return fallback
    code = best.lang.split("-")[0]
    return code if best.prob >= 0.8 and code in allowed else fallback


def same_person(email: str, name: str) -> bool:
    """A weak, safe hint that an email belongs to a name ("emily.r@x.com" and "Emily")."""
    local = re.split(r"[._\-+]", email.split("@")[0].lower())[0]
    n = name.strip().lower()
    return bool(n) and len(n) >= 3 and (local.startswith(n) or n.startswith(local) and len(local) >= 3)
