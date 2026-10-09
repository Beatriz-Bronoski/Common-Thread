import asyncio
import shutil
from pathlib import Path
import pytest
from engine import a2_bridge
from engine.translation import Listener

def test_provider_error_is_logged_without_credentials(caplog):
    async def run():
        relay = a2_bridge.A2Relay('sk-private-test-key')
        listener = Listener('a', 'a@example.com', 'es')
        relay.add_listener(listener)
        relay.sessions['es'].handle({'type': 'translation.error',
            'message': '401 invalid_api_key sk-private-test-key Bearer another-secret'})
        assert '401 invalid_api_key' in caplog.text
        assert 'sk-private-test-key' not in caplog.text
        assert 'another-secret' not in caplog.text
        events = []
        while not listener.audio.empty():
            events.append(listener.audio.get_nowait())
        assert any(e.get('state') == 'down' for e in events)
        assert all('message' not in e and 'detail' not in e for e in events)
        await relay.close()
    asyncio.run(run())

@pytest.mark.skipif(not shutil.which('node'), reason='Node required for A2 integration')
def test_actual_node_relay_reaches_python_listener_and_drains(tmp_path, monkeypatch):
    bridge = tmp_path / 'fake-provider.mjs'
    bridge.write_text('''import {runBridge} from %s;
await runBridge(process.argv[2], async ({chunks,onAudio,onCaption,targetLanguage,clockMs}) => {
 for await (const chunk of chunks) {
  onCaption({text:'translated '+targetLanguage,received_ms:clockMs()});
  onAudio({pcm:chunk.pcm,received_ms:clockMs(),sampleRate:24000,channels:1});
 }
});''' % repr(a2_bridge.BRIDGE.as_uri()))
    monkeypatch.setattr(a2_bridge, 'BRIDGE', bridge)
    async def run():
        notices=[]
        relay=a2_bridge.A2Relay('test-only',notify=notices.append)
        a=Listener('a','a@example.com','pt'); b=Listener('b','b@example.com','pt')
        relay.add_listener(a); relay.add_listener(b)
        assert len(relay.sessions)==1
        pcm=b'\x01\x00'*1920
        relay.feed(pcm); relay.feed(pcm)
        await relay.close()
        for listener in (a,b):
            events=[]
            while not listener.audio.empty(): events.append(listener.audio.get_nowait())
            assert b''.join(e for e in events if isinstance(e,bytes))==pcm*2
            assert any(isinstance(e,dict) and e.get('state')=='ok' for e in events)
        assert relay.languages==[]
    asyncio.run(run())

def test_main_language_listener_is_not_silently_excluded(monkeypatch):
    async def run():
        relay=a2_bridge.A2Relay('test-only')
        listener=Listener('a','a@example.com','en')
        relay.add_listener(listener)
        assert relay.languages==['en']
        await relay.remove_listener(listener)
        assert not relay.sessions
    asyncio.run(run())
