'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { startCapture, NoTabAudioError, CaptureError, type Capture, type Source } from '@/lib/capture';
import { VinxaSocket, type ConnState } from '@/lib/ws-client';
import type { Seg } from '@/lib/types';
import Transcript from './Transcript';

type Phase = 'idle' | 'starting' | 'recording' | 'finishing' | 'stalled';

const LANGS: [string, string][] = [
  ['en', 'English'],
  ['hi', 'Hindi'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['pt', 'Portuguese'],
  ['ja', 'Japanese'],
];
const SILENCE_RMS = 0.003; // about -50 dBFS
const SILENCE_MS = 8000;
const FINISH_TIMEOUT_MS = 90_000;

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

function newMeetingId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** RMS (0..1) of one wire frame: [channel][uint32 seq][pcm16 LE]. */
function frameRms(frame: ArrayBuffer): number {
  const v = new DataView(frame);
  const n = (frame.byteLength - 5) >> 1;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const x = v.getInt16(5 + i * 2, true) / 32768;
    sum += x * x;
  }
  return Math.sqrt(sum / Math.max(1, n));
}

const meterPct = (rms: number) =>
  rms <= 0 ? 0 : Math.max(0, Math.min(100, ((20 * Math.log10(rms) + 60) / 60) * 100));

function Meter({ label, level }: { label: string; level: number }) {
  return (
    <div className="meter-row">
      <span className="meter-label">{label}</span>
      <div className="meter" role="img" aria-label={`${label} input level`}>
        <div className="meter-fill" style={{ width: `${meterPct(level)}%` }} />
      </div>
    </div>
  );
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
  const [demo, setDemo] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [tabLevel, setTabLevel] = useState(0);
  const [silent, setSilent] = useState(false);

  const cap = useRef<Capture | null>(null);
  const sock = useRef<VinxaSocket | null>(null);
  const lastLoud = useRef(0);

  const teardown = useCallback(() => {
    cap.current?.stop();
    cap.current = null;
    sock.current?.close();
    sock.current = null;
  }, []);

  useEffect(() => teardown, [teardown]);

  // Warn before the page is closed while a recording is in progress.
  useEffect(() => {
    if (phase === 'idle' || phase === 'starting') return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [phase]);

  // Don't wait forever for notes.
  useEffect(() => {
    if (phase !== 'finishing') return;
    const t = setTimeout(() => {
      setError('Generating the notes is taking too long.');
      setPhase('stalled');
    }, FINISH_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [phase]);

  const onFrame = (s: VinxaSocket) => (frame: ArrayBuffer) => {
    s.sendAudio(frame);
    const ch = new DataView(frame).getUint8(0);
    const rms = frameRms(frame);
    if (ch === 0) {
      setMicLevel(rms);
      const now = performance.now();
      if (rms > SILENCE_RMS) {
        lastLoud.current = now;
        setSilent(false);
      } else if (now - lastLoud.current > SILENCE_MS) {
        setSilent(true);
      }
    } else {
      setTabLevel(rms);
    }
  };

  const start = async () => {
    setError(null);
    setTabHelp(false);
    setSegs([]);
    setMarks(0);
    setDemo(false);
    setSilent(false);
    setMicLevel(0);
    setTabLevel(0);
    setPhase('starting');
    lastLoud.current = performance.now();

    const s = new VinxaSocket(newMeetingId(), lang, {
      onSeg: (seg) => setSegs((l) => upsert(l, seg)),
      onNotesReady: (slug) => {
        teardown();
        router.push(`/n/${slug}`);
      },
      onError: (msg) => {
        setError(msg);
        setPhase((p) => (p === 'finishing' ? 'stalled' : p));
      },
      onState: setConn,
      onHello: (mode) => setDemo(mode === 'demo'),
    });
    sock.current = s;

    try {
      cap.current = await startCapture(
        source,
        onFrame(s),
        () => setError('Tab sharing ended. Still recording the microphone only.'),
        () => setError('The microphone was disconnected. Stop and start again after reconnecting it.'),
      );
      s.connect();
      setPhase('recording');
    } catch (e) {
      teardown();
      setPhase('idle');
      if (e instanceof NoTabAudioError) setTabHelp(true);
      else setError(e instanceof CaptureError || e instanceof Error ? e.message : 'Could not start capture');
    }
  };

  const stop = () => {
    cap.current?.stop();
    cap.current = null;
    setPhase('finishing');
    setMicLevel(0);
    setTabLevel(0);
    sock.current?.stop();
  };

  const retry = () => {
    setError(null);
    setPhase('finishing');
    sock.current?.stop();
  };

  const mark = () => {
    sock.current?.highlight();
    setMarks((n) => n + 1);
  };

  const active = phase === 'recording';
  const lines = useMemo(() => segs, [segs]);

  return (
    <div className="recorder">
      <h1>Vinxa</h1>

      {demo && (
        <div className="notice" role="status">
          <strong>Demo server.</strong> The transcript below is scripted and your audio is not transcribed.
          Start the real server (<code>npm start</code> in the repo root) to transcribe real speech.
        </div>
      )}

      <fieldset className="toggle" disabled={phase !== 'idle'}>
        <legend>Audio source</legend>
        <label>
          <input type="radio" name="src" checked={source === 'mic'} onChange={() => setSource('mic')} />
          Mic
        </label>
        <label>
          <input type="radio" name="src" checked={source === 'mic+tab'} onChange={() => setSource('mic+tab')} />
          Mic + Tab
        </label>
        <label>
          Language
          <select value={lang} onChange={(e) => setLang(e.target.value)}>
            {LANGS.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </fieldset>

      {source === 'mic+tab' && phase === 'idle' && (
        <p className="muted small">Use headphones: otherwise the microphone also picks up the other side and it is transcribed twice.</p>
      )}

      <div className="row">
        {phase === 'idle' || phase === 'starting' ? (
          <button className="primary" onClick={start} disabled={phase === 'starting'}>
            {phase === 'starting' ? 'Starting…' : 'Start'}
          </button>
        ) : phase === 'stalled' ? (
          <button className="primary" onClick={retry}>
            Retry
          </button>
        ) : (
          <button className="danger" onClick={stop} disabled={phase === 'finishing'}>
            {phase === 'finishing' ? 'Generating notes…' : 'Stop'}
          </button>
        )}
        <button onClick={mark} disabled={!active}>
          Highlight{marks > 0 ? ` (${marks})` : ''}
        </button>
        <span className={`conn ${conn}`}>{conn}</span>
      </div>

      {active && (
        <div className="meters">
          <Meter label="Mic" level={micLevel} />
          {source === 'mic+tab' && <Meter label="Tab" level={tabLevel} />}
        </div>
      )}

      {active && silent && (
        <div className="notice" role="status">
          <strong>No sound from the microphone.</strong> Check that the right microphone is selected, not muted, and
          that the browser has permission to use it.
        </div>
      )}
      {tabHelp && (
        <div className="notice" role="alert">
          <strong>No tab audio received.</strong> In the share dialog pick a Chrome Tab (not a window or screen) and
          tick <em>Share tab audio</em> at the bottom-left, then press Start again.
        </div>
      )}
      {error && (
        <div className="notice err" role="alert">
          {error}
        </div>
      )}

      <Transcript lines={lines} follow />
    </div>
  );
}
