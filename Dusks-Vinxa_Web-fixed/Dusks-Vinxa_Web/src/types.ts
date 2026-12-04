export type Seg = { id: string; speaker: string; t: number; text: string; final: boolean };
export type Action = { task: string; owner: string | null; due: string | null; t: number };
export type Notes = { title: string; summary: string; decisions: string[]; actions: Action[] };

// Audio protocol (browser -> server), one binary WebSocket message per 200 ms frame:
//   byte 0      channel: 0 = microphone, 1 = tab/remote audio
//   bytes 1..4  uint32 little-endian frame sequence number (per channel, starts at 0)
//   bytes 5..   3200 samples of 16 kHz mono PCM16 little-endian (6400 bytes)
// Timeline: t (ms) = seq * FRAME_MS. Transcript times and highlight times share this clock.
export const FRAME_MS = 200;
export const HEADER_BYTES = 5;
export const FRAME_PCM_BYTES = 6400;

export type SttEvents = { onSeg: (s: Seg) => void; onError: (msg: string) => void };
export interface SttStream {
  send(pcm: Buffer, seq: number): void;
  /** Next frame passed to send() is not contiguous with the previous one. */
  rebase(): void;
  finish(): Promise<void>;
}
export interface SttProvider {
  open(o: { channel: 0 | 1; lang: string; diarize: boolean }, ev: SttEvents): SttStream;
}
