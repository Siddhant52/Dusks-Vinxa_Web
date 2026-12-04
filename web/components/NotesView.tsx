'use client';
import { useEffect, useState } from 'react';
import type { Notes } from '@/lib/types';
import { mmss } from '@/lib/format';
import Transcript, { type Line } from './Transcript';

type State = 'loading' | 'processing' | 'missing' | 'error';

export default function NotesView({ slug }: { slug: string }) {
  const [notes, setNotes] = useState<Notes | null>(null);
  const [state, setState] = useState<State>('loading');
  const [flash, setFlash] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const r = await fetch(`/api/notes/${encodeURIComponent(slug)}`, { cache: 'no-store' });
        if (!alive) return;
        if (r.status === 202) {
          setState('processing');
          timer = setTimeout(load, 2000);
          return;
        }
        if (r.status === 404) {
          setState('missing');
          return;
        }
        if (!r.ok) throw new Error(String(r.status));
        const data = (await r.json()) as Notes;
        if (alive) setNotes(data);
      } catch {
        if (alive) setState('error');
      }
    };
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [slug]);

  if (!notes) {
    const msg: Record<State, string> = {
      loading: 'Loading notes…',
      processing: 'Generating notes…',
      missing: 'Notes not found.',
      error: 'Could not load notes.',
    };
    return <p className="muted">{msg[state]}</p>;
  }

  const lines: Line[] = notes.segments.map((s, i) => ({
    key: String(i),
    speaker: s.speaker,
    t: s.t,
    text: s.text,
    final: true,
  }));

  const jump = (ms: number) => {
    let idx = 0;
    notes.segments.forEach((s, i) => {
      if (s.t <= ms) idx = i;
    });
    const key = String(idx);
    document.getElementById(`line-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setFlash(key);
    setTimeout(() => setFlash(null), 1500);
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
          <p className="muted">{new Date(notes.createdAt).toLocaleString()}</p>
        </div>
        <button onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
      </header>

      <section>
        <h2>Summary</h2>
        <p>{notes.summary}</p>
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