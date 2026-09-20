import { createServer } from "node:http";

import { WebSocket, WebSocketServer } from "ws";

import { RelaySession, tokenMatches } from "./session-relay.js";

const MAX_BODY_BYTES = 4096;
const MAX_AUDIO_FRAME_BYTES = 96_008;
const MAX_LISTENER_BUFFER_BYTES = 1_000_000;
const PENDING_SESSION_MS = 5 * 60_000;
const COMPLETED_SESSION_MS = 30 * 60_000;

function reply(response, status, value) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_BODY_BYTES) throw new Error("Request body is too large");
  }
  return JSON.parse(body || "{}");
}

function bearer(request) {
  const value = request.headers.authorization ?? "";
  return value.startsWith("Bearer ") ? value.slice(7) : null;
}

export function encodeRoomAudioFrame({ pcm, t_ms }) {
  if (!Buffer.isBuffer(pcm) || !pcm.length || pcm.length % 2 ||
      !Number.isSafeInteger(t_ms) || t_ms < 0) throw new Error("Invalid room_audio frame");
  const frame = Buffer.allocUnsafe(8 + pcm.length);
  frame.writeBigUInt64LE(BigInt(t_ms), 0);
  pcm.copy(frame, 8);
  return frame;
}

export function decodeRoomAudioFrame(frame) {
  if (!Buffer.isBuffer(frame) || frame.length < 10 || frame.length > MAX_AUDIO_FRAME_BYTES ||
      (frame.length - 8) % 2) throw new Error("Invalid room_audio frame");
  const t_ms = Number(frame.readBigUInt64LE(0));
  if (!Number.isSafeInteger(t_ms)) throw new Error("Invalid room_audio timestamp");
  return { t_ms, pcm: frame.subarray(8) };
}

export function createRelayServer({ apiKey = process.env.OPENAI_API_KEY,
  adminToken = process.env.RELAY_ADMIN_TOKEN, translator, maxSessionMs, maxSessions = 8 } = {}) {
  if (!adminToken) throw new Error("Set RELAY_ADMIN_TOKEN before starting the relay");
  const sessions = new Map();
  const sockets = new Set();
  const sourceServer = new WebSocketServer({ noServer: true });
  const listenerServer = new WebSocketServer({ noServer: true });

  function closeSessionSockets(session) {
    for (const socket of sockets) {
      if (socket.relaySession === session) socket.close(1000, "Session closed");
    }
  }

  function expireAfter(session, duration) {
    clearTimeout(session.expiryTimer);
    session.expiryTimer = setTimeout(() => {
      session.abort(new Error("Session expired"));
      sessions.delete(session.id);
      closeSessionSockets(session);
    }, duration);
    session.expiryTimer.unref?.();
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "GET" && url.pathname === "/health") {
      reply(response, 200, { status: "ok" });
      return;
    }
    if (request.method === "POST" && url.pathname === "/sessions") {
      if (!tokenMatches(bearer(request), adminToken)) return reply(response, 401, { error: "Unauthorized" });
      if ([...sessions.values()].filter((session) => !session.finished).length >= maxSessions) {
        return reply(response, 429, { error: "Session limit reached" });
      }
      try {
        const input = await readJson(request);
        const targetLanguages = input.target_languages ?? [input.target_language ?? "pt"];
        if (!Array.isArray(targetLanguages) || targetLanguages.length > 3) {
          throw new Error("Choose at most three target languages");
        }
        const session = new RelaySession({ targetLanguages, apiKey, translator, maxSessionMs });
        sessions.set(session.id, session);
        expireAfter(session, PENDING_SESSION_MS);
        reply(response, 201, { session_id: session.id, target_languages: session.targetLanguages,
          source_token: session.sourceToken, listener_token: session.listenerToken,
          source_path: `/sessions/${session.id}/source`,
          listen_path: `/sessions/${session.id}/listen` });
      } catch (error) {
        reply(response, 400, { error: error.message });
      }
      return;
    }
    const match = /^\/sessions\/([0-9a-f-]+)(?:\/(captions|metrics))?$/.exec(url.pathname);
    const session = match && sessions.get(match[1]);
    if (session && !tokenMatches(bearer(request), session.sourceToken)) {
      return reply(response, 401, { error: "Unauthorized" });
    }
    if (session && request.method === "GET" && match[2] === "captions") {
      return reply(response, 200, { session_id: session.id, captions: session.captions });
    }
    if (session && request.method === "GET" && match[2] === "metrics") {
      return reply(response, 200, { session_id: session.id,
        latency_samples: session.latencySamples });
    }
    if (session && request.method === "DELETE" && !match[2]) {
      session.abort(new Error("Session closed by the host"));
      clearTimeout(session.expiryTimer);
      sessions.delete(session.id);
      closeSessionSockets(session);
      return reply(response, 200, { session_id: session.id, closed: true });
    }
    reply(response, 404, { error: "Not found" });
  });

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url, "http://localhost");
    const match = /^\/sessions\/([0-9a-f-]+)\/(source|listen)$/.exec(url.pathname);
    const session = match && sessions.get(match[1]);
    const role = match?.[2];
    const expected = role === "source" ? session?.sourceToken : session?.listenerToken;
    const language = url.searchParams.get("language");
    if (!session || !tokenMatches(url.searchParams.get("token"), expected) ||
        (role === "listen" && !session.targetLanguages.includes(language))) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const target = role === "source" ? sourceServer : listenerServer;
    target.handleUpgrade(request, socket, head, (websocket) => {
      websocket.relaySession = session;
      sockets.add(websocket);
      websocket.on("close", () => sockets.delete(websocket));
      target.emit("connection", websocket, { session, language });
    });
  });

  sourceServer.on("connection", (socket, { session }) => {
    let accepted = false;
    try {
      const completion = session.startSource();
      clearTimeout(session.expiryTimer);
      const finishSession = () => {
        if (sessions.has(session.id)) expireAfter(session, COMPLETED_SESSION_MS);
        if (session.aborted && socket.readyState === WebSocket.OPEN) {
          socket.close(1011, "Translation unavailable");
        }
      };
      completion.then(finishSession, finishSession);
      accepted = true;
    } catch (error) {
      socket.close(1008, error.message);
      return;
    }
    let ended = false;
    socket.on("message", async (data, isBinary) => {
      try {
        if (isBinary) {
          session.pushAudio(decodeRoomAudioFrame(data));
          return;
        }
        const event = JSON.parse(data.toString());
        if (event.type === "source.speech_end") {
          session.markSpeechEnd(event.end_ms);
          return;
        }
        if (event.type !== "source.end") throw new Error("Unknown source control event");
        ended = true;
        await session.endSource();
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "source.complete" }));
          socket.close();
        }
      } catch (error) {
        session.abort(error);
        if (socket.readyState === WebSocket.OPEN) socket.close(1008, error.message.slice(0, 120));
      }
    });
    socket.on("close", () => { if (accepted && !ended) session.abort(); });
  });

  listenerServer.on("connection", (socket, { session, language }) => {
    const send = (event) => {
      if (socket.readyState !== WebSocket.OPEN) throw new Error("Listener disconnected");
      if (socket.bufferedAmount > MAX_LISTENER_BUFFER_BYTES) {
        socket.close(1013, "Listener is too far behind");
        throw new Error("Listener is too far behind");
      }
      socket.send(JSON.stringify(event));
    };
    const unsubscribe = session.subscribe(language, send);
    socket.on("close", unsubscribe);
  });

  return {
    server,
    sessions,
    async listen({ host = "127.0.0.1", port = 8788 } = {}) {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => { server.off("error", reject); resolve(); });
      });
      return server.address();
    },
    async close() {
      for (const session of sessions.values()) {
        clearTimeout(session.expiryTimer);
        session.abort(new Error("Relay stopped"));
      }
      for (const socket of sockets) socket.terminate();
      await Promise.all([
        new Promise((resolve) => sourceServer.close(resolve)),
        new Promise((resolve) => listenerServer.close(resolve)),
        new Promise((resolve) => server.close(resolve)),
      ]);
    },
  };
}
