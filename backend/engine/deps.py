from __future__ import annotations

from dataclasses import dataclass
from typing import Awaitable, Callable

from ctplatform.mailer import MailConfig, ResendMailer
from ctplatform.store import StoreError, SupabaseStore
from spark.client import SparkClient

from .settings import Settings


@dataclass
class Deps:
    settings: Settings
    authenticate: Callable[[str], Awaitable[dict | None]]
    store: SupabaseStore | None = None
    mailer: ResendMailer | None = None
    spark_main: SparkClient | None = None       # finalize translation, fact extraction, reports
    spark_fast: SparkClient | None = None       # live captions (minimal reasoning)
    openai_connect: Callable | None = None       # test hook


def build_deps(s: Settings) -> Deps:
    store = SupabaseStore(s.supabase_url, s.supabase_secret) if s.supabase_url and s.supabase_secret else None

    async def authenticate(token: str) -> dict | None:
        if s.dev_auth and token.startswith("dev:"):
            email = token[4:].strip().lower()
            return {"id": f"dev_{email}", "email": email, "name": email.split("@")[0].title()} if "@" in email else None
        if not store:
            return None
        try:
            user = await store.verify_user(token)
        except StoreError:                       # Supabase is down or misconfigured: fail closed
            return None
        if not user:
            return None
        meta = user.get("user_metadata") or {}
        email = (user.get("email") or "").lower()
        return {"id": user["id"], "email": email, "name": meta.get("full_name") or meta.get("name") or email.split("@")[0].title()}

    mailer = ResendMailer(MailConfig(api_key=s.resend_key, from_address=s.email_from, sandbox_recipients=s.sandbox_recipients)) if s.resend_key else None
    main = SparkClient(s.asr_key, model=s.spark_model, base_url=s.spark_url, reasoning_effort="low") if s.asr_key else None
    fast = SparkClient(s.asr_key, model=s.spark_model, base_url=s.spark_url, reasoning_effort="minimal", max_completion_tokens=2000) if s.asr_key else None
    return Deps(settings=s, authenticate=authenticate, store=store, mailer=mailer, spark_main=main, spark_fast=fast)
