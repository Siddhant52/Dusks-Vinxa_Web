export interface Seg {
  type?: 'seg';
  id: string;
  speaker: string;
  t: number;
  text: string;
  final: boolean;
}

export type ServerMsg =
  | (Seg & { type: 'seg' })
  | { type: 'hello'; mode: 'live' | 'demo'; stt: boolean }
  | { type: 'notes_ready'; slug: string }
  | { type: 'error'; msg: string };

export interface ActionItem {
  task: string;
  owner: string | null;
  due: string | null;
  t: number;
}

export interface NoteSegment {
  speaker: string;
  t: number;
  text: string;
}

export interface Notes {
  title: string;
  createdAt: string;
  summary: string;
  decisions: string[];
  actions: ActionItem[];
  highlights: number[];
  segments: NoteSegment[];
}
