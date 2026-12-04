export type Seg = { id: string; speaker: string; t: number; text: string; final: boolean };
export type Action = { task: string; owner: string | null; due: string | null; t: number };
export type Notes = { title: string; summary: string; decisions: string[]; actions: Action[] };

export type SttEvents = { onSeg: (s: Seg) => void; onError: (msg: string) => void };
export interface SttStream {
  send(pcm: Buffer, seq: number): void;
  finish(): Promise<void>;
}
export interface SttProvider {
  open(
    o: { channel: 0 | 1; lang: string; offsetMs: number; diarize: boolean },
    ev: SttEvents
  ): SttStream;
}