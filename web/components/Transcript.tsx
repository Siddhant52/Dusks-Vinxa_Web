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
  emptyMessage = 'Your transcript will appear here once recording begins.',
}: {
  lines: Line[];
  follow?: boolean;
  flash?: string | null;
  emptyMessage?: string;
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
    <div
      ref={box}
      onScroll={onScroll}
      className={follow ? 'transcript live' : 'transcript'}
      aria-live={follow ? 'polite' : undefined}
      aria-relevant={follow ? 'additions text' : undefined}
    >
      {lines.length === 0 && (
        <div className="transcript-empty">
          <strong>Nothing here yet</strong>
          <span>{emptyMessage}</span>
        </div>
      )}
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