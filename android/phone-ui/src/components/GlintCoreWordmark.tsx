import React from 'react';
import { motion } from 'motion/react';

interface GlintCoreWordmarkProps {
  /** hero: studio page · compact: studio nav · phone: first-launch page · bar: every phone page header */
  variant?: 'hero' | 'compact' | 'phone' | 'bar';
  theme?: 'light' | 'dark';
  subtitle?: string;
  metaLeft?: string;
  metaRight?: string;
}

/** Slender concave four-point glint — the lockup's single star. */
export function GlintStar({
  size = 12,
  color,
  className = '',
  pulse = false,
}: {
  size?: number | string;
  color: string;
  className?: string;
  pulse?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      style={{ width: size, height: size, display: 'block' }}
      className={`${pulse ? 'animate-glint-pulse' : ''} ${className}`}
      aria-hidden="true"
    >
      <path
        d="M12 0.5C12.55 8.4 15.6 11.45 23.5 12C15.6 12.55 12.55 15.6 12 23.5C11.45 15.6 8.4 12.55 0.5 12C8.4 11.45 11.45 8.4 12 0.5Z"
        fill={color}
      />
    </svg>
  );
}

/**
 * Zero-width inline anchor: its child sits on the text baseline,
 * then is nudged with em-based offsets so it scales with the script size.
 */
function BaselineMark({
  x,
  y,
  children,
}: {
  x: string;
  y: string;
  children: React.ReactNode;
}) {
  return (
    <span className="relative inline-block w-0 align-baseline" aria-hidden="true">
      <span className="absolute bottom-0 left-0" style={{ transform: `translate(${x}, -${y})` }}>
        {children}
      </span>
    </span>
  );
}

/** 5×5 pixel glint replacing the dot of the "i"; the outer arm pixels flicker. */
function PixelSpark({ ink }: { ink: string }) {
  const arms = [
    { x: 2, y: 1 },
    { x: 2, y: 3 },
    { x: 1, y: 2 },
    { x: 3, y: 2 },
  ];
  const tips = [
    { x: 2, y: 0 },
    { x: 2, y: 4 },
    { x: 0, y: 2 },
    { x: 4, y: 2 },
  ];
  return (
    <svg viewBox="0 0 5 5" className="block w-[0.19em] h-[0.19em]" fill={ink} shapeRendering="crispEdges">
      <rect x="2" y="2" width="1" height="1" />
      {arms.map((p) => (
        <rect key={`a${p.x}${p.y}`} x={p.x} y={p.y} width="1" height="1" opacity="0.62" />
      ))}
      {tips.map((p, i) => (
        <motion.rect
          key={`t${p.x}${p.y}`}
          x={p.x}
          y={p.y}
          width="1"
          height="1"
          initial={{ opacity: 0.18 }}
          animate={{ opacity: [0.18, 0.75, 0.18] }}
          transition={{ duration: 1.1, delay: i * 0.12, repeat: Infinity, repeatDelay: 2.4, ease: 'easeInOut' }}
        />
      ))}
    </svg>
  );
}

const TRAIL = [
  { x: 0, y: 9, s: 3.4, o: 1 },
  { x: 4.6, y: 6.6, s: 2.8, o: 0.8 },
  { x: 8.6, y: 4.6, s: 2.3, o: 0.6 },
  { x: 12, y: 2.8, s: 1.9, o: 0.42 },
  { x: 15, y: 1.4, s: 1.5, o: 0.28 },
  { x: 17.6, y: 0.2, s: 1.1, o: 0.16 },
];

/** Light breaking into pixels after the final letter; a brightness wave runs outward. */
function PixelTrail({ ink }: { ink: string }) {
  return (
    <svg viewBox="0 0 19 13" className="block w-[0.36em] h-[0.25em]" fill={ink} shapeRendering="crispEdges">
      {TRAIL.map((p, i) => (
        <motion.rect
          key={i}
          x={p.x}
          y={p.y}
          width={p.s}
          height={p.s}
          initial={{ opacity: p.o }}
          animate={{ opacity: [p.o, Math.min(1, p.o + 0.55), p.o] }}
          transition={{ duration: 0.7, delay: 0.4 + i * 0.11, repeat: Infinity, repeatDelay: 2.6, ease: 'easeInOut' }}
        />
      ))}
    </svg>
  );
}

/** Four-point star that twinkles (shrink, turn, flare) with pixel sparks popping around it. */
function TwinkleStar({ ink, size }: { ink: string; size: string }) {
  const sparks = [
    { x: '-0.55', y: '-0.35', d: 0.15 },
    { x: '0.75', y: '0.1', d: 0.3 },
    { x: '-0.2', y: '0.8', d: 0.45 },
  ];
  return (
    <span className="relative block" style={{ width: size, height: size }}>
      <motion.span
        className="block"
        animate={{ scale: [1, 0.5, 1.18, 1], rotate: [0, 45, 90, 90], opacity: [1, 0.55, 1, 1] }}
        transition={{ duration: 1.6, repeat: Infinity, repeatDelay: 2.2, ease: [0.22, 1, 0.36, 1] }}
      >
        <GlintStar size={size} color={ink} />
      </motion.span>
      {sparks.map((s, i) => (
        <motion.span
          key={i}
          className="absolute block"
          style={{
            width: `calc(${size} * 0.16)`,
            height: `calc(${size} * 0.16)`,
            left: `calc(50% + ${size} * ${s.x})`,
            top: `calc(50% + ${size} * ${s.y})`,
            backgroundColor: ink,
          }}
          initial={{ opacity: 0, scale: 0 }}
          animate={{ opacity: [0, 1, 0], scale: [0, 1, 0] }}
          transition={{ duration: 0.6, delay: 0.5 + s.d, repeat: Infinity, repeatDelay: 3.2 }}
        />
      ))}
    </span>
  );
}

/** Calligraphic "GlintCore" with the pixel spark, overlapped capital C and fading trail. */
function ScriptMark({
  size,
  ink,
  starSize = '0.17em',
}: {
  size: string;
  ink: string;
  starSize?: string;
}) {
  return (
    <span
      className="relative inline-block whitespace-nowrap leading-[1.05]"
      style={{ fontFamily: 'var(--font-script)', fontSize: size, color: ink }}
    >
      <span>Gl</span>
      {/* dotless ı so the pixel spark becomes its dot */}
      <span>ı</span>
      <BaselineMark x="-0.115em" y="0.43em">
        <PixelSpark ink={ink} />
      </BaselineMark>
      <span>nt</span>
      <span className="relative" style={{ marginLeft: '-0.06em' }}>
        Core
      </span>
      <BaselineMark x="0.03em" y="0.2em">
        <PixelTrail ink={ink} />
      </BaselineMark>
      <span className="inline-block w-[0.4em]" />
      <span className="absolute right-[-0.02em] top-[0.02em]" aria-hidden="true">
        <TwinkleStar ink={ink} size={starSize} />
      </span>
    </span>
  );
}

export default function GlintCoreWordmark({
  variant = 'hero',
  theme = 'light',
  subtitle = '光隙核心',
  metaLeft = 'OPEN SOURCE · ANDROID 13+',
  metaRight = '自托管 · 桌面卡片中枢',
}: GlintCoreWordmarkProps) {
  const ink = theme === 'dark' ? '#F3F3EF' : '#161615';
  const muted = theme === 'dark' ? '#8E8E87' : '#85857E';

  if (variant === 'bar' || variant === 'compact') {
    const isBar = variant === 'bar';
    return (
      <span className="inline-flex items-center gap-2.5 select-none">
        <ScriptMark size={isBar ? '25px' : '30px'} ink={ink} starSize={isBar ? '7px' : '8px'} />
        <span
          className={isBar ? 'text-[10.5px]' : 'text-[12px]'}
          style={{
            fontFamily: 'var(--font-serif)',
            fontWeight: 900,
            letterSpacing: '0.08em',
            color: ink,
          }}
        >
          {subtitle}
        </span>
      </span>
    );
  }

  const isPhone = variant === 'phone';

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
      className="inline-block select-none"
      style={{ color: ink }}
    >
      <ScriptMark size={isPhone ? '66px' : 'clamp(76px, 9vw, 112px)'} ink={ink} />

      <div className={`flex items-end ${isPhone ? 'gap-3.5 -mt-1' : 'gap-6 -mt-2'}`}>
        <span
          className={isPhone ? 'text-[30px] leading-none' : 'text-[42px] sm:text-[48px] leading-none'}
          style={{ fontFamily: 'var(--font-serif)', fontWeight: 900, letterSpacing: '0.04em' }}
        >
          {subtitle}
        </span>
        <div
          className={`leading-[1.45] ${isPhone ? 'text-[9px] pb-0.5' : 'text-[11px] pb-1'}`}
          style={{ color: muted, letterSpacing: '0.04em' }}
        >
          <div>{metaLeft}</div>
          <div>{metaRight}</div>
        </div>
      </div>
    </motion.div>
  );
}
