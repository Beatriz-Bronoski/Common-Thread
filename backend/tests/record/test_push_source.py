import asyncio

from record.audio import FRAME_BYTES, AudioBus, PushSource
from record.speakers import Participant, SpeakerBook


async def collect(q):
    out = []
    while (c := await q.get()) is not None:
        out.append(c)
    return out


def test_odd_sized_network_chunks_become_aligned_80ms_frames_on_one_clock():
    async def go():
        bus, src = AudioBus(), PushSource(fill_silence=False)
        q = bus.subscribe()
        task = asyncio.create_task(src.run(bus))
        for size in (1000, 5000, 2900, 100):                       # 9000 bytes = 2 full frames + a partial
            src.push(b"\x01" * size)
        src.close()
        await task
        return await collect(q)

    frames = asyncio.run(go())
    assert [f.t_ms for f in frames] == [0, 80, 160]
    assert all(len(f.pcm) == FRAME_BYTES for f in frames)
    assert frames[2].pcm.endswith(b"\x00")                          # last partial frame is padded, not dropped


def test_a_stalled_sender_is_filled_with_silence_so_the_stream_stays_alive():
    async def go():
        bus, src = AudioBus(), PushSource(fill_silence=True, stall_s=0.05)
        q = bus.subscribe()
        task = asyncio.create_task(src.run(bus))
        src.push(b"\x02" * FRAME_BYTES)
        await asyncio.sleep(0.6)                                    # sender goes quiet
        src.close()
        await task
        return await collect(q)

    frames = asyncio.run(go())
    assert len(frames) >= 4 and frames[0].pcm[0] == 2
    assert all(set(f.pcm) == {0} for f in frames[1:])
    assert [f.t_ms for f in frames] == [i * 80 for i in range(len(frames))]


def test_stop_event_and_pushes_after_close_are_safe():
    async def go():
        bus, src, stop = AudioBus(), PushSource(fill_silence=False), asyncio.Event()
        q = bus.subscribe()
        task = asyncio.create_task(src.run(bus, stop))
        stop.set()
        src.push(b"x")
        await asyncio.wait_for(task, 2)
        src.push(b"late")                                           # must not raise
        return await collect(q)

    assert asyncio.run(go()) == []


def test_people_can_be_added_and_named_while_the_meeting_runs():
    events = []
    people = [Participant("speaker_001", "Host", "en")]
    book = SpeakerBook(people, notify=events.append)
    book.add_participant(Participant("speaker_002", "P1", "en"))
    book.assign("s0:B", "speaker_002")
    book.rename("speaker_002", "Lily")
    assert [p.name for p in people] == ["Host", "Lily"]             # the session config sees the same list
    assert book.name_of("speaker_002") == "Lily"
    assert book.resolve("utt_001", "s0:B", False) == ("speaker_002", "confirmed")
    book.add_participant(Participant("speaker_002", "dup", "en"))    # adding twice changes nothing
    assert len(people) == 2
