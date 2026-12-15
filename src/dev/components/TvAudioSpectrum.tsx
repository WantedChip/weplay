import { useEffect, useMemo, useRef } from 'react';
import type { HostPlaybackStatus, QueueItem } from '../../shared/types';
import {
  computeTrackSpectrumFrame,
  resolveTvTrackProfile,
  smoothSpectrumLevels,
  updatePeakHolds,
} from '../../shared/audioSpectrum';

interface TvAudioSpectrumProps {
  nowPlaying: QueueItem | null;
  hostPlayback: HostPlaybackStatus | null;
  crashActive?: boolean;
  variant?: 'stage' | 'compact';
  className?: string;
}

interface PaletteStop {
  low: string;
  mid: string;
  high: string;
  peak: string;
}

const STAGE_PALETTES: Record<'default' | 'priority' | 'crash', PaletteStop> = {
  default: {
    low: '#E94F37',
    mid: '#E2895B',
    high: '#068D9D',
    peak: '#F6F7EB',
  },
  priority: {
    low: '#E94F37',
    mid: '#F29F58',
    high: '#28B8C9',
    peak: '#FFF4E6',
  },
  crash: {
    low: '#87C38F',
    mid: '#4AA896',
    high: '#068D9D',
    peak: '#E6FAEA',
  },
};

const FREQ_LABELS = ['60 Hz', '250 Hz', '1 kHz', '4 kHz', '12 kHz'] as const;

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function blendHex(hexA: string, hexB: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const clamped = Math.max(0, Math.min(1, t));
  return `rgb(${lerpChannel(r1, r2, clamped)}, ${lerpChannel(g1, g2, clamped)}, ${lerpChannel(
    b1,
    b2,
    clamped
  )})`;
}

function bandColorAt(pos: number, palette: PaletteStop): string {
  if (pos < 0.45) {
    return blendHex(palette.low, palette.mid, pos / 0.45);
  }
  return blendHex(palette.mid, palette.high, (pos - 0.45) / 0.55);
}

function resolveLiveElapsedMs(
  nowPlaying: QueueItem | null,
  hostPlayback: HostPlaybackStatus | null,
  nowMs: number
): number {
  if (!nowPlaying) return 0;
  if (
    hostPlayback &&
    hostPlayback.spotifyTrackId === nowPlaying.spotifyTrackId &&
    hostPlayback.updatedAt > 0
  ) {
    const drift =
      hostPlayback.state === 'PLAYING' ? Math.max(0, nowMs - hostPlayback.updatedAt) : 0;
    return Math.max(0, Math.min(nowPlaying.durationMs, hostPlayback.positionMs + drift));
  }
  if (nowPlaying.startedAt) {
    return Math.max(0, Math.min(nowPlaying.durationMs, nowMs - nowPlaying.startedAt));
  }
  return 0;
}

export function TvAudioSpectrum({
  nowPlaying,
  hostPlayback,
  crashActive = false,
  variant = 'stage',
  className = '',
}: TvAudioSpectrumProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const barCount = variant === 'stage' ? 32 : 22;

  const trackProfile = useMemo(() => {
    if (!nowPlaying) return null;
    return resolveTvTrackProfile({
      spotifyTrackId: nowPlaying.spotifyTrackId,
      title: nowPlaying.title,
      artist: nowPlaying.artist,
    });
  }, [nowPlaying?.spotifyTrackId, nowPlaying?.title, nowPlaying?.artist]);

  const isPaused = Boolean(
    nowPlaying &&
      hostPlayback &&
      hostPlayback.spotifyTrackId === nowPlaying.spotifyTrackId &&
      hostPlayback.state === 'PAUSED'
  );
  const isPlaying = Boolean(nowPlaying) && !isPaused;
  const spectrumState = !nowPlaying ? 'idle' : isPaused ? 'paused' : 'playing';

  const stateRef = useRef({
    nowPlaying,
    hostPlayback,
    trackProfile,
    isPlaying,
    crashActive,
    barCount,
  });

  stateRef.current = {
    nowPlaying,
    hostPlayback,
    trackProfile,
    isPlaying,
    crashActive,
    barCount,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let lastFrameTs = performance.now();
    let smoothedBars = Array.from({ length: barCount }, () => 0.08);
    let peakHolds = Array.from({ length: barCount }, () => 0.1);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(120, Math.round(rect.width));
      height = Math.max(36, Math.round(rect.height));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const drawFrame = (perfNow: number) => {
      const dtMs = Math.max(8, Math.min(100, perfNow - lastFrameTs));
      lastFrameTs = perfNow;

      const s = stateRef.current;
      const wallNow = Date.now();
      const elapsedMs = resolveLiveElapsedMs(s.nowPlaying, s.hostPlayback, wallNow);

      const frame = computeTrackSpectrumFrame({
        profile: s.trackProfile,
        elapsedMs: reducedMotion ? 16_000 : elapsedMs,
        isPlaying: s.isPlaying,
        barCount: s.barCount,
        ambientTimeMs: reducedMotion ? 0 : perfNow,
        energyBoost: s.nowPlaying?.tier === 'PRIORITY' ? 1.08 : 1.0,
      });

      if (reducedMotion) {
        smoothedBars = frame.bars;
        peakHolds = frame.bars;
      } else {
        smoothedBars = smoothSpectrumLevels(smoothedBars, frame.bars, dtMs);
        peakHolds = updatePeakHolds(peakHolds, smoothedBars, dtMs);
      }

      ctx.clearRect(0, 0, width, height);

      const palette = s.crashActive
        ? STAGE_PALETTES.crash
        : s.nowPlaying?.tier === 'PRIORITY'
          ? STAGE_PALETTES.priority
          : STAGE_PALETTES.default;

      const padX = variant === 'stage' ? 6 : 3;
      const padTop = variant === 'stage' ? 8 : 4;
      const reflectionH = variant === 'stage' ? 10 : 0;
      const baselineY = height - reflectionH - 2;
      const usableH = Math.max(16, baselineY - padTop);
      const usableW = Math.max(60, width - padX * 2);

      // Subtle studio decibel gridlines (stage variant only)
      if (variant === 'stage') {
        ctx.strokeStyle = 'rgba(246, 247, 235, 0.055)';
        ctx.lineWidth = 1;
        for (const frac of [0.25, 0.5, 0.75]) {
          const y = Math.round(padTop + usableH * frac) + 0.5;
          ctx.beginPath();
          ctx.moveTo(padX, y);
          ctx.lineTo(width - padX, y);
          ctx.stroke();
        }
      }

      const gap = variant === 'stage' ? 4 : 2.5;
      const barW = Math.max(2, (usableW - gap * (s.barCount - 1)) / s.barCount);
      const radius = Math.min(3, barW * 0.4);
      const capHeight = variant === 'stage' ? 2.5 : 2;

      for (let i = 0; i < s.barCount; i += 1) {
        const pos = s.barCount > 1 ? i / (s.barCount - 1) : 0;
        const level = smoothedBars[i] ?? 0.08;
        const peak = peakHolds[i] ?? level;
        const x = padX + i * (barW + gap);
        const barH = Math.max(3, level * usableH);
        const y = baselineY - barH;
        const color = bandColorAt(pos, palette);

        // Main bar body with vertical depth gradient
        const grad = ctx.createLinearGradient(0, y, 0, baselineY);
        grad.addColorStop(0, color);
        grad.addColorStop(1, s.isPlaying ? 'rgba(30, 32, 34, 0.35)' : 'rgba(30, 32, 34, 0.65)');

        ctx.fillStyle = grad;
        ctx.globalAlpha = s.isPlaying ? 0.94 : 0.42;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, [radius, radius, 1, 1]);
        ctx.fill();

        // Crisp floating peak-hold cap when track is playing
        if (s.isPlaying) {
          const peakY = Math.max(padTop, baselineY - Math.max(4, peak * usableH) - capHeight - 1.5);
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = palette.peak;
          ctx.beginPath();
          ctx.roundRect(x, peakY, barW, capHeight, 1);
          ctx.fill();
        }

        // Soft floor reflection on full 16:9 stage
        if (reflectionH > 0) {
          const refH = Math.min(reflectionH - 2, barH * 0.22);
          ctx.globalAlpha = s.isPlaying ? 0.16 : 0.06;
          ctx.fillStyle = color;
          ctx.fillRect(x, baselineY + 2, barW, refH);
        }
      }

      ctx.globalAlpha = 1;

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [barCount, variant, nowPlaying?.id, isPlaying]);

  const ariaLabel = nowPlaying && trackProfile
    ? isPlaying
      ? `Live frequency spectrum synchronized with ${nowPlaying.title} at ${trackProfile.bpm} BPM (${trackProfile.preset.label})`
      : `Audio frequency spectrum paused on ${nowPlaying.title}`
    : 'Audio frequency spectrum idle — waiting for first track';

  if (variant === 'compact') {
    return (
      <div
        data-testid="tv-audio-spectrum"
        data-spectrum-state={spectrumState}
        className={`rounded-xl bg-[#1E2022] px-2.5 py-2 ${className}`}
      >
        <div className="mb-1 flex items-center justify-between gap-2 font-mono text-[9px] font-semibold tabular-nums text-[#A9ACA6]">
          <span>
            {spectrumState === 'playing'
              ? 'LIVE SPECTRUM'
              : spectrumState === 'paused'
                ? 'PAUSED'
                : 'SPEAKERS READY'}
          </span>
          {trackProfile ? (
            <span className="truncate text-[#C9CBC1]">
              {trackProfile.preset.shortLabel} · {trackProfile.bpm} BPM
            </span>
          ) : null}
        </div>
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={ariaLabel}
          className="block h-11 w-full"
        />
      </div>
    );
  }

  return (
    <div
      data-testid="tv-audio-spectrum"
      data-spectrum-state={spectrumState}
      className={`rounded-2xl bg-[#1E2022] px-5 pt-3.5 pb-3 ${className}`}
    >
      <div className="mb-2 flex items-center justify-between gap-4 font-mono text-[11px] font-semibold tabular-nums">
        <span
          className={
            spectrumState === 'playing'
              ? crashActive
                ? 'text-[#87C38F]'
                : 'text-[#068D9D]'
              : 'text-[#8E928C]'
          }
        >
          {spectrumState === 'playing'
            ? 'LIVE AUDIO SPECTRUM'
            : spectrumState === 'paused'
              ? 'PLAYBACK PAUSED'
              : 'SPEAKERS READY · IDLE FLOOR'}
        </span>
        {trackProfile ? (
          <span className="text-[#C2C4BA]">
            {trackProfile.preset.label} · {trackProfile.bpm} BPM
          </span>
        ) : (
          <span className="text-[#8E928C]">Awaiting track</span>
        )}
      </div>

      <canvas
        ref={canvasRef}
        role="img"
        aria-label={ariaLabel}
        className="block h-24 w-full xl:h-28"
      />

      <div
        aria-hidden="true"
        className="mt-1.5 flex items-center justify-between font-mono text-[10px] tabular-nums text-[#7C807B]"
      >
        {FREQ_LABELS.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </div>
  );
}
