"""Runs Person 1B's actual Node relay behind the existing authenticated audio socket."""
from __future__ import annotations
import asyncio
import base64
import contextlib
import json
import logging
import os
import re
from pathlib import Path
from .translation import Listener

BRIDGE = Path(__file__).resolve().parents[2] / 'a2/src/engine-bridge.js'
log = logging.getLogger(__name__)

class A2Language:
    def __init__(self, language, key, notify):
        self.language, self.key, self.notify = language, key, notify
        self.listeners = {}
        self.queue = asyncio.Queue(maxsize=60)
        self.state = 'connecting'
        self.process = None
        self.task = asyncio.create_task(self.run())

    def status(self, state):
        self.state = state
        for listener in self.listeners.values():
            listener.offer({'type':'audio.status','language':self.language,'state':state})
        self.notify({'type':'translation.status','language':self.language,'state':state})

    def report_error(self, message):
        # Keep provider diagnostics in server logs, never in listener events.
        detail = str(message).replace(self.key, '[REDACTED]') if self.key else str(message)
        detail = re.sub(r'sk-[A-Za-z0-9_-]+', '[REDACTED]', detail)
        detail = re.sub(r'Bearer\s+\S+', 'Bearer [REDACTED]', detail, flags=re.I)
        log.error('OpenAI audio translation failed language=%s: %s', self.language, detail[:1000])
        self.status('down')

    def feed(self, pcm, t_ms):
        if self.task.done(): return
        try: self.queue.put_nowait((pcm,t_ms))
        except asyncio.QueueFull:
            self.status('down')
            self.task.cancel()  # fail visibly rather than silently corrupting the continuous stream

    def handle(self, event):
        kind = event.get('type')
        if kind == 'translation.audio.chunk':
            if event.get('sample_rate') != 24000 or event.get('channels') != 1:
                raise ValueError('Unsupported relay output format')
            pcm = base64.b64decode(event['pcm_base64'],validate=True)
            if len(pcm)%2: raise ValueError('Invalid PCM')
            for listener in self.listeners.values(): listener.offer(pcm)
        elif kind == 'translation.status': self.status(event['state'])
        elif kind == 'translation.error': self.report_error(event.get('message', 'Unknown provider error'))
        # A2 captions are unaligned audio-stream text. Spark remains the UI's
        # utterance-aligned caption source; never attach A2 text to a guessed speaker.

    async def send(self):
        while True:
            item = await self.queue.get()
            event = {'type':'source.end'} if item is None else {'t_ms':item[1], 'pcm_base64':base64.b64encode(item[0]).decode()}
            self.process.stdin.write((json.dumps(event)+'\n').encode())
            await self.process.stdin.drain()
            if item is None:
                self.process.stdin.close()
                return

    async def run(self):
        sender = None
        try:
            self.process = await asyncio.create_subprocess_exec('node',str(BRIDGE),self.language,
                env={**os.environ,'OPENAI_API_KEY':self.key},stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL,limit=2**20)
            sender = asyncio.create_task(self.send())
            async for raw in self.process.stdout:
                self.handle(json.loads(raw))
            code = await self.process.wait()
            if code: self.report_error(f'Audio relay exited with code {code}')
        except asyncio.CancelledError: raise
        except Exception as exc: self.report_error(f'{type(exc).__name__}: {exc}')
        finally:
            if sender:
                sender.cancel()
                with contextlib.suppress(asyncio.CancelledError,Exception): await sender
            if self.process and self.process.returncode is None:
                self.process.terminate()
                with contextlib.suppress(asyncio.TimeoutError): await asyncio.wait_for(self.process.wait(),3)
                if self.process.returncode is None:
                    self.process.kill(); await self.process.wait()

    async def stop(self, drain=False):
        if drain and not self.task.done():
            try:
                await asyncio.wait_for(self.queue.put(None),2)
                await asyncio.wait_for(asyncio.shield(self.task),20)
            except asyncio.TimeoutError: pass
        if not self.task.done(): self.task.cancel()
        with contextlib.suppress(asyncio.CancelledError,Exception): await self.task

class A2Relay:
    def __init__(self,key,*,notify=lambda e:None,primary_language='en'):
        self.key,self.notify = key,notify
        self.sessions = {}
        self.samples = 0

    def add_listener(self,listener:Listener):
        # Main-language listeners also need translation when another person speaks.
        session = self.sessions.get(listener.language)
        if session is None:
            session = self.sessions[listener.language] = A2Language(listener.language,self.key,self.notify)
        session.listeners[listener.token] = listener
        listener.offer({'type':'audio.status','state':session.state,'language':listener.language})

    async def remove_listener(self,listener):
        session = self.sessions.get(listener.language)
        if session:
            session.listeners.pop(listener.token,None)
            if not session.listeners:
                self.sessions.pop(listener.language,None)
                await session.stop()

    def feed(self,pcm):
        t_ms = self.samples * 1000 // 24000
        self.samples += len(pcm)//2
        for session in self.sessions.values(): session.feed(pcm,t_ms)

    async def close(self):
        sessions,self.sessions = list(self.sessions.values()),{}
        await asyncio.gather(*(s.stop(drain=True) for s in sessions))

    @property
    def languages(self): return sorted(self.sessions)
