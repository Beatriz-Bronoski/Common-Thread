"""A fake Muse Spark that answers by the name of the JSON schema in the request, so one fake serves every stage:
live captions, finalize translation, fact extraction, report writing, verification."""
from __future__ import annotations

import json

import httpx

from tests.spark.fake_spark import FakeSpark


def _content(obj) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(obj, ensure_ascii=False)}, "finish_reason": "stop"}],
                                      "usage": {"prompt_tokens": 10, "completion_tokens": 5, "completion_tokens_details": {"reasoning_tokens": 1}}})


class ScriptedSpark:
    def __init__(self, *, extract=None, writer=None, verifier=None, caption=None, down=(), translations=None):
        self.extract, self.writer, self.verifier, self.caption = extract, writer, verifier, caption
        self.down = set(down)                          # schema names that answer 500
        self.calls: list[tuple[str, dict]] = []
        self._translations = translations or FakeSpark()

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self._handle)

    def names(self):
        return [n for n, _ in self.calls]

    def payloads(self, name):
        return [p for n, p in self.calls if n == name]

    def _handle(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        name = (body.get("response_format") or {}).get("json_schema", {}).get("name", "")
        user = json.loads(body["messages"][1]["content"])
        self.calls.append((name, user))
        if name in self.down:
            return httpx.Response(500, text="boom")
        if name == "live_caption":
            fn = self.caption or (lambda p: {"text": f"[{p['target']}] {p['text']}"})
            return _content(fn(user))
        if name == "meeting_translations":
            return self._translations._handle(request)
        if name == "meeting_facts":
            return _content(self.extract(user))
        if name == "report_sections":
            return _content(self.writer(user))
        if name == "report_verification":
            return _content(self.verifier(user) if self.verifier else {"issues": []})
        return httpx.Response(400, text=f"unknown schema {name!r}")
