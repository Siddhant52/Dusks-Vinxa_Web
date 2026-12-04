import WebSocket from "ws";
import { FRAME_MS, type SttProvider, type SttStream, type SttEvents } from "./types";

const STT_URL = () => process.env.STT_URL ?? "wss://api.deepgram.com/v1/listen";
const MAX_QUEUE = 150; // frames buffered while (re)connecting = 30 s

type Frame = { pcm: Buffer; seq: number };

class DeepgramStream implements SttStream {
  private ws: WebSocket | null = null;
  private queue: Frame[] = [];
  private closing = false;
  private retry = 0;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private keepAlive: NodeJS.Timeout | undefined;
  private reported = false;

  // Time base of the *current* Deepgram connection: the audio timestamp (ms) of the first
  // frame sent on it. Deepgram's `start` is relative to the connection, so t = base + start.
  private base = 0;
  private needBase = true;

  // Utterance assembly: Deepgram "is_final" chunks are joined until speech_final.
  private acc = "";
  private accStart = 0;
  private accSp = 0;
  private n = 0;

  constructor(
    private o: { channel: 0 | 1; lang: string; diarize: boolean },
    private ev: SttEvents
  ) {
    this.connect();
  }

  private connect() {
    const q = new URLSearchParams({
      model: process.env.STT_MODEL ?? "nova-3",
      encoding: "linear16",
      sample_rate: "16000",
      channels: "1",
      interim_results: "true",
      punctuate: "true",
      smart_format: "true",
      endpointing: "400",
      utterance_end_ms: "1500",
      language: this.o.lang,
      diarize: String(this.o.diarize),
    });
    const ws = new WebSocket(`${STT_URL()}?${q}`, {
      headers: { Authorization: `Token ${process.env.STT_API_KEY ?? ""}` },
    });
    this.ws = ws;
    this.needBase = true;

    ws.on("open", () => {
      this.retry = 0;
      this.reported = false;
      this.keepAlive = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "KeepAlive" }));
      }, 8000);
      for (const f of this.queue.splice(0)) this.tx(ws, f);
    });
    ws.on("message", (raw) => this.onMessage(raw.toString()));
    ws.on("unexpected-response", (_req, res) => {
      this.report(`stt ch${this.o.channel}: server answered HTTP ${res.statusCode} (check STT_API_KEY)`);
    });
    ws.on("error", (e) => this.report(`stt ch${this.o.channel}: ${e.message}`));
    ws.on("close", () => {
      clearInterval(this.keepAlive);
      if (this.ws === ws) this.ws = null;
      this.flush(); // never lose a half-built utterance
      if (this.closing) return;
      const delay = Math.min(500 * 2 ** this.retry++, 8000);
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    });
  }

  private report(msg: string) {
    if (this.reported) return; // once per outage, not once per retry
    this.reported = true;
    this.ev.onError(msg);
  }

  private tx(ws: WebSocket, f: Frame) {
    if (this.needBase) {
      this.base = f.seq * FRAME_MS;
      this.needBase = false;
    }
    ws.send(f.pcm);
  }

  send(pcm: Buffer, seq: number) {
    const f = { pcm, seq };
    if (this.ws?.readyState === WebSocket.OPEN) this.tx(this.ws, f);
    else {
      this.queue.push(f);
      if (this.queue.length > MAX_QUEUE) {
        this.queue.shift();
        this.needBase = true; // we dropped audio: timeline restarts at the oldest kept frame
      }
    }
  }

  rebase() {
    this.needBase = true;
  }

  private speakerOf(alt: any): number {
    if (!this.o.diarize || !Array.isArray(alt?.words)) return 0;
    const votes = new Map<number, number>();
    for (const w of alt.words) votes.set(w.speaker ?? 0, (votes.get(w.speaker ?? 0) ?? 0) + 1);
    let best = 0, max = -1;
    for (const [s, c] of votes) if (c > max) (best = s), (max = c);
    return best;
  }

  private label(sp: number) {
    if (this.o.channel === 0) return "You";
    return sp === 0 ? "Remote" : `Speaker ${sp + 1}`;
  }

  private emit(final: boolean, text: string, t: number, sp: number) {
    this.ev.onSeg({ id: `c${this.o.channel}-${this.n}`, speaker: this.label(sp), t, text, final });
  }

  private flush() {
    if (!this.acc) return;
    this.emit(true, this.acc, this.accStart, this.accSp);
    this.acc = "";
    this.n++;
  }

  private onMessage(raw: string) {
    let m: any;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (m.type === "UtteranceEnd") return this.flush();
    if (m.type !== "Results") return;
    const alt = m.channel?.alternatives?.[0];
    const text = String(alt?.transcript ?? "").trim();
    const start = this.base + Math.round((m.start ?? 0) * 1000);
    const sp = this.speakerOf(alt);

    if (m.is_final) {
      if (text) {
        if (this.acc && sp !== this.accSp) this.flush(); // speaker changed mid-utterance
        if (!this.acc) {
          this.accStart = start;
          this.accSp = sp;
        }
        this.acc += (this.acc ? " " : "") + text;
      }
      if (m.speech_final) this.flush();
      else if (this.acc) this.emit(false, this.acc, this.accStart, this.accSp);
    } else if (text) {
      const prefix = this.acc ? this.acc + " " : "";
      this.emit(false, prefix + text, this.acc ? this.accStart : start, this.acc ? this.accSp : sp);
    }
  }

  finish(): Promise<void> {
    this.closing = true;
    clearTimeout(this.reconnectTimer);
    // Audio still queued (slow connect / between retries) must be delivered before we close.
    if (!this.ws && this.queue.length) this.connect();
    const ws = this.ws;
    return new Promise<void>((res) => {
      const done = () => {
        clearInterval(this.keepAlive);
        this.flush();
        res();
      };
      if (!ws || ws.readyState === WebSocket.CLOSED) return done();
      const hard = setTimeout(() => ws.terminate(), 9000);
      ws.once("close", () => {
        clearTimeout(hard);
        done();
      });
      const closeStream = () => ws.send(JSON.stringify({ type: "CloseStream" }));
      if (ws.readyState === WebSocket.OPEN) closeStream();
      else if (ws.readyState === WebSocket.CONNECTING) ws.once("open", closeStream); // after the queue flush
      else ws.terminate();
    });
  }
}

export class DeepgramStt implements SttProvider {
  open(o: { channel: 0 | 1; lang: string; diarize: boolean }, ev: SttEvents): SttStream {
    return new DeepgramStream(o, ev);
  }
}
