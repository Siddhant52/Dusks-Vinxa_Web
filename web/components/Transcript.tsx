'use client';
import { useEffect, useRef } from 'react';
import { mmss } from '@/lib/format';

export interface Line {
  key: string;
  speaker: string;
  t: number;
  text: string;
  final: boolean;
}

export default function Transcript({
  lines,
  follow = false,
  flash = null,
}: {
  lines: Line[];
  follow?: boolean;
  flash?: string | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = box.current;
    if (follow && el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines, follow]);

  const onScroll = () => {
    const el = box.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };

  return (
    <div ref={box} onScroll={onScroll} className={follow ? 'transcript live' : 'transcript'}>
      {lines.length === 0 && <p className="muted">Transcript will appear here.</p>}
      {lines.map((l) => (
        <div
          key={l.key}
          id={`line-${l.key}`}
          className={`line${l.final ? '' : ' interim'}${flash === l.key ? ' flash' : ''}`}
        >
          <span className="who">{l.speaker}</span>
          <span className="ts">{mmss(l.t)}</span>
          <span className="txt">{l.text}</span>
        </div>
      ))}
    </div>
  );
}