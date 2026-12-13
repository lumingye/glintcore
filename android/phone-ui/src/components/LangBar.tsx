import React, { useLayoutEffect, useRef, useState } from 'react';

type Props = {
  label: string;
  options: [string, string][];
  value: string;
  onChange: (value: string) => void;
  pillColor: string;
  textColor: string;
};

/** Single-row, horizontally scrollable segmented control with a sliding highlight pill. */
export default function LangBar({ label, options, value, onChange, pillColor, textColor }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const chipRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  const first = useRef(true);

  useLayoutEffect(() => {
    const el = chipRefs.current[value];
    if (!el) return;
    setPill({ x: el.offsetLeft, w: el.offsetWidth });
    const sc = scrollRef.current;
    if (sc) {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const left = el.offsetLeft - (sc.clientWidth - el.offsetWidth) / 2;
      sc.scrollTo({ left: Math.max(0, left), behavior: first.current || reduce ? 'auto' : 'smooth' });
    }
    first.current = false;
  }, [value, options]);

  const move = (dir: number) => {
    const i = options.findIndex(([v]) => v === value);
    const n = options[(i + dir + options.length) % options.length];
    onChange(n[0]);
    chipRefs.current[n[0]]?.focus();
  };

  return (
    <div ref={scrollRef} className="gc-langbar mt-2" role="radiogroup" aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); move(1); }
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      }}>
      <div className="gc-langbar-track">
        {pill && (
          <span aria-hidden className="gc-langbar-pill"
            style={{ width: pill.w, transform: `translateX(${pill.x}px)`, backgroundColor: pillColor }} />
        )}
        {options.map(([v, text]) => (
          <button key={v} ref={(el) => { chipRefs.current[v] = el; }} type="button" role="radio"
            aria-checked={value === v} tabIndex={value === v ? 0 : -1}
            className="gc-langbar-chip min-h-10 text-[12px]" style={{ color: textColor }}
            onClick={() => onChange(v)}>{text}</button>
        ))}
      </div>
    </div>
  );
}
