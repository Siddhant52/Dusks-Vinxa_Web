import "dotenv/config";
import http from "node:http";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import { DeepgramStt } from "./stt";
import { addHighlight, addSegment, getNotesBySlug, upsertMeeting } from "./db";
import { finalize } from "./notes";
import type { Seg, SttStream } from "./types";

const stt = new DeepgramStt();
const ID_RE = /^[\w-]{1,64}$/;
const LANG_RE = /^[a-z]{2}(-[A-Z]{2})?$/;

type Session = {
  id: string;
  lang: string;
  startedAt: number;
  streams: Map<number, SttStream>;
  client: WebSocket | null;
  stopping?: Promise<void>;
  timer?: NodeJS.Timeout;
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
    await Promise.all([...s.streams.values()].map((x) => x.finish()));
    s.streams.clear();
    const slug = await finalize(s.id);
    send(s, { type: "notes_ready", slug });
    sessions.delete(s.id);
  })().catch((e) => {
    console.error("stop failed:", e);
    send(s, { type: "error", msg: "failed to generate notes" });
    s.stopping = undefined;
  });
  return s.stopping;
}

function getSession(id: string): Session {
  let s = sessions.get(id);
  if (!s) {
    s = { id, lang: "en", startedAt: Date.now(), streams: new Map(), client: null };
    sessions.set(id, s);
    upsertMeeting(id, s.lang);
  }
  return s;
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
app.get("/health", (_req, res) => res.json({ ok: true }));
app.get("/api/notes/:slug", (req, res) => {
  const n = getNotesBySlug(req.params.slug);
  if (!n) return res.status(404).json({ error: "not found" });
  res.json(n);
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, sock, head) => {
  const u = new URL(req.url ?? "/", "http://x");
  if (u.pathname !== "/stream") return sock.destroy();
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
  s.client = ws;

  ws.on("message", (data, isBinary) => {
    if (s.stopping) return;
    if (isBinary) {
      const buf = Buffer.isBuffer(data) ? data : Buffer.concat(data as Buffer[]);
      if (buf.length < 2) return;
      const ch = buf[0];
      if (ch !== 0 && ch !== 1) return;
      let st = s.streams.get(ch);
      if (!st) {
        st = stt.open(
          { channel: ch, lang: s.lang, offsetMs: Date.now() - s.startedAt, diarize: ch === 1 },
          { onSeg: (seg) => onSeg(s, seg), onError: (msg) => send(s, { type: "error", msg }) }
        );
        s.streams.set(ch, st);
      }
      st.send(buf.subarray(1));
      return;
    }
    let m: any;
    try {
      m = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (m.type === "start") {
      if (typeof m.lang === "string" && LANG_RE.test(m.lang)) s.lang = m.lang;
      upsertMeeting(id, s.lang);
    } else if (m.type === "highlight") {
      addHighlight(id, Number.isFinite(m.t) ? Math.round(m.t) : Date.now() - s.startedAt);
    } else if (m.type === "stop") {
      void stop(s);
    }
  });

  ws.on("close", () => {
    if (s.client === ws) s.client = null;
    // grace period for reconnects, then auto-finish so notes still get produced
    if (!s.stopping && !s.client) s.timer = setTimeout(() => void stop(s), 60_000);
  });
  ws.on("error", () => ws.terminate());
});

const port = Number(process.env.PORT ?? 8080);
server.listen(port, () => console.log(`vinxa server on :${port}`));