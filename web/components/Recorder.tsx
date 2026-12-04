'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { startCapture, NoTabAudioError, type Capture, type Source } from '@/lib/capture';
import { VinxaSocket, type ConnState } from '@/lib/ws-client';
import type { Seg } from '@/lib/types';
import Transcript, { type Line } from './Transcript';

type Phase = 'idle' | 'starting' | 'recording' | 'finishing';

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

export default function Recorder() {
  const router = useRouter();
  const [source, setSource] = useState<Source>('mic');
  const [phase, setPhase] = useState<Phase>('idle');
  const [conn, setConn] = useState<ConnState>('closed');
  const [segs, setSegs] = useState<Seg[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tabHelp, setTabHelp] = useState(false);
  const [marks, setMarks] = useState(0);

  const cap = useRef<Capture | null>(null);
  const sock = useRef<VinxaSocket | null>(null);
  const t0 = useRef<number | null>(null);

  const teardown = useCallback(() => {
    cap.current?.stop();
    cap.current = null;
    sock.current?.close();
    sock.current = null;
  }, []);

  useEffect(() => teardown, [teardown]);

  const start = async () => {
    setError(null);
    setTabHelp(false);
    setSegs([]);
    setMarks(0);
    setPhase('starting');
    t0.current = null;

    const s = new VinxaSocket(crypto.randomUUID(), 'en', {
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
        () => setError('Tab sharing ended. Still recording the mic only.'),
      );
      s.connect();
      setPhase('recording');
    } catch (e) {
      teardown();
      setPhase('idle');
      if (e instanceof NoTabAudioError) setTabHelp(true);
      else setError(e instanceof Error ? e.message : 'Could not start capture');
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

  return (
    <div className="recorder">
      <h1>Vinxa</h1>

      <fieldset className="toggle" disabled={phase !== 'idle'}>
        <legend>Audio source</legend>
        <label>
          <input type="radio" name="src" checked={source === 'mic'} onChange={() => setSource('mic')} />
          Mic
        </label>
        <label>
          <input
            type="radio"
            name="src"
            checked={source === 'mic+tab'}
            onChange={() => setSource('mic+tab')}
          />
          Mic + Tab
        </label>
      </fieldset>

      <div className="row">
        {phase === 'idle' || phase === 'starting' ? (
          <button className="primary" onClick={start} disabled={phase === 'starting'}>
            {phase === 'starting' ? 'Starting…' : 'Start'}
          </button>
        ) : (
          <button className="danger" onClick={stop} disabled={phase === 'finishing'}>
            {phase === 'finishing' ? 'Generating notes…' : 'Stop'}
          </button>
        )}
        <button onClick={mark} disabled={phase !== 'recording'}>
          Highlight{marks > 0 ? ` (${marks})` : ''}
        </button>
        <span className={`conn ${conn}`}>{conn}</span>
      </div>

      {tabHelp && (
        <div className="notice">
          <strong>No tab audio received.</strong> In the share dialog pick a Chrome Tab (not a window or
          screen) and tick <em>Share tab audio</em> at the bottom-left, then press Start again.
        </div>
      )}
      {error && <div className="notice err">{error}</div>}

      <Transcript lines={lines} follow />
    </div>
  );
}