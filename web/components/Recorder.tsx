'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { startCapture, NoTabAudioError, type Capture, type Source } from '@/lib/capture';
import { VinxaSocket, type ConnState } from '@/lib/ws-client';
import type { Seg } from '@/lib/types';
import Transcript, { type Line } from './Transcript';

type Phase = 'idle' | 'starting' | 'recording' | 'finishing';

const LANGUAGES: [string, string][] = [
  ['en', 'English'],
  ['hi', 'Hindi'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['pt', 'Portuguese'],
  ['ja', 'Japanese'],
];

function upsert(list: Seg[], s: Seg): Seg[] {
  const c = list.slice();
  const i = c.findIndex((x) => x.id === s.id);
  if (i >= 0) {
    c[i] = s;
    return c;
  }
  let k = c.length;
  while (k > 0 && c[k - 1].t > s.t) k--;
  c.splice(k, 0, s);
  return c;
}

function formatDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export default function Recorder() {
  const router = useRouter();
  const [source, setSource] = useState<Source>('mic');
  const [lang, setLang] = useState('en');
  const [phase, setPhase] = useState<Phase>('idle');
  const [conn, setConn] = useState<ConnState>('closed');
  const [segs, setSegs] = useState<Seg[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tabHelp, setTabHelp] = useState(false);
  const [marks, setMarks] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);

  const cap = useRef<Capture | null>(null);
  const sock = useRef<VinxaSocket | null>(null);
  const t0 = useRef<number | null>(null);
  const startedAt = useRef<number | null>(null);

  const teardown = useCallback(() => {
    cap.current?.stop();
    cap.current = null;
    sock.current?.close();
    sock.current = null;
  }, []);

  useEffect(() => teardown, [teardown]);

  useEffect(() => {
    if (phase !== 'recording' || startedAt.current === null) return;
    const update = () => setElapsedMs(performance.now() - (startedAt.current ?? performance.now()));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  const start = async () => {
    setError(null);
    setTabHelp(false);
    setSegs([]);
    setMarks(0);
    setElapsedMs(0);
    setPhase('starting');
    t0.current = null;
    startedAt.current = null;

    const s = new VinxaSocket(crypto.randomUUID(), lang, {
      onSeg: (seg) => setSegs((l) => upsert(l, seg)),
      onNotesReady: (slug) => {
        teardown();
        router.push(`/n/${slug}`);
      },
      onError: (msg) => setError(msg),
      onState: setConn,
    });
    sock.current = s;

    try {
      cap.current = await startCapture(
        source,
        (frame) => {
          if (t0.current === null) t0.current = performance.now();
          s.sendAudio(frame);
        },
        () => setError('Tab sharing ended. The microphone is still recording.'),
      );
      startedAt.current = performance.now();
      s.connect();
      setPhase('recording');
    } catch (e) {
      teardown();
      setPhase('idle');
      if (e instanceof NoTabAudioError) setTabHelp(true);
      else setError(e instanceof Error ? e.message : 'Could not start recording.');
    }
  };

  const stop = () => {
    cap.current?.stop();
    cap.current = null;
    setPhase('finishing');
    sock.current?.stop();
  };

  const mark = () => {
    if (t0.current === null) return;
    sock.current?.highlight(performance.now() - t0.current);
    setMarks((n) => n + 1);
  };

  const lines: Line[] = segs.map((s) => ({
    key: s.id,
    speaker: s.speaker,
    t: s.t,
    text: s.text,
    final: s.final,
  }));
  const finalCount = segs.filter((s) => s.final).length;
  const statusLabel = error
    ? 'Needs attention'
    : phase === 'starting'
      ? 'Getting ready'
      : phase === 'finishing'
        ? 'Saving notes'
        : phase === 'recording'
          ? conn === 'reconnecting'
            ? 'Reconnecting'
            : conn === 'open'
              ? 'Recording live'
              : 'Connecting'
          : 'Ready';
  const statusTone = error
    ? 'error'
    : phase === 'recording' && conn === 'open'
      ? 'live'
      : phase === 'recording' || phase === 'starting'
        ? 'connecting'
        : 'ready';

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Vinxa home">
          <span className="brand-mark" aria-hidden="true">v</span>
          <span>vinxa</span>
        </a>
        <span className="topbar-note">A calmer way to take meeting notes</span>
      </header>

      <section className="hero">
        <div>
          <p className="eyebrow">AI meeting assistant</p>
          <h1>Stay in the conversation.<br />We'll capture the details.</h1>
          <p className="hero-copy">Record your meeting and get a transcript, decisions, and action items in one place.</p>
        </div>
        <div className="hero-badge"><span className="hero-badge-dot" /> Live transcription</div>
      </section>

      <div className="recorder-grid">
        <section className="panel setup-panel" aria-labelledby="setup-title">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Your recording</p>
              <h2 id="setup-title">Set up audio</h2>
            </div>
          </div>

          <fieldset className="source-picker" disabled={phase !== 'idle'}>
            <legend>Choose what to record</legend>
            <label className={`source-option${source === 'mic' ? ' selected' : ''}`}>
              <input
                type="radio"
                name="src"
                checked={source === 'mic'}
                onChange={() => setSource('mic')}
              />
              <span className="source-copy">
                <strong>Microphone</strong>
                <small>Capture your voice</small>
              </span>
            </label>
            <label className={`source-option${source === 'mic+tab' ? ' selected' : ''}`}>
              <input
                type="radio"
                name="src"
                checked={source === 'mic+tab'}
                onChange={() => setSource('mic+tab')}
              />
              <span className="source-copy">
                <strong>Microphone + tab audio</strong>
                <small>Capture you and the meeting</small>
              </span>
            </label>
          </fieldset>

          <label className="select-field" htmlFor="meeting-language">
            <span className="field-label">Meeting language</span>
            <select
              id="meeting-language"
              value={lang}
              disabled={phase !== 'idle'}
              onChange={(e) => setLang(e.target.value)}
            >
              {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>

          <div className="control-actions">
            {phase === 'idle' || phase === 'starting' ? (
              <button className="primary" onClick={start} disabled={phase === 'starting'}>
                {phase === 'starting' ? 'Preparing…' : 'Start recording'}
              </button>
            ) : (
              <button className="danger" onClick={stop} disabled={phase === 'finishing'}>
                {phase === 'finishing' ? 'Saving notes…' : 'Stop recording'}
              </button>
            )}
            <button className="secondary" onClick={mark} disabled={phase !== 'recording'} title="Mark an important moment">
              Highlight{marks > 0 ? ` · ${marks}` : ''}
            </button>
          </div>

          <div className="recording-meta" aria-live="polite">
            <span className={`status-pill ${statusTone}`}>
              <span className="status-dot" />
              {statusLabel}
            </span>
            <span className="recording-time" aria-label="Recording duration">{formatDuration(elapsedMs)}</span>
          </div>

          {phase === 'recording' && (
            <p className="helper-text">Keep this page open while we listen. You can stop anytime.</p>
          )}
          {tabHelp && (
            <div className="notice" role="alert">
              <strong>No tab audio received.</strong> Choose a Chrome tab in the share dialog and enable
              <em> Share tab audio</em>, or switch to microphone only.
            </div>
          )}
          {error && <div className="notice err" role="alert">{error}</div>}
          {phase === 'idle' && !error && !tabHelp && (
            <p className="helper-text">Tip: use headphones when recording tab audio to avoid echo.</p>
          )}
        </section>

        <section className="panel transcript-panel" aria-labelledby="transcript-title">
          <div className="transcript-heading">
            <div>
              <p className="eyebrow">Live notes</p>
              <h2 id="transcript-title">Transcript</h2>
            </div>
            <span className="transcript-count">{finalCount} {finalCount === 1 ? 'line' : 'lines'}</span>
          </div>
          <Transcript lines={lines} follow />
        </section>
      </div>

      <footer className="app-footer">
        <span>Vinxa turns conversations into clear next steps.</span>
        <span>Need tab audio? Share a Chrome tab and enable "Share tab audio".</span>
      </footer>
    </div>
  );
}
