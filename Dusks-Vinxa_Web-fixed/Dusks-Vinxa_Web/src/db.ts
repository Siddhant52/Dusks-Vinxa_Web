import Database from "better-sqlite3";
import type { Notes } from "./types";

export const db = new Database(process.env.DATABASE_URL ?? "vinxa.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS meetings(
  id TEXT PRIMARY KEY, slug TEXT UNIQUE, created_at INTEGER NOT NULL, lang TEXT,
  title TEXT, summary TEXT, decisions TEXT, actions TEXT);
CREATE TABLE IF NOT EXISTS segments(
  meeting_id TEXT, seg_id TEXT, speaker TEXT, t INTEGER, text TEXT,
  PRIMARY KEY(meeting_id, seg_id));
CREATE TABLE IF NOT EXISTS highlights(meeting_id TEXT, t INTEGER);
CREATE INDEX IF NOT EXISTS idx_hl ON highlights(meeting_id);
`);

const q = {
  upsertMeeting: db.prepare(
    "INSERT INTO meetings(id, created_at, lang) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET lang=excluded.lang"
  ),
  getMeeting: db.prepare("SELECT * FROM meetings WHERE id=?"),
  addSeg: db.prepare(
    "INSERT OR REPLACE INTO segments(meeting_id, seg_id, speaker, t, text) VALUES(?,?,?,?,?)"
  ),
  addHl: db.prepare("INSERT INTO highlights(meeting_id, t) VALUES(?,?)"),
  segs: db.prepare("SELECT speaker, t, text FROM segments WHERE meeting_id=? ORDER BY t"),
  hls: db.prepare("SELECT t FROM highlights WHERE meeting_id=? ORDER BY t"),
  saveNotes: db.prepare(
    "UPDATE meetings SET slug=?, title=?, summary=?, decisions=?, actions=? WHERE id=?"
  ),
  bySlug: db.prepare("SELECT * FROM meetings WHERE slug=?"),
};

export const upsertMeeting = (id: string, lang: string) => q.upsertMeeting.run(id, Date.now(), lang);
export const getMeeting = (id: string) => q.getMeeting.get(id) as any;
export const addSegment = (mid: string, segId: string, speaker: string, t: number, text: string) =>
  q.addSeg.run(mid, segId, speaker, t, text);
export const addHighlight = (mid: string, t: number) => q.addHl.run(mid, t);
export const getSegments = (mid: string) =>
  q.segs.all(mid) as { speaker: string; t: number; text: string }[];

export function saveNotes(id: string, slug: string, n: Notes) {
  q.saveNotes.run(slug, n.title, n.summary, JSON.stringify(n.decisions), JSON.stringify(n.actions), id);
}

export function getNotesBySlug(slug: string) {
  const m = q.bySlug.get(slug) as any;
  if (!m) return null;
  return {
    title: m.title as string,
    createdAt: new Date(m.created_at).toISOString(),
    summary: m.summary as string,
    decisions: JSON.parse(m.decisions) as string[],
    actions: JSON.parse(m.actions) as Notes["actions"],
    highlights: (q.hls.all(m.id) as { t: number }[]).map((r) => r.t),
    segments: q.segs.all(m.id) as { speaker: string; t: number; text: string }[],
  };
}