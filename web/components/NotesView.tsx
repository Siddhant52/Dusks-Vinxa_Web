'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Notes } from '@/lib/types';
import { mmss } from '@/lib/format';
import Transcript, { type Line } from './Transcript';

type State = 'loading' | 'processing' | 'missing' | 'error';

function Brand() {
  return (
    <Link className="brand" href="/" aria-label="Vinxa home">
      <span className="brand-mark" aria-hidden="true">v</span>
      <span>vinxa</span>
    </Link>
  );
}

export default function NotesView({ slug }: { slug: string }) {
  const [notes, setNotes] = useState<Notes | null>(null);
  const [state, setState] = useState<State>('loading');
  const [flash, setFlash] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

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

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setCopyError(false);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopyError(true);
    }
  };

  if (!notes) {
    const messages: Record<State, string> = {
      loading: 'Loading your meeting notes…',
      processing: 'Finishing up your meeting notes…',
      missing: "We couldn't find notes for this link.",
      error: "We couldn't load these notes. Check your connection and try again.",
    };
    return (
      <div className="app-shell">
        <header className="topbar"><Brand /></header>
        <div className="loading-page" role="status" aria-live="polite">
          <p className="eyebrow">Meeting notes</p>
          <p>{messages[state]}</p>
          {(state === 'missing' || state === 'error') && <Link className="button secondary" href="/">Back to Vinxa</Link>}
        </div>
      </div>
    );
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

  return (
    <div className="app-shell">
      <header className="topbar">
        <Brand />
        <span className="topbar-note">Your meeting, made easy to revisit</span>
      </header>

      <article className="notes-page">
        <div className="notes-heading">
          <div>
            <p className="eyebrow">Meeting notes</p>
            <h1>{notes.title}</h1>
            <p className="muted">{new Date(notes.createdAt).toLocaleString()}</p>
          </div>
          <div className="notes-actions">
            <button className="secondary" onClick={copy}>{copied ? 'Link copied' : 'Copy link'}</button>
            <Link className="button primary" href="/">New recording</Link>
          </div>
        </div>
        {copyError && <p className="notice err" role="alert">Couldn't copy automatically. You can copy the page URL from your browser.</p>}

        <section className="notes-summary" aria-labelledby="summary-title">
          <p className="eyebrow">At a glance</p>
          <h2 id="summary-title">Summary</h2>
          <p>{notes.summary}</p>
        </section>

        <div className="notes-grid">
          <section className="notes-card" aria-labelledby="decisions-title">
            <h2 id="decisions-title">Decisions</h2>
            {notes.decisions.length === 0 ? (
              <p className="empty-note">No decisions captured.</p>
            ) : (
              <ul className="notes-list">
                {notes.decisions.map((decision, i) => <li key={i}>{decision}</li>)}
              </ul>
            )}
          </section>

          <section className="notes-card" aria-labelledby="actions-title">
            <h2 id="actions-title">Action items</h2>
            {notes.actions.length === 0 ? (
              <p className="empty-note">No action items captured.</p>
            ) : (
              <div className="table-scroll">
                <table className="actions-table">
                  <thead>
                    <tr><th>Task</th><th>Owner</th><th>Due</th><th>At</th></tr>
                  </thead>
                  <tbody>
                    {notes.actions.map((action, i) => (
                      <tr key={i}>
                        <td>{action.task}</td>
                        <td>{action.owner ?? '—'}</td>
                        <td>{action.due ?? '—'}</td>
                        <td><button className="link" onClick={() => jump(action.t)}>{mmss(action.t)}</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <section className="notes-card highlights-card" aria-labelledby="highlights-title">
          <h2 id="highlights-title">Highlights</h2>
          {notes.highlights.length === 0 ? (
            <p className="empty-note">No moments were highlighted.</p>
          ) : (
            <div className="chips">
              {notes.highlights.map((highlight, i) => (
                <button key={i} className="chip" onClick={() => jump(highlight)}>
                  Jump to {mmss(highlight)}
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="transcript-card" aria-labelledby="full-transcript-title">
          <div className="transcript-heading">
            <div>
              <p className="eyebrow">Conversation</p>
              <h2 id="full-transcript-title">Full transcript</h2>
            </div>
            <span className="transcript-count">{lines.length} {lines.length === 1 ? 'line' : 'lines'}</span>
          </div>
          <Transcript lines={lines} flash={flash} emptyMessage="No transcript was captured for this meeting." />
        </section>
      </article>
    </div>
  );
}
