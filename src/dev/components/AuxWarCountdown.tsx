import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Clock, Flame, ShieldAlert } from 'lucide-react';
import {
  computeCountdownState,
  computeRingDashOffset,
  type AuxCountdownMode,
  type AuxUrgencyLevel,
} from '../../shared/auxTimer';

/**
 * Smooth requestAnimationFrame clock hook throttled to ~50ms (20fps)
 * so countdown rings and tenths-of-second digits animate fluidly
 * without unnecessary React reconciliation overhead.
 */
export function useSmoothNow(active: boolean, intervalMs = 50): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastEmitRef = useRef<number>(Date.now());

  useEffect(() => {
    if (!active) {
      return;
    }

    let rafId = 0;
    let mounted = true;

    const tick = () => {
      if (!mounted) return;
      const now = Date.now();
      if (now - lastEmitRef.current >= intervalMs) {
        lastEmitRef.current = now;
        setNowMs(now);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    lastEmitRef.current = Date.now();
    setNowMs(lastEmitRef.current);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      mounted = false;
      window.cancelAnimationFrame(rafId);
    };
  }, [active, intervalMs]);

  return nowMs;
}

export interface AuxWarCountdownProps {
  expiresAtMs: number;
  totalDurationMs: number;
  mode?: AuxCountdownMode;
  variant?: 'ring' | 'inline';
  surface?: 'default' | 'tv';
  paused?: boolean;
  onExpire?: () => void;
  className?: string;
}

function getUrgencyPalette(urgency: AuxUrgencyLevel, surface: 'default' | 'tv') {
  switch (urgency) {
    case 'CRITICAL':
      return {
        stroke: '#E94F37',
        track: surface === 'tv' ? 'rgba(233, 79, 55, 0.22)' : 'rgba(233, 79, 55, 0.16)',
        textClass: 'text-[#E94F37]',
        barBg: '#E94F37',
      };
    case 'PRESSURE':
      return {
        stroke: surface === 'tv' ? '#F59E0B' : '#D97706',
        track: surface === 'tv' ? 'rgba(245, 158, 11, 0.22)' : 'rgba(217, 119, 6, 0.16)',
        textClass: surface === 'tv' ? 'text-[#F59E0B]' : 'text-[#B45309] dark:text-[#F59E0B]',
        barBg: surface === 'tv' ? '#F59E0B' : '#D97706',
      };
    case 'EXPIRED':
      return {
        stroke: surface === 'tv' ? '#707470' : '#8A8F93',
        track: surface === 'tv' ? 'rgba(246, 247, 235, 0.12)' : 'var(--wp-border)',
        textClass: surface === 'tv' ? 'text-[#A9ACA6]' : 'text-[var(--wp-text-secondary)]',
        barBg: surface === 'tv' ? '#707470' : '#8A8F93',
      };
    case 'CALM':
    default:
      return {
        stroke: '#068D9D',
        track: surface === 'tv' ? 'rgba(6, 141, 157, 0.22)' : 'rgba(6, 141, 157, 0.16)',
        textClass: surface === 'tv' ? 'text-[#28B8C9]' : 'text-[#057380] dark:text-[#28B8C9]',
        barBg: '#068D9D',
      };
  }
}

export function AuxWarCountdown({
  expiresAtMs,
  totalDurationMs,
  mode = 'price-lock',
  variant = 'ring',
  surface = 'default',
  paused = false,
  onExpire,
  className = '',
}: AuxWarCountdownProps) {
  const prefersReducedMotion = useReducedMotion();
  const expiredNotifiedRef = useRef<number | null>(null);

  const isRunning = !paused && expiresAtMs > 0;
  const nowMs = useSmoothNow(isRunning, 50);

  const state = computeCountdownState({
    expiresAtMs,
    totalDurationMs,
    nowMs: paused ? Math.min(nowMs, expiresAtMs) : nowMs,
    mode,
  });

  useEffect(() => {
    if (state.urgency === 'EXPIRED' && onExpire && expiredNotifiedRef.current !== expiresAtMs) {
      expiredNotifiedRef.current = expiresAtMs;
      onExpire();
    }
  }, [state.urgency, onExpire, expiresAtMs]);

  const palette = getUrgencyPalette(state.urgency, surface);
  const isCritical = state.urgency === 'CRITICAL' && !paused;

  if (variant === 'inline') {
    const size = surface === 'tv' ? 60 : 48;
    const strokeWidth = surface === 'tv' ? 4.5 : 3.75;
    const radius = (size - strokeWidth * 2) / 2;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = computeRingDashOffset(circumference, state.progress);

    return (
      <div
        data-testid="aux-war-countdown"
        data-urgency={state.urgency}
        className={`flex items-center gap-3 ${className}`}
      >
        <div
          className="relative flex shrink-0 items-center justify-center"
          style={{ width: size, height: size }}
        >
          <svg
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            className="-rotate-90 overflow-visible"
            aria-hidden="true"
          >
            {isCritical && !prefersReducedMotion ? (
              <motion.circle
                cx={size / 2}
                cy={size / 2}
                r={radius + 2}
                fill="none"
                stroke={palette.stroke}
                strokeWidth={1.75}
                initial={{ opacity: 0.55, scale: 0.96 }}
                animate={{ opacity: [0.55, 0, 0.55], scale: [0.98, 1.14, 0.98] }}
                transition={{ duration: 0.9, repeat: Infinity, ease: 'easeInOut' }}
                style={{ transformOrigin: 'center' }}
              />
            ) : null}
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={palette.track}
              strokeWidth={strokeWidth}
            />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={palette.stroke}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
            />
          </svg>

          <motion.span
            key={isCritical ? `tick-${state.secondsCeil}` : 'steady'}
            initial={isCritical && !prefersReducedMotion ? { scale: 1.14 } : false}
            animate={{ scale: 1 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className={`absolute font-mono font-extrabold tabular-nums leading-none ${
              surface === 'tv' ? 'text-sm' : 'text-[11px]'
            } ${palette.textClass}`}
          >
            {paused ? 'PAUSED' : state.formatted}
          </motion.span>
        </div>

        <div className="min-w-0">
          <div className={`inline-flex items-center gap-1 font-mono text-[11px] font-bold uppercase tracking-wider ${palette.textClass}`}>
            {state.urgency === 'CRITICAL' ? (
              <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : state.urgency === 'EXPIRED' ? (
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{paused ? 'Host Paused' : state.urgencyLabel}</span>
          </div>
          <p
            className={`mt-0.5 truncate text-[11px] ${
              surface === 'tv' ? 'text-[#B5B8AF]' : 'text-[var(--wp-text-secondary)]'
            }`}
          >
            {state.urgencyHint}
          </p>
        </div>
      </div>
    );
  }

  // variant === 'ring' (Featured Bidding / Price Lock Ring + Animated Urgency Drain Track)
  const size = 76;
  const strokeWidth = 5.5;
  const radius = (size - strokeWidth * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = computeRingDashOffset(circumference, state.progress);

  return (
    <div
      data-testid="aux-war-countdown"
      data-urgency={state.urgency}
      className={className}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div
            className={`inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider ${palette.textClass}`}
          >
            {state.urgency === 'CRITICAL' ? (
              <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : state.urgency === 'EXPIRED' ? (
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{state.urgencyLabel}</span>
          </div>
          <p
            className={`mt-1 text-xs leading-snug ${
              surface === 'tv' ? 'text-[#C2C4BA]' : 'text-[var(--wp-text-secondary)]'
            }`}
          >
            {state.urgencyHint}
          </p>
        </div>

        {/* Animated SVG Circular Countdown Dial */}
        <div
          className="relative flex shrink-0 items-center justify-center"
          style={{ width: size, height: size }}
          role="timer"
          aria-live={state.urgency === 'CRITICAL' ? 'assertive' : 'off'}
          aria-label={`${state.urgencyLabel}: ${state.formatted} remaining`}
        >
          <svg
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            className="-rotate-90 overflow-visible"
            aria-hidden="true"
          >
            {isCritical && !prefersReducedMotion ? (
              <motion.circle
                cx={size / 2}
                cy={size / 2}
                r={radius + 3}
                fill="none"
                stroke={palette.stroke}
                strokeWidth={2}
                initial={{ opacity: 0.6, scale: 0.96 }}
                animate={{ opacity: [0.6, 0, 0.6], scale: [0.98, 1.15, 0.98] }}
                transition={{ duration: 0.85, repeat: Infinity, ease: 'easeInOut' }}
                style={{ transformOrigin: 'center' }}
              />
            ) : null}
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={palette.track}
              strokeWidth={strokeWidth}
            />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={palette.stroke}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
            />
          </svg>

          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <motion.span
              key={isCritical ? `ring-tick-${state.secondsCeil}` : 'ring-steady'}
              initial={isCritical && !prefersReducedMotion ? { scale: 1.18 } : false}
              animate={{ scale: 1 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className={`font-mono text-base font-extrabold tabular-nums leading-none ${palette.textClass}`}
            >
              {state.formatted}
            </motion.span>
            <span
              className={`mt-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider ${
                surface === 'tv' ? 'text-[#A9ACA6]' : 'text-[var(--wp-text-secondary)]'
              }`}
            >
              {state.urgency === 'EXPIRED' ? 'over' : 'left'}
            </span>
          </div>
        </div>
      </div>

      {/* Smooth Compositor-Driven Urgency Drain Track */}
      <div
        className="relative mt-3 h-2 w-full overflow-hidden rounded-full"
        style={{ backgroundColor: palette.track }}
      >
        <div
          className="h-full w-full origin-left rounded-full will-change-transform"
          style={{
            transform: `scaleX(${state.progress})`,
            backgroundColor: palette.barBg,
          }}
        />
        {isCritical && !prefersReducedMotion ? (
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-full"
            style={{ backgroundColor: palette.barBg }}
            animate={{ opacity: [0, 0.35, 0] }}
            transition={{ duration: 0.75, repeat: Infinity, ease: 'easeInOut' }}
          />
        ) : null}
      </div>
    </div>
  );
}
