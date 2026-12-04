import type { Notes } from './types';

const s = (v: unknown) => (typeof v === 'string' ? v : '');
const sn = (v: unknown) => (typeof v === 'string' && v ? v : null);
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0);

/** The API response is rendered as-is by React, so make sure every field has the right type. */
export function cleanNotes(raw: unknown): Notes {
  const r = (raw ?? {}) as Record<string, any>;
  const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
  return {
    title: s(r.title) || 'Meeting',
    createdAt: s(r.createdAt),
    summary: s(r.summary),
    decisions: arr(r.decisions).map(s).filter(Boolean),
    actions: arr(r.actions)
      .map((a) => ({ task: s(a?.task), owner: sn(a?.owner), due: sn(a?.due), t: n(a?.t) }))
      .filter((a) => a.task),
    highlights: arr(r.highlights).map(n),
    segments: arr(r.segments).map((g) => ({ speaker: s(g?.speaker), t: n(g?.t), text: s(g?.text) })),
  };
}
