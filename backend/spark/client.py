"""Minimal client for Meta Model API chat completions (OpenAI-compatible) running Muse Spark.

What is documented (blog + provider docs): base URL https://api.meta.ai/v1, Bearer MODEL_API_KEY,
/chat/completions, structured output via response_format, reasoning_effort minimal..xhigh (no "none"),
reasoning tokens are billed as output AND count toward the output cap, a developer message is
preferred over a system message.

What we could not read first-hand: Meta's own parameter reference. So every optional parameter is
allowed to be rejected: on a 400 the client drops exactly the parameter the error names (or, as a last
resort, all optional ones), remembers that, and records it in `notes` so you can see what Meta refused.
"""
from __future__ import annotations

import asyncio
import json
import re
from dataclasses import dataclass
from typing import Any

import httpx

BASE_URL = "https://api.meta.ai/v1"
DEFAULT_MODEL = "muse-spark-1.3"          # standard tier. NOT the -contributor tier (see below)


class SparkError(RuntimeError):
    pass


class SparkAuthError(SparkError):
    """Bad key, no access, or region not allowed (the API is a US-only public preview)."""


class SparkBadOutput(SparkError):
    """The model answered, but not with parseable JSON."""


@dataclass
class Profile:
    role: str = "developer"
    response_format: str | None = "json_schema"      # json_schema | json_object | None
    reasoning_effort: str | None = "low"
    temperature: float | None = 0.0
    token_param: str = "max_completion_tokens"


def parse_json_object(text: str) -> dict:
    t = (text or "").strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t, flags=re.I)
    for candidate in (t, t[t.find("{"): t.rfind("}") + 1] if "{" in t else ""):
        try:
            obj = json.loads(candidate)
            if isinstance(obj, dict):
                return obj
        except ValueError:
            pass
    raise SparkBadOutput(f"model did not return a JSON object: {t[:200]!r}")


class SparkClient:
    def __init__(self, api_key: str, *, model: str = DEFAULT_MODEL, base_url: str = BASE_URL,
                 reasoning_effort: str | None = "low", temperature: float | None = 0.0,
                 max_completion_tokens: int = 8000, timeout: float = 120.0, max_retries: int = 3,
                 backoff_base: float = 1.0, transport: httpx.AsyncBaseTransport | None = None,
                 allow_training_on_data: bool = False) -> None:
        if not api_key:
            raise SparkAuthError("No API key. Set MODEL_API_KEY (or META_API_KEY).")
        if "contributor" in model and not allow_training_on_data:
            raise SparkError(
                f"'{model}' is the discounted tier that permits Meta to use your prompts and completions to "
                "train future models. Meeting transcripts are private, so this is refused by default. "
                "Use 'muse-spark-1.3', or pass allow_training_on_data=True if everyone agreed.")
        self.model, self.max_retries, self.backoff_base = model, max_retries, backoff_base
        self.max_completion_tokens = max_completion_tokens
        self.profile = Profile(reasoning_effort=reasoning_effort, temperature=temperature)
        self.notes: list[str] = []
        self.usage = {"calls": 0, "prompt_tokens": 0, "completion_tokens": 0, "reasoning_tokens": 0}
        self._http = httpx.AsyncClient(base_url=base_url.rstrip("/"), timeout=timeout, transport=transport,
                                       headers={"Authorization": f"Bearer {api_key}",
                                                "Content-Type": "application/json"})

    async def aclose(self) -> None:
        await self._http.aclose()

    # ------------------------------------------------------------------ public
    async def chat_json(self, developer: str, user: dict, schema: dict, name: str) -> dict:
        tokens = self.max_completion_tokens
        for _ in range(8):
            body = self._body(developer, user, schema, name, tokens)
            resp = await self._post(body)
            if resp.status_code == 400:
                if self._degrade(resp.text):
                    continue
                raise SparkError(f"Meta rejected the request (400): {resp.text[:300]}")
            if resp.status_code in (401, 403):
                raise SparkAuthError(f"{resp.status_code}: check the key, and that your region has access "
                                     f"(public preview): {resp.text[:200]}")
            if resp.status_code >= 400:
                raise SparkError(f"Meta API error {resp.status_code}: {resp.text[:300]}")
            data = resp.json()
            choice = (data.get("choices") or [{}])[0]
            self._count(data.get("usage") or {})
            content = (choice.get("message") or {}).get("content")
            if not content and choice.get("finish_reason") == "length" and tokens < 32000:
                tokens *= 2                      # reasoning ate the whole budget: retry with more room
                self.notes.append(f"raised max_completion_tokens to {tokens} (reasoning used the budget)")
                continue
            return parse_json_object(content or "")
        raise SparkError("could not get a usable response after adjusting parameters")

    # ------------------------------------------------------------------ internals
    def _body(self, developer: str, user: dict, schema: dict, name: str, tokens: int) -> dict[str, Any]:
        p = self.profile
        body: dict[str, Any] = {
            "model": self.model,
            "messages": [{"role": p.role, "content": developer},
                         {"role": "user", "content": json.dumps(user, ensure_ascii=False)}],
            p.token_param: tokens,
        }
        if p.temperature is not None:
            body["temperature"] = p.temperature
        if p.reasoning_effort:
            body["reasoning_effort"] = p.reasoning_effort
        if p.response_format == "json_schema":
            body["response_format"] = {"type": "json_schema",
                                       "json_schema": {"name": name, "strict": True, "schema": schema}}
        elif p.response_format == "json_object":
            body["response_format"] = {"type": "json_object"}
        return body

    def _degrade(self, err: str) -> bool:
        e, p, changed = err.lower(), self.profile, []
        if any(k in e for k in ("response_format", "json_schema", "schema")):
            if p.response_format == "json_schema":
                p.response_format = "json_object"; changed.append("response_format json_schema -> json_object")
            elif p.response_format == "json_object":
                p.response_format = None; changed.append("response_format dropped")
        if "developer" in e and p.role == "developer":
            p.role = "system"; changed.append("developer role -> system role")
        if "reasoning" in e and p.reasoning_effort:
            p.reasoning_effort = None; changed.append("reasoning_effort dropped")
        if "temperature" in e and p.temperature is not None:
            p.temperature = None; changed.append("temperature dropped")
        if "max_completion_tokens" in e and p.token_param == "max_completion_tokens":
            p.token_param = "max_tokens"; changed.append("max_completion_tokens -> max_tokens")
        if not changed and (p.response_format or p.reasoning_effort or p.temperature is not None or p.role != "system"):
            p.response_format, p.reasoning_effort, p.temperature, p.role = None, None, None, "system"
            changed.append("all optional parameters dropped (last resort)")
        self.notes.extend(f"Meta rejected a parameter: {c}. Detail: {err[:160]}" for c in changed)
        return bool(changed)

    async def _post(self, body: dict) -> httpx.Response:
        last: Exception | str = ""
        for attempt in range(self.max_retries + 1):
            try:
                r = await self._http.post("/chat/completions", json=body)
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                last = exc
                await asyncio.sleep(self.backoff_base * 2 ** attempt)
                continue
            if r.status_code in (429, 500, 502, 503, 504):
                last = f"{r.status_code} {r.text[:120]}"
                try:
                    wait = min(float(r.headers.get("retry-after", "")), 60.0)
                except ValueError:
                    wait = self.backoff_base * 2 ** attempt
                await asyncio.sleep(wait)
                continue
            return r
        raise SparkError(f"Meta API unavailable after {self.max_retries + 1} attempts: {last}")

    def _count(self, usage: dict) -> None:
        self.usage["calls"] += 1
        self.usage["prompt_tokens"] += usage.get("prompt_tokens", 0) or 0
        self.usage["completion_tokens"] += usage.get("completion_tokens", 0) or 0
        self.usage["reasoning_tokens"] += ((usage.get("completion_tokens_details") or {}).get("reasoning_tokens", 0)) or 0
