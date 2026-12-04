'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Notes } from '@/lib/types';
import { cleanNotes } from '@/lib/notes';
import { mmss } from '@/lib/format';
import Transcript, { type Line } from './Transcript';

type State = 'loading' | 'missing' | 'error';

export default function NotesView({ slug }: { slug: string }) {
  const [notes, setNotes] = useState<Notes | null>(null);
  const [state, setState] = useState<State>('loading');
  const [flash, setFlash] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>();

  const load = useCallback(async () => {
    setState('loading');
    try {
      const r = await fetch(`/api/notes/${encodeURIComponent(slug)}`, { cache: 'no-store' });
      if (r.status === 404) return setState('missing');
      if (!r.ok) throw new Error(String(r.status));
      const data = cleanNotes(await r.json());
      setNotes(data);
      document.title = `${data.title} · Vinxa`;
    } catch {
      setState('error');
    }
  }, [slug]);

  useEffect(() => {
    void load();
    return () => clearTimeout(flashTimer.current);
  }, [load]);

  const lines: Line[] = useMemo(
    () => (notes?.segments ?? []).map((s, i) => ({ id: String(i), speaker: s.speaker, t: s.t, text: s.text, final: true })),
    [notes],
  );

  if (!notes) {
    if (state === 'error')
      return (
        <div>
          <p className="muted">Could not load the notes.</p>
          <button onClick={() => void load()}>Try again</button>
        </div>
      );
    return <p className="muted">{state === 'missing' ? 'Notes not found.' : 'Loading notes…'}</p>;
  }

  const jump = (ms: number) => {
    let idx = 0;
    notes.segments.forEach((s, i) => {
      if (s.t <= ms) idx = i;
    });
    const key = String(idx);
    document.getElementById(`line-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setFlash(key);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 1500);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <article className="notes">
      <header className="row between">
        <div>
          <h1>{notes.title}</h1>
          {notes.createdAt && <p className="muted">{new Date(notes.createdAt).toLocaleString()}</p>}
        </div>
        <button onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
      </header>

      <section>
        <h2>Summary</h2>
        <p>{notes.summary || <span className="muted">No summary.</span>}</p>
      </section>

      <section>
        <h2>Decisions</h2>
        {notes.decisions.length === 0 ? (
          <p className="muted">None.</p>
        ) : (
          <ul>
            {notes.decisions.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2>Action items</h2>
        {notes.actions.length === 0 ? (
          <p className="muted">None.</p>
        ) : (
          <div className="scroll-x">
            <table>
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Owner</th>
                  <th>Due</th>
                  <th>At</th>
                </tr>
              </thead>
              <tbody>
                {notes.actions.map((a, i) => (
                  <tr key={i}>
                    <td>{a.task}</td>
                    <td>{a.owner ?? '—'}</td>
                    <td>{a.due ?? '—'}</td>
                    <td>
                      <button className="link" onClick={() => jump(a.t)}>
                        {mmss(a.t)}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2>Highlights</h2>
        {notes.highlights.length === 0 ? (
          <p className="muted">None.</p>
        ) : (
          <div className="chips">
            {notes.highlights.map((h, i) => (
              <button key={i} className="chip" onClick={() => jump(h)}>
                {mmss(h)}
              </button>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2>Transcript</h2>
        <Transcript lines={lines} flash={flash} />
      </section>
    </article>
  );
}
