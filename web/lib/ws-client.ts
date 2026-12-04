import { RingBuffer } from './ring-buffer';
import type { Seg, ServerMsg } from './types';

const BASE = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:8787';
const RING_FRAMES = 25; // ~5 s at 200 ms per frame

export type ConnState = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface Handlers {
  onSeg(seg: Seg): void;
  onNotesReady(slug: string): void;
  onError(msg: string): void;
  onState(state: ConnState): void;
}

export class VinxaSocket {
  private ws: WebSocket | null = null;
  private ring = new RingBuffer<ArrayBuffer>(RING_FRAMES);
  private pending: string[] = [];
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private done = false;

  constructor(
    private meetingId: string,
    private lang: string,
    private h: Handlers,
  ) {}

  connect(): void {
    this.open();
  }

  sendAudio(frame: ArrayBuffer): void {
    this.ring.push(frame);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(frame);
  }

  highlight(t: number): void {
    this.sendJson({ type: 'highlight', t: Math.round(t) });
  }

  stop(): void {
    this.sendJson({ type: 'stop' });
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
    const ws = new WebSocket(`${BASE}/stream?meeting=${encodeURIComponent(this.meetingId)}`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      ws.send(JSON.stringify({ type: 'start', lang: this.lang }));
      for (const f of this.ring.snapshot()) ws.send(f);
      for (const m of this.pending) ws.send(m);
      this.pending = [];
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
      else if (m.type === 'notes_ready') this.h.onNotesReady(m.slug);
      else if (m.type === 'error') this.h.onError(m.msg);
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.done) return;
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