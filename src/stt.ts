import WebSocket from "ws";
import type { SttProvider, SttStream, SttEvents } from "./types";

export class DeepgramStt implements SttProvider {
  open(
    o: { channel: 0 | 1; lang: string; offsetMs: number; diarize: boolean },
    ev: SttEvents
  ): SttStream {
    const q = new URLSearchParams({
      encoding: "linear16",
      sample_rate: "16000",
      channels: "1",
      interim_results: "true",
      punctuate: "true",
      smart_format: "true",
      endpointing: "300",
      language: o.lang,
      diarize: String(o.diarize),
    });
    const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${q}`, {
      headers: { Authorization: `Token ${process.env.STT_API_KEY ?? ""}` },
    });
    const queue: Buffer[] = [];
    let n = 0;
    const ka = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "KeepAlive" }));
    }, 8000);

    ws.on("open", () => queue.splice(0).forEach((b) => ws.send(b)));
    ws.on("error", (e) => ev.onError(`stt ch${o.channel}: ${e.message}`));
    ws.on("close", () => clearInterval(ka));
    ws.on("message", (raw) => {
      let m: any;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (m.type !== "Results") return;
      const alt = m.channel?.alternatives?.[0];
      const text = (alt?.transcript ?? "").trim();
      if (!text) return;
      const sp: number = o.diarize ? alt.words?.[0]?.speaker ?? 0 : 0;
      const speaker = o.channel === 0 ? "You" : sp === 0 ? "Remote" : `Speaker ${sp + 1}`;
      ev.onSeg({
        id: `c${o.channel}-${n}`,
        speaker,
        t: Math.round(o.offsetMs + (m.start ?? 0) * 1000),
        text,
        final: !!m.is_final,
      });
      if (m.is_final) n++;
    });

    return {
      send(pcm) {
        if (ws.readyState === WebSocket.OPEN) ws.send(pcm);
        else if (ws.readyState === WebSocket.CONNECTING) queue.push(pcm);
      },
      finish() {
        clearInterval(ka);
        return new Promise<void>((res) => {
          if (ws.readyState === WebSocket.CLOSED) return res();
          const t = setTimeout(() => {
            ws.terminate();
            res();
          }, 3000);
          ws.once("close", () => {
            clearTimeout(t);
            res();
          });
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "CloseStream" }));
          else ws.terminate();
        });
      },
    };
  }
}