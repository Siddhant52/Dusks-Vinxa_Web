import { RingBuffer } from './ring-buffer';
import type { Seg, ServerMsg } from './types';

const FRAME_MS = 200; // must match src/types.ts
const RING_FRAMES = 300; // ~60 s of mic audio (~30 s per channel with tab audio) kept for replay after a drop

export type ConnState = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface Handlers {
  onSeg(seg: Seg): void;
  onNotesReady(slug: string): void;
  onError(msg: string): void;
  onState(state: ConnState): void;
  onHello(mode: 'live' | 'demo', stt: boolean): void;
}

function wsBase(): string {
  const env = process.env.NEXT_PUBLIC_WS_URL;
  if (env) return env.replace(/\/$/, '');
  const { protocol, host, hostname } = window.location;
  // Production behind a reverse proxy: same host over wss. Local dev: the server on :8080.
  return protocol === 'https:' ? `wss://${host}` : `ws://${hostname}:8080`;
}

export class VinxaSocket {
  private ws: WebSocket | null = null;
  private ring = new RingBuffer<ArrayBuffer>(RING_FRAMES);
  private pending: string[] = [];
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private done = false;
  private stopping = false;
  private headMs = 0; // position of the newest mic frame on the audio timeline

  constructor(
    private meetingId: string,
    private lang: string,
    private h: Handlers,
  ) {}

  connect(): void {
    this.open();
  }

  /** frame = [channel][uint32 seq][pcm]. The server de-duplicates by seq, so replays are safe. */
  sendAudio(frame: ArrayBuffer): void {
    const v = new DataView(frame);
    if (v.getUint8(0) === 0) this.headMs = (v.getUint32(1, true) + 1) * FRAME_MS;
    this.ring.push(frame);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(frame);
  }

  /** Marks "now" on the same audio timeline the transcript uses. */
  highlight(): void {
    this.sendJson({ type: 'highlight', t: this.headMs });
  }

  stop(): void {
    this.stopping = true;
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'stop' }));
    // otherwise onopen sends it; the server treats repeated stops as idempotent
  }

  close(): void {
    this.done = true;
    clearTimeout(this.timer);
    this.ws?.close();
    this.ws = null;
    this.h.onState('closed');
  }

  private sendJson(o: object): void {
    const s = JSON.stringify(o);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(s);
    else this.pending.push(s);
  }

  private open(): void {
    if (this.done) return;
    this.h.onState(this.attempt === 0 ? 'connecting' : 'reconnecting');
    const ws = new WebSocket(`${wsBase()}/stream?meeting=${encodeURIComponent(this.meetingId)}`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      ws.send(JSON.stringify({ type: 'start', lang: this.lang }));
      for (const f of this.ring.snapshot()) ws.send(f);
      for (const m of this.pending) ws.send(m);
      this.pending = [];
      if (this.stopping) ws.send(JSON.stringify({ type: 'stop' }));
      this.h.onState('open');
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      let m: ServerMsg;
      try {
        m = JSON.parse(ev.data) as ServerMsg;
      } catch {
        return;
      }
      if (m.type === 'seg') this.h.onSeg(m);
      else if (m.type === 'hello') this.h.onHello(m.mode, m.stt);
      else if (m.type === 'notes_ready') this.h.onNotesReady(m.slug);
      else if (m.type === 'error') this.h.onError(m.msg);
    };

    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.done) return;
      if (ev.code === 1008 || ev.code === 1000) {
        this.done = true;
        this.h.onState('closed');
        this.h.onError(
          ev.code === 1000
            ? 'This recording was opened in another tab.'
            : 'The server rejected this recording.',
        );
        return;
      }
      this.h.onState('reconnecting');
      const delay = Math.min(500 * 2 ** this.attempt, 5000);
      this.attempt += 1;
      this.timer = setTimeout(() => this.open(), delay);
    };

    ws.onerror = () => {
      /* onclose handles retry */
    };
  }
}
