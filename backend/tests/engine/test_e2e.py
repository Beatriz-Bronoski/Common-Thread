import asyncio
import base64
import json

import pytest
from websockets.exceptions import ConnectionClosed

from tests.engine.harness import HOST, MEETING, Collector, Stack, open_ws, until

FRAME = b"\x10\x00" * 1920          # 80 ms of (very quiet) audio


async def stream(audio_ws, seconds: float):
    for i in range(int(seconds * 1000 / 80)):
        await audio_ws.send(FRAME)
        if i % 40 == 0:
            await asyncio.sleep(0.01)


def test_a_whole_meeting_from_the_hosts_first_click_to_emailed_reports(tmp_path):
    async def go():
        st = await Stack().start(tmp_path)
        try:
            created = (await st.http.post("/api/sessions", headers=HOST)).json()
            mid, code = created["meetingId"], created["code"]
            assert created["joinUrl"] == f"http://app.test/?join={code}" and created["limitMs"] == 30 * 60 * 1000

            # attendees join in the lobby: Carlos listens in Spanish, Lily in English
            carlos = (await st.http.post("/api/join", json={"code": code.lower(), "email": "Carlos@Example.com", "language": "es"})).json()
            lily = (await st.http.post("/api/join", json={"code": code, "email": "lily@example.com", "language": "en"})).json()
            assert carlos["meetingId"] == mid and carlos["phase"] == "lobby"

            host_ev = Collector(await open_ws(st, f"/api/sessions/{mid}/events", {"token": "dev:yash@example.com"}))
            carlos_ev = Collector(await open_ws(st, f"/api/sessions/{mid}/events", {"joinToken": carlos["joinToken"]}))
            carlos_audio = Collector(await open_ws(st, f"/api/sessions/{mid}/listen", {"joinToken": carlos["joinToken"]}))
            host_audio = await open_ws(st, f"/api/sessions/{mid}/audio", {"token": "dev:yash@example.com"})

            await until(lambda: host_ev.of("snapshot") and carlos_ev.of("snapshot"), what="snapshots")
            snap = host_ev.of("snapshot")[0]["state"]
            assert snap["phase"] == "lobby" and snap["code"] == code and [p["name"] for p in snap["participants"]] == ["Yash"]
            assert snap["participants"][0]["isHost"] is True

            # recording needs consent
            host_ev.ws_send = host_ev.ws.send
            await host_ev.ws.send(json.dumps({"cmd": "start", "consent": False}))
            await until(lambda: host_ev.of("error"), what="consent error")
            assert "agrees" in host_ev.of("error")[0]["message"]
            await host_ev.ws.send(json.dumps({"cmd": "start", "consent": True}))
            await until(lambda: any(e["phase"] == "live" for e in host_ev.of("meeting.phase")), what="live")

            await stream(host_audio, 22)
            await until(lambda: len(host_ev.of("transcript.final")) >= 5, what="five finished lines")
            await until(lambda: any(t["language"] == "en" and t["lineId"] for t in host_ev.of("transcript.translation")), what="a caption for the host")
            await asyncio.sleep(0.5)

            # ---- who is in the room, reconstructed from the events the UI would receive
            people = {p["id"]: p for p in snap["participants"]}
            for e in host_ev.items:
                if isinstance(e, dict) and e["type"] == "participant.upsert":
                    people[e["participant"]["id"]] = e["participant"]
                elif isinstance(e, dict) and e["type"] == "participant.remove":
                    people.pop(e["id"], None)
            names = {p["name"] or p["label"]: p for p in people.values()}
            assert set(names) == {"Yash", "Lily", "Carlos"}, names                        # the host's own voice did not become a bubble
            assert names["Carlos"]["language"] == "es" and names["Carlos"]["listening"] and not names["Carlos"]["needsSignIn"]   # linked to the attendee who joined
            assert names["Lily"]["listening"] and names["Yash"]["isHost"]
            assert any(e["type"] == "participant.remove" for e in host_ev.items if isinstance(e, dict))   # the temporary bubble for the host's voice

            lines = {l["line"]["text"]: l["line"] for l in host_ev.of("transcript.final")}
            carlos_line = lines["Hola, soy Carlos. Puedo probar la traducción."]
            assert carlos_line["language"] == "es" and carlos_line["participantId"] == names["Carlos"]["id"]
            captions = {(t["lineId"], t["language"]): t["text"] for t in host_ev.of("transcript.translation")}
            assert captions[(carlos_line["id"], "en")].startswith("[en] Hola")              # host reads Spanish in English
            lily_line = lines["Hey, I'm Lily. I can take the captions UI."]
            assert captions[(lily_line["id"], "es")].startswith("[es] Hey")                 # Carlos reads English in Spanish
            assert host_ev.of("audio.level")

            # ---- spoken translation reached Carlos, and only Spanish was translated
            assert any(isinstance(i, bytes) for i in carlos_audio.items)
            assert [s["language"] for s in st.openai.sessions if s["language"]] == ["es"]
            assert st.openai.sessions[0]["headers"]["authorization"] == "Bearer sk-test"
            hs = st.mvt.handshakes[0]
            assert hs["keywords"] == ["Yash"] and "languageBias" not in hs and hs["mode"] == "DIARIZATION"

            # ---- end: everyone lands on the same summary
            await host_ev.ws.send(json.dumps({"cmd": "end"}))
            await until(lambda: host_ev.of("summary.ready") and carlos_ev.of("summary.ready"), timeout=30, what="summary")
            summary = host_ev.of("summary.ready")[0]["summary"]
            assert carlos_ev.of("summary.ready")[0]["summary"] == summary
            assert [d["text"] for d in summary["decisions"]] == ["Ship the dashboard first."]
            line_ids = {l["line"]["id"] for l in host_ev.of("transcript.final")}                       # evidence points only at lines that exist
            assert summary["decisions"][0]["evidence"] and set(summary["decisions"][0]["evidence"]) <= line_ids
            assert all(set(a["evidence"]) <= line_ids and a["evidence"] for a in summary["actions"])
            assert [q["text"] for q in summary["openQuestions"]] == ["The deadline has not been decided."]
            assert {a["owner"]: a["text"] for a in summary["actions"]} == {"Lily": "Build the captions UI", "Carlos": "Test the translation"}
            assert all(a["deadline"] is None for a in summary["actions"])
            assert summary["flagged"][0]["text"].startswith("Translation delay")
            assert {p["name"] for p in summary["participants"]} == {"Yash", "Lily", "Carlos"} and all(p["talkMs"] > 0 for p in summary["participants"])
            assert (tmp_path / mid / "recording.wav").stat().st_size > 900_000

            # ---- saved to the account, with per-person reports kept out of the shared blob
            (sid, sess), = st.supa.sessions.items()
            assert sess["owner_id"] == "dev_yash@example.com" and sess["status"] == "ready" and sess["consent_recorded_at"]
            assert "reports" not in sess["intelligence"] and "facts" in sess["intelligence"]
            assert len(st.supa.members) == 3 and len(st.supa.reports) == 3
            assert {m["email"] for m in st.supa.members.values()} == {"yash@example.com", "lily@example.com", "carlos@example.com"}
            assert st.supa.uploads == [f"dev_yash@example.com/{sid}/recording.wav"]
            es_report = next(r for r in st.supa.reports.values() if r["output_language"] == "es")
            assert [s["title"] for s in es_report["content"]["sections"]][:2] == ["Decisiones", "Tareas"]

            # ---- email: an attendee sends only their own report; the host sends the rest, and nobody gets two
            r = await st.http.post(f"/api/sessions/{mid}/email", headers={"x-join-token": carlos["joinToken"]})
            assert r.status_code == 200 and [x["status"] for x in r.json()["sent"]] == ["sent"]
            assert len(st.resend.requests) == 1
            body = json.loads(st.resend.requests[0].content)
            assert body["to"] == ["carlos@example.com"] and body["subject"].startswith("Tu informe")
            r = await st.http.post(f"/api/sessions/{mid}/email", headers=HOST)
            assert sorted(x["status"] for x in r.json()["sent"]) == ["duplicate", "sent", "sent"]
            assert sorted(json.loads(q.content)["to"][0] for q in st.resend.requests) == ["carlos@example.com", "lily@example.com", "yash@example.com"]
            assert all(d["status"] == "sent" for d in st.supa.deliveries)
            return True
        finally:
            await st.stop()

    assert asyncio.run(go())


def test_nobody_gets_in_without_the_right_credentials(tmp_path):
    async def go():
        st = await Stack().start(tmp_path)
        try:
            assert (await st.http.post("/api/sessions")).status_code == 401
            assert (await st.http.post("/api/sessions", headers={"authorization": "Bearer nonsense"})).status_code == 401
            created = (await st.http.post("/api/sessions", headers=HOST)).json()
            mid, code = created["meetingId"], created["code"]
            assert (await st.http.post("/api/join", json={"code": "ZZZZZZ", "email": "a@x.com", "language": "es"})).status_code == 404
            assert (await st.http.post("/api/join", json={"code": code, "email": "not-an-email", "language": "es"})).status_code == 400
            assert (await st.http.post("/api/join", json={"code": code, "email": "a@x.com", "language": "xx"})).status_code == 400
            tok = (await st.http.post("/api/join", json={"code": code, "email": "a@x.com", "language": "es"})).json()["joinToken"]

            async def rejected(path, auth):
                ws = await st.ws(path).__aenter__()
                with pytest.raises(ConnectionClosed) as exc:   # the server may close before our send lands, so both calls sit inside the block
                    await ws.send(json.dumps({"type": "auth", **auth} if auth is not None else {"type": "hello"}))
                    await asyncio.wait_for(ws.recv(), 5)
                return exc.value.rcvd.code

            assert await rejected(f"/api/sessions/{mid}/events", {"joinToken": "wrong"}) == 4403
            assert await rejected(f"/api/sessions/{mid}/events", {"token": "dev:mallory@example.com"}) == 4403      # a signed-in stranger
            assert await rejected(f"/api/sessions/{mid}/audio", {"joinToken": tok}) == 4403                       # attendees cannot send audio
            assert await rejected(f"/api/sessions/{mid}/listen", {"token": "dev:yash@example.com"}) == 4403        # the host has no listener seat
            assert await rejected(f"/api/sessions/{mid}/events", {}) == 4403                                       # auth with no credentials
            assert await rejected(f"/api/sessions/{mid}/events", None) == 4401                                     # anything but auth first
            assert await rejected(f"/api/sessions/{'0' * 32}/events", {"joinToken": tok}) == 4404
            assert (await st.http.post(f"/api/sessions/{mid}/email", headers={"authorization": "Bearer dev:mallory@example.com"})).status_code == 403
            assert (await st.http.post(f"/api/sessions/{mid}/email", headers={"x-join-token": "nope"})).status_code == 401
            assert (await st.http.post(f"/api/sessions/{mid}/email", headers=HOST)).status_code == 503                 # nothing to send yet
            # Unstarted rooms (including failed mic attempts) do not consume live capacity.
            assert (await st.http.post("/api/sessions", headers=HOST)).status_code == 200
            assert (await st.http.post("/api/sessions", headers=HOST)).status_code == 200
            h = (await st.http.get("/health")).json()
            assert h["ok"] and h["transcription"] and h["spoken_translation"] and "key" not in json.dumps(h).lower()
            return True
        finally:
            await st.stop()

    assert asyncio.run(go())


def test_the_join_endpoint_slows_down_guessing(tmp_path):
    async def go():
        st = await Stack().start(tmp_path)
        try:
            codes = [(await st.http.post("/api/join", json={"code": f"AAAA{i:02d}", "email": "a@x.com", "language": "es"})).status_code for i in range(25)]
            return codes
        finally:
            await st.stop()
    codes = asyncio.run(go())
    assert codes[:20] == [404] * 20 and codes[20:] == [429] * 5
