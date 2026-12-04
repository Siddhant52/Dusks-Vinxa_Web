// Local stand-ins for Deepgram (WebSocket /v1/listen) and Anthropic (POST /v1/messages), so the
// whole pipeline can be tested without API keys:
//   node test/stubs.mjs            (port 9999)
//   STT_URL=ws://localhost:9999/v1/listen LLM_URL=http://localhost:9999/v1/messages LLM_API_KEY=x npm start
// The fake transcriber does NOT recognise speech: for every 1 s of audio it reports the window
// number and the measured RMS level, which proves real samples (not a script) reached "STT".
import http from "node:http";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.STUB_PORT ?? 9999);
const WINDOW = 32000; // 1 s of 16 kHz PCM16
const stats = { connections: 0, bytes: [], windows: [] };

const rms = (buf) => {
  let s = 0;
  const n = buf.length >> 1;
  for (let i = 0; i < n; i++) {
    const v = buf.readInt16LE(i * 2);
    s += v * v;
  }
  return Math.round(Math.sqrt(s / Math.max(1, n)));
};

const server = http.createServer((req, res) => {
  if (req.url === "/_stats") {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify(stats));
  }
  if (req.method === "POST" && req.url === "/v1/messages") {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      const body = JSON.parse(b);
      const lines = String(body.messages?.[0]?.content ?? "").split("\n").length;
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          content: [
            {
              type: "tool_use",
              input: {
                title: "Stub notes",
                summary: `Stub summary of ${lines} transcript lines.`,
                decisions: ["Ship it", 42],
                // deliberately malformed: the server must sanitise these before the UI renders them
                actions: [
                  { task: "Follow up", owner: null, due: null, t: "oops" },
                  { task: { x: 1 }, owner: 3, due: null, t: 10 },
                ],
              },
            },
          ],
        })
      );
    });
    return;
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, sock, head) => {
  if (!req.url.startsWith("/v1/listen")) return sock.destroy();
  wss.handleUpgrade(req, sock, head, (ws) => wss.emit("connection", ws, req));
});

wss.on("connection", (ws) => {
  const idx = stats.connections++;
  stats.bytes[idx] = 0;
  let pending = Buffer.alloc(0);
  let k = 0;
  const result = (final, speech, start, text) =>
    ws.send(
      JSON.stringify({
        type: "Results",
        start,
        duration: 1,
        is_final: final,
        speech_final: speech,
        channel: { alternatives: [{ transcript: text, words: [{ word: "x", speaker: 0 }] }] },
      })
    );
  const window = (buf, last) => {
    const r = rms(buf);
    stats.windows.push({ conn: idx, k, rms: r });
    const text = `w${k} rms${r}`;
    result(false, false, k, text);
    result(true, last || k % 2 === 1, k, text);
    k++;
  };
  ws.on("message", (data, isBinary) => {
    if (isBinary) {
      stats.bytes[idx] += data.length;
      pending = Buffer.concat([pending, data]);
      while (pending.length >= WINDOW) {
        window(pending.subarray(0, WINDOW), false);
        pending = pending.subarray(WINDOW);
      }
    } else if (JSON.parse(data.toString()).type === "CloseStream") {
      if (pending.length >= 3200) window(pending, true);
      ws.close();
    }
  });
});

server.listen(PORT, () => console.log(`stubs on :${PORT}`));
