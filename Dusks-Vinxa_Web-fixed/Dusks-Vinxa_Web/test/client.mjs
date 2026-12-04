// Sends a real WAV file to the server using the browser's wire protocol.
// usage: node test/client.mjs <16kHz mono PCM16 .wav> [--scenario=dupgap] [--fast]
//   dupgap: replays 5 frames (as a reconnect would) and then skips 5 frames (lost audio)
import fs from "node:fs";
import WebSocket from "ws";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const scenario = (args.find((a) => a.startsWith("--scenario=")) ?? "").split("=")[1] ?? "plain";
const fast = args.includes("--fast");
const meeting = `test-${Date.now()}`;
const HOST = process.env.HOST ?? "localhost:8080";
if (!file) {
  console.error("usage: node test/client.mjs <16kHz-mono-pcm16.wav> [--scenario=dupgap] [--fast]");
  process.exit(1);
}

const wav = fs.readFileSync(file);
let off = 12, pcm;
while (off + 8 <= wav.length) {
  const id = wav.toString("ascii", off, off + 4);
  const size = wav.readUInt32LE(off + 4);
  if (id === "data") { pcm = wav.subarray(off + 8, off + 8 + size); break; }
  off += 8 + size + (size & 1);
}
if (!pcm) throw new Error("no data chunk found in wav");

const FRAME = 6400;
const total = Math.floor(pcm.length / FRAME);
const frame = (seq) => {
  const h = Buffer.alloc(5);
  h[0] = 0;
  h.writeUInt32LE(seq, 1);
  return Buffer.concat([h, pcm.subarray(seq * FRAME, (seq + 1) * FRAME)]);
};
let order = Array.from({ length: total }, (_, i) => i);
if (scenario === "dupgap") {
  const half = Math.floor(total / 2);
  order = [...order.slice(0, half), ...order.slice(half - 5, half), ...order.slice(half + 5)];
}

const ws = new WebSocket(`ws://${HOST}/stream?meeting=${meeting}`);
const finals = new Map();
ws.on("open", async () => {
  ws.send(JSON.stringify({ type: "start", lang: "en" }));
  for (const seq of order) {
    ws.send(frame(seq));
    if (!fast) await new Promise((r) => setTimeout(r, 200));
  }
  ws.send(JSON.stringify({ type: "highlight", t: 1000 }));
  ws.send(JSON.stringify({ type: "stop" }));
});
ws.on("message", async (d) => {
  const m = JSON.parse(d.toString());
  if (m.type === "seg" && m.final) finals.set(m.id, m);
  else if (m.type === "error") console.error("server error:", m.msg);
  else if (m.type === "notes_ready") {
    console.log("FINAL SEGMENTS"); for (const s of finals.values()) console.log(" ", s.t, s.speaker, "|", s.text);
    const r = await fetch(`http://${HOST}/api/notes/${m.slug}`);
    console.log("NOTES", JSON.stringify(await r.json(), null, 1));
    process.exit(0);
  }
});
setTimeout(() => { console.error("timeout"); process.exit(2); }, 90000);
