"""A stand-in for POST https://api.meta.ai/v1/chat/completions, for tests only.
It behaves like a translator that follows the request shape we send; knobs let a test make it misbehave."""
from __future__ import annotations

import json

import httpx


class FakeSpark:
    def __init__(self, *, drop_first_time=(), mutate=None, fenced=False, flags_for=None,
                 statuses=(), reject_response_format=False, empty_length_first=False):
        self.requests: list[dict] = []
        self.drop_first_time, self.mutate, self.fenced = set(drop_first_time), mutate, fenced
        self.flags_for, self.statuses = flags_for or {}, list(statuses)
        self.reject_response_format, self.empty_length_first = reject_response_format, empty_length_first
        self.status_log: list[int] = []
        self._dropped: set[str] = set()

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self._handle)

    def _handle(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.requests.append(body)
        if self.statuses:
            code = self.statuses.pop(0)
            self.status_log.append(code)
            return httpx.Response(code, headers={"retry-after": "0"}, text=f"status {code}")
        rf = (body.get("response_format") or {}).get("type")
        if self.reject_response_format and rf == "json_schema":
            self.status_log.append(400)
            return httpx.Response(400, text='{"error":"response_format json_schema is not supported"}')
        if self.empty_length_first and len(self.requests) == 1:
            return httpx.Response(200, json={"choices": [{"message": {"content": None}, "finish_reason": "length"}],
                                             "usage": {}})
        user = json.loads(body["messages"][1]["content"])
        items = []
        for u in user["translate"]:
            for t in user["targets"]:
                if u["language"] == t:
                    continue
                if u["utterance_id"] in self.drop_first_time and u["utterance_id"] not in self._dropped:
                    self._dropped.add(u["utterance_id"])
                    continue
                text = f"[{t}] {u['text']}"
                if self.mutate:
                    text = self.mutate(u["utterance_id"], text)
                items.append({"utterance_id": u["utterance_id"], "target_language": t, "text": text,
                              "flags": self.flags_for.get(u["utterance_id"], [])})
        content = json.dumps({"translations": items}, ensure_ascii=False)
        if self.fenced:
            content = "Here you go:\n```json\n" + content + "\n```"
        return httpx.Response(200, json={
            "choices": [{"message": {"content": content}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 100, "completion_tokens": 50, "completion_tokens_details": {"reasoning_tokens": 10}}})


def utts(n: int, lang: str = "en", start: int = 1):
    return [{"utterance_id": f"utt_{i:03d}", "speaker_name": "Yash", "original_language": lang,
             "text": f"Line number {i} about the dashboard.", "start_seconds": float(i * 5), "end_seconds": float(i * 5 + 4)}
            for i in range(start, start + n)]
