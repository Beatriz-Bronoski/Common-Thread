import asyncio

from engine.translation import Listener, TranslationRelay
from tests.engine.fake_openai import FakeOpenAI


def drain(l: Listener):
    out = []
    while not l.audio.empty():
        out.append(l.audio.get_nowait())
    return out


def test_one_session_per_language_opened_on_demand_and_closed_when_the_last_listener_leaves():
    async def go():
        fake = FakeOpenAI()
        url = await fake.start()
        relay = TranslationRelay("sk-test", url=url, primary_language="en")
        es1, es2, pt = Listener("t1", "a@x.com", "es"), Listener("t2", "b@x.com", "es"), Listener("t3", "c@x.com", "pt")
        en = Listener("t4", "d@x.com", "en")
        for l in (es1, es2, pt, en):
            relay.add_listener(l)
        await asyncio.sleep(0.3)
        assert relay.languages == ["es", "pt"] and len(fake.sessions) == 2            # two languages, not four listeners
        for _ in range(5):
            relay.feed(b"\x01\x02" * 1920)
            await asyncio.sleep(0.02)
        await asyncio.sleep(0.3)
        got_es1, got_es2, got_pt, got_en = drain(es1), drain(es2), drain(pt), drain(en)
        await relay.remove_listener(es1)
        assert relay.languages == ["es", "pt"]                                        # es2 is still listening
        await relay.remove_listener(es2)
        await asyncio.sleep(0.2)
        closed_after = relay.languages
        await relay.close()
        await fake.stop()
        return fake, got_es1, got_es2, got_pt, got_en, closed_after

    fake, es1, es2, pt, en, closed_after = asyncio.run(go())
    by_lang = {s["language"]: s for s in fake.sessions}
    assert by_lang["es"]["headers"]["authorization"] == "Bearer sk-test"             # the key travels in the header, server side
    assert by_lang["es"]["audio_bytes"] == 5 * 3840 and by_lang["pt"]["audio_bytes"] == 5 * 3840
    pcm_es1 = [x for x in es1 if isinstance(x, bytes)]
    assert len(pcm_es1) == 5 and [x for x in es2 if isinstance(x, bytes)] == pcm_es1  # both Spanish listeners hear the same audio
    assert any(isinstance(x, dict) and x["state"] == "ok" for x in es1)
    assert en == [{"type": "audio.status", "state": "original", "language": "en"}]    # same language: no translation session at all
    assert closed_after == ["pt"]


def test_a_dropped_connection_is_retried_and_listeners_are_told():
    async def go():
        fake = FakeOpenAI(fail_first=2)
        url = await fake.start()
        events = []
        relay = TranslationRelay("k", url=url, notify=events.append, primary_language="en")
        l = Listener("t", "a@x.com", "es")
        relay.add_listener(l)
        relay.sessions["es"].backoff = 0.02
        await asyncio.sleep(0.6)
        relay.feed(b"\x00" * 3840)
        await asyncio.sleep(0.2)
        states = [x["state"] for x in drain(l) if isinstance(x, dict)]
        await relay.close()
        await fake.stop()
        return states, len(fake.sessions)

    states, attempts = asyncio.run(go())
    assert "degraded" in states and states[-1] == "ok" and attempts == 3


def test_a_dead_provider_ends_in_down_after_the_retries():
    async def go():
        relay = TranslationRelay("k", url="ws://127.0.0.1:9/nope", primary_language="en")
        l = Listener("t", "a@x.com", "es")
        relay.add_listener(l)
        s = relay.sessions["es"]
        s.backoff, s.max_retries = 0.01, 2
        await asyncio.sleep(1.2)
        states = [x["state"] for x in drain(l) if isinstance(x, dict)]
        await relay.close()
        return states

    states = asyncio.run(go())
    assert states[-1] == "down"


def test_a_slow_listener_drops_old_audio_instead_of_lagging():
    l = Listener("t", "a@x.com", "es")
    for i in range(300):
        l.offer(bytes([i % 256]) * 10)
    assert l.audio.qsize() == 200 and l.audio.get_nowait() == bytes([100]) * 10       # oldest 100 were dropped
