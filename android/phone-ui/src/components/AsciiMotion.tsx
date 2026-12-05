import React, { useEffect, useRef, useState } from 'react';

/** Frame counter that ticks while `active`. */
export function useTicker(intervalMs: number, active = true): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setTick((t) => t + 1), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs, active]);
  return tick;
}

const SPINNER = ['|', '/', '-', '\\'];
const MOON = ['(   )', '( . )', '( o )', '( O )', '( o )', '( . )'];

export function AsciiSpinner({ variant = 'line' }: { variant?: 'line' | 'moon' }) {
  const frames = variant === 'moon' ? MOON : SPINNER;
  const tick = useTicker(variant === 'moon' ? 150 : 110);
  return (
    <span className="font-mono whitespace-pre" aria-hidden="true">
      {frames[tick % frames.length]}
    </span>
  );
}

const SYNC_PHASES = ['handshake', 'pulling manifest', 'diffing cards', 'drawing widgets'];

/** Looping ASCII progress: filled `#`, a travelling `*` glint, a soft `=-` head and `.` track. */
export function AsciiSyncBar({ cells = 22, color }: { cells?: number; color: string }) {
  const tick = useTicker(50);
  const progress = (tick % 47) / 46; // ~2.3s per loop, matching the simulated sync
  const filled = Math.round(progress * cells);
  const glint = filled > 2 ? tick % filled : -1;

  let bar = '';
  for (let i = 0; i < cells; i++) {
    if (i < filled) bar += i === glint ? '*' : '#';
    else if (i === filled) bar += '=';
    else if (i === filled + 1) bar += '-';
    else bar += '.';
  }
  const pct = String(Math.round(progress * 100)).padStart(3, ' ');
  const phase = SYNC_PHASES[Math.min(SYNC_PHASES.length - 1, Math.floor(progress * SYNC_PHASES.length))];

  return (
    <div className="font-mono leading-[1.5]" style={{ color }} aria-hidden="true">
      <div className="text-[10.5px] whitespace-pre tracking-[0.02em]">
        [{bar}] {pct}%
      </div>
      <div className="text-[10px] opacity-60 whitespace-pre">&gt; {phase}</div>
    </div>
  );
}

const SCRAMBLE = '#%&*+=-:./<>';

/** Resolves `text` left-to-right out of ASCII noise whenever it changes. */
export function ScrambleText({ text, duration = 420 }: { text: string; duration?: number }) {
  const [shown, setShown] = useState(text);
  const raf = useRef(0);

  useEffect(() => {
    const chars = Array.from(text);
    const start = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const resolved = Math.floor(p * chars.length);
      setShown(
        chars
          .map((ch, i) =>
            i < resolved || ch === ' ' ? ch : SCRAMBLE[Math.floor(Math.random() * SCRAMBLE.length)]
          )
          .join('')
      );
      if (p < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [text, duration]);

  return <span aria-label={text}>{shown}</span>;
}

const RAMP = '@%#*+=-:. ';

/** A row of glyphs that erodes from dense to empty as `progress` goes 0 → 1. */
export function AsciiDissolve({ progress, cells = 16 }: { progress: number; cells?: number }) {
  const thresholds = useRef<number[]>([]);
  if (thresholds.current.length !== cells) {
    thresholds.current = Array.from({ length: cells }, () => Math.random() * 0.55);
  }
  const line = thresholds.current
    .map((t) => {
      const local = Math.max(0, Math.min(1, (progress - t) / 0.45));
      return RAMP[Math.min(RAMP.length - 1, Math.floor(local * RAMP.length))];
    })
    .join('');
  return (
    <span className="font-mono whitespace-pre tracking-[0.06em]" aria-hidden="true">
      {line}
    </span>
  );
}
