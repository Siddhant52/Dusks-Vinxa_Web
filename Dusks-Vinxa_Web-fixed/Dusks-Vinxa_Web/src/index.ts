import "dotenv/config";
import http from "node:http";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import { DeepgramStt } from "./stt";
import { addHighlight, addSegment, getNotesBySlug, upsertMeeting } from "./db";
import { finalize } from "./notes";
import { FRAME_MS, FRAME_PCM_BYTES, HEADER_BYTES, type Seg, type SttStream } from "./types";

const stt = new DeepgramStt();
const ID_RE = /^[\w-]{1,64}$/;
const LANG_RE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const MAX_FILL_FRAMES = 150; // lost audio up to 30 s is replaced by silence to keep the timeline
const MAX_HIGHLIGHTS = 500;
const SILENCE = Buffer.alloc(FRAME_PCM_BYTES);
const MAX_SESSION_MS = Number(process.env.MAX_SESSION_MIN ?? 180) * 60_000;
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const hasStt = () => !!process.env.STT_API_KEY || !!process.env.STT_URL;

type Session = {
  id: string;
  lang: string;
  streams: Map<number, SttStream>;
  next: Map<number, number>; // next expected frame seq per channel
  headMs: number; // newest audio position received (ms on the shared timeline)
  highlights: number;
  client: WebSocket | null;
  slug?: string;
  stopping?: Promise<void>;
  timer?: NodeJS.Timeout;
  maxTimer?: NodeJS.Timeout;
};
const sessions = new Map<string, Session>();

const send = (s: Session, o: unknown) => {
  if (s.client?.readyState === WebSocket.OPEN) s.client.send(JSON.stringify(o));
};

function onSeg(s: Session, seg: Seg) {
  if (seg.final) addSegment(s.id, seg.id, seg.speaker, seg.t, seg.text);
  send(s, { type: "seg", ...seg });
}

function stop(s: Session): Promise<void> {
  s.stopping ??= (async () => {
    clearTimeout(s.timer);
    clearTimeout(s.maxTimer);
    await Promise.all([...s.streams.values()].map((x) => x.finish()));
    s.streams.clear();
    s.slug = await finalize(s.id);
    send(s, { type: "notes_ready", slug: s.slug });
    sessions.delete(s.id);
  })().catch((e) => {
    console.error("stop failed:", e);
    send(s, { type: "error", msg: "Failed to generate notes. Press Retry." });
    s.stopping = undefined; // allow the client to retry
  });
  return s.stopping;
}

function getSession(id: string): Session {
  let s = sessions.get(id);
  if (!s) {
    s = { id, lang: "en", streams: new Map(), next: new Map(), headMs: 0, highlights: 0, client: null };
    sessions.set(id, s);
    upsertMeeting(id, s.lang);
    const sess = s;
    s.maxTimer = setTimeout(() => void stop(sess), MAX_SESSION_MS);
  }
  return s;
}

function onAudio(s: Session, buf: Buffer) {
  const n = buf.length - HEADER_BYTES;
  if (n < 2 || n > 65536 || n % 2) return;
  const ch = buf[0];
  if (ch !== 0 && ch !== 1) return;
  const seq = buf.readUInt32LE(1);

  let st = s.streams.get(ch);
  if (!st) {
    st = stt.open(
      { channel: ch, lang: s.lang, diarize: ch === 1 },
      { onSeg: (seg) => onSeg(s, seg), onError: (msg) => send(s, { type: "error", msg }) }
    );
    s.streams.set(ch, st);
  }

  const exp = s.next.get(ch);
  if (exp !== undefined) {
    if (seq < exp) return; // already received: the browser replays its ring buffer after a reconnect
    const gap = seq - exp;
    if (gap > MAX_FILL_FRAMES) st.rebase();
    else for (let i = 0; i < gap; i++) st.send(SILENCE, exp + i);
  }
  st.send(buf.subarray(HEADER_BYTES), seq);
  s.next.set(ch, seq + 1);
  s.headMs = Math.max(s.headMs, (seq + 1) * FRAME_MS);
}

const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set({
    "Access-Control-Allow-Origin": process.env.CORS_ORIGIN ?? "*",
    "X-Robots-Tag": "noindex",
  });
  next();
});
app.get("/health", (_req, res) =>
  res.json({ ok: true, stt: hasStt(), llm: !!process.env.LLM_API_KEY })
);
app.get("/api/notes/:slug", (req, res) => {
  const n = getNotesBySlug(req.params.slug);
  if (!n) return res.status(404).json({ error: "not found" });
  res.set("Cache-Control", "no-store").json(n);
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });

server.on("upgrade", (req, sock, head) => {
  const u = new URL(req.url ?? "/", "http://x");
  if (u.pathname !== "/stream") return sock.destroy();
  const origin = req.headers.origin;
  if (ORIGINS.length && (!origin || !ORIGINS.includes(origin))) {
    sock.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    return sock.destroy();
  }
  wss.handleUpgrade(req, sock, head, (ws) => wss.emit("connection", ws, req));
});

wss.on("connection", (ws, req) => {
  const id = new URL(req.url ?? "/", "http://x").searchParams.get("meeting") ?? "";
  if (!ID_RE.test(id)) {
    ws.close(1008, "bad meeting id");
    return;
  }
  const s = getSession(id);
  clearTimeout(s.timer);
  if (s.client && s.client !== ws) s.client.close(1000, "replaced"); // one browser per meeting
  s.client = ws;
  send(s, { type: "hello", mode: "live", stt: hasStt() });
  if (!hasStt()) send(s, { type: "error", msg: "Speech-to-text is not configured on the server (STT_API_KEY)." });

  ws.on("message", (data, isBinary) => {
    if (isBinary) {
      if (s.stopping) return;
      onAudio(s, Buffer.isBuffer(data) ? data : Buffer.concat(data as Buffer[]));
      return;
    }
    let m: any;
    try {
      m = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (m.type === "start") {
      if (!s.streams.size && typeof m.lang === "string" && LANG_RE.test(m.lang)) s.lang = m.lang;
      upsertMeeting(id, s.lang);
    } else if (m.type === "highlight") {
      if (s.stopping || s.highlights >= MAX_HIGHLIGHTS) return;
      const t = Number.isFinite(m.t) ? Math.min(Math.max(0, Math.round(m.t)), s.headMs + 60_000) : s.headMs;
      s.highlights++;
      addHighlight(id, t);
    } else if (m.type === "stop") {
      if (s.slug) send(s, { type: "notes_ready", slug: s.slug });
      else void stop(s);
    }
  });

  ws.on("close", () => {
    if (s.client === ws) s.client = null;
    // grace period for reconnects, then auto-finish so notes still get produced
    if (!s.stopping && !s.client) s.timer = setTimeout(() => void stop(s), 60_000);
  });
  ws.on("error", () => ws.terminate());
});

if (!hasStt()) console.warn("WARNING: STT_API_KEY is not set. Audio will not be transcribed.");
if (!process.env.LLM_API_KEY) console.warn("WARNING: LLM_API_KEY is not set. Notes will have no summary.");

const port = Number(process.env.PORT ?? 8080);
server.listen(port, () => console.log(`vinxa server on :${port}`));
