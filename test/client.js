// usage: node test/client.js <16kHz mono PCM16 .wav> [meetingId]
import fs from "node:fs";
import WebSocket from "ws";

const [, , file, meeting = `test-${Date.now()}`] = process.argv;
const HOST = process.env.HOST ?? "localhost:8080";
if (!file) {
  console.error("usage: node test/client.js <16kHz-mono-pcm16.wav> [meetingId]");
  process.exit(1);
}

const wav = fs.readFileSync(file);
let off = 12;
let pcm;
while (off + 8 <= wav.length) {
  const id = wav.toString("ascii", off, off + 4);
  const size = wav.readUInt32LE(off + 4);
  if (id === "data") {
    pcm = wav.subarray(off + 8, off + 8 + size);
    break;
  }
  off += 8 + size + (size & 1);
}
if (!pcm) throw new Error("no data chunk found in wav");

const FRAME = 6400; // 200 ms of 16 kHz mono PCM16
const ws = new WebSocket(`ws://${HOST}/stream?meeting=${meeting}`);

ws.on("open", () => {
  ws.send(JSON.stringify({ type: "start", lang: "en" }));
  setTimeout(() => ws.send(JSON.stringify({ type: "highlight", t: 3000 })), 3000);
  let i = 0;
  let seq = 0;
  const iv = setInterval(() => {
    if (i >= pcm.length) {
      clearInterval(iv);
      setTimeout(() => ws.send(JSON.stringify({ type: "stop" })), 1000);
      return;
    }
    const frame = Buffer.alloc(5 + FRAME);
    frame[0] = 0;
    frame.writeUInt32LE(seq++, 1);
    pcm.copy(frame, 5, i, i + FRAME);
    ws.send(frame);
    i += FRAME;
  }, 200);
});

ws.on("message", async (d) => {
  const m = JSON.parse(d.toString());
  if (m.type === "seg") {
    console.log(`${m.final ? "F" : "."} [${m.t}] ${m.speaker}: ${m.text}`);
  } else if (m.type === "notes_ready") {
    const r = await fetch(`http://${HOST}/api/notes/${m.slug}`);
    console.log(JSON.stringify(await r.json(), null, 2));
    process.exit(0);
  } else {
    console.log(m);
  }
});
ws.on("error", (e) => {
  console.error(e.message);
  process.exit(1);
});