from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from record.mvt import ASR_URL
from spark.client import BASE_URL as SPARK_URL, DEFAULT_MODEL

from .translation import OPENAI_TRANSLATE_URL

# The 13 languages the live translation model can speak, with the English names Muse Voice Transcribe expects for language bias.
LANG_NAMES = {"en": "English", "es": "Spanish", "pt": "Portuguese", "fr": "French", "de": "German", "it": "Italian", "ru": "Russian",
              "zh": "Mandarin Chinese", "ja": "Japanese", "ko": "Korean", "hi": "Hindi", "id": "Indonesian", "vi": "Vietnamese"}
SUPPORTED = set(LANG_NAMES)


def _load_dotenv() -> None:
    env = Path(".env")
    if env.exists():
        for line in env.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip("'\""))


@dataclass
class Settings:
    app_url: str = "http://localhost:5173"
    allowed_origins: list[str] = field(default_factory=lambda: ["http://localhost:5173"])
    data_dir: Path = Path("data")
    limit_ms: int = 30 * 60 * 1000
    retain_days: int = 30
    first_speaker_is_host: bool = True
    max_listeners: int = 25
    max_active_per_owner: int = 6
    primary_language: str = "en"

    asr_url: str = ASR_URL
    asr_key: str = ""                     # Meta Model API key (MODEL_API_KEY): transcription and Muse Spark
    spark_url: str = SPARK_URL
    spark_model: str = DEFAULT_MODEL
    translation_backend: str = "a2"
    openai_key: str = ""
    openai_url: str = OPENAI_TRANSLATE_URL
    supabase_url: str = ""
    supabase_secret: str = ""
    resend_key: str = ""
    email_from: str = "CommonThread <onboarding@resend.dev>"
    sandbox_recipients: set[str] = field(default_factory=set)
    dev_auth: bool = False                # accept "Bearer dev:<email>" instead of a Supabase token (local development only)

    @classmethod
    def from_env(cls) -> "Settings":
        _load_dotenv()
        e = os.environ.get
        app = e("APP_URL") or e("RENDER_EXTERNAL_URL") or "http://localhost:5173"
        return cls(
            app_url=app, allowed_origins=[o.strip() for o in e("ALLOWED_ORIGINS", app).split(",") if o.strip()],
            data_dir=Path(e("DATA_DIR", "data")), limit_ms=int(e("LIMIT_MINUTES", "30")) * 60_000,
            retain_days=int(e("RETAIN_DAYS", "30")),
            max_active_per_owner=max(1, int(e("MAX_ACTIVE_PER_OWNER", "6"))),
            asr_key=e("MODEL_API_KEY") or e("META_API_KEY", ""), openai_key=e("OPENAI_API_KEY", ""),
            translation_backend=e("TRANSLATION_BACKEND", "a2"),
            supabase_url=e("SUPABASE_URL", ""), supabase_secret=e("SUPABASE_SECRET_KEY", ""),
            resend_key=e("RESEND_API_KEY", ""), email_from=e("EMAIL_FROM", cls.email_from),
            sandbox_recipients={x.strip().lower() for x in e("RESEND_SANDBOX_TO", "").split(",") if x.strip()},
            dev_auth=e("DEV_AUTH", "") == "1",
        )
