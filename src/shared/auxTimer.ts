export type AuxUrgencyLevel = 'CALM' | 'PRESSURE' | 'CRITICAL' | 'EXPIRED';

export type AuxCountdownMode = 'price-lock' | 'auction-battle' | 'counter-bid';

export const AUX_WAR_ALERT_DURATION_MS = 15_000;
export const AUX_CRITICAL_THRESHOLD_MS = 10_000;
export const AUX_PRESSURE_PROGRESS_THRESHOLD = 0.5;
export const AUX_CRITICAL_PROGRESS_THRESHOLD = 0.25;

export interface AuxCountdownInput {
  expiresAtMs: number;
  totalDurationMs: number;
  nowMs: number;
  mode?: AuxCountdownMode;
}

export interface AuxCountdownState {
  remainingMs: number;
  totalMs: number;
  progress: number;
  secondsCeil: number;
  urgency: AuxUrgencyLevel;
  formatted: string;
  urgencyLabel: string;
  urgencyHint: string;
}

/**
 * Formats countdown time with adaptive urgency precision:
 * - Expired (<= 0ms): "0.0s"
 * - Final 10 seconds (< 10_000ms): tenths precision ("9.4s", "0.8s")
 * - 10s to 59s: whole seconds ("29s", "10s")
 * - 60s and above: "M:SS" ("2:45", "1:04")
 */
export function formatAuxCountdown(remainingMs: number): string {
  const clamped = Math.max(0, remainingMs);
  if (clamped === 0) {
    return '0.0s';
  }
  if (clamped < AUX_CRITICAL_THRESHOLD_MS) {
    const tenths = Math.max(1, Math.ceil(clamped / 100));
    const whole = Math.floor(tenths / 10);
    const frac = tenths % 10;
    return `${whole}.${frac}s`;
  }
  const totalSec = Math.ceil(clamped / 1000);
  if (totalSec < 60) {
    return `${totalSec}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Determines urgency tier from remaining milliseconds and normalized progress ratio.
 */
export function resolveAuxUrgency(remainingMs: number, progress: number): AuxUrgencyLevel {
  if (remainingMs <= 0) {
    return 'EXPIRED';
  }
  if (remainingMs <= AUX_CRITICAL_THRESHOLD_MS || progress <= AUX_CRITICAL_PROGRESS_THRESHOLD) {
    return 'CRITICAL';
  }
  if (progress <= AUX_PRESSURE_PROGRESS_THRESHOLD) {
    return 'PRESSURE';
  }
  return 'CALM';
}

function getUrgencyCopy(
  urgency: AuxUrgencyLevel,
  mode: AuxCountdownMode
): { label: string; hint: string } {
  if (mode === 'price-lock') {
    switch (urgency) {
      case 'EXPIRED':
        return { label: 'Quote Expired', hint: 'Refresh to lock the latest market rate' };
      case 'CRITICAL':
        return { label: 'Final Seconds!', hint: 'Confirm now before your locked rate expires' };
      case 'PRESSURE':
        return { label: 'Lock Closing', hint: 'Protected from surge spikes while active' };
      case 'CALM':
      default:
        return { label: 'Price Locked', hint: 'Protected from live surge spikes' };
    }
  }

  if (mode === 'counter-bid') {
    switch (urgency) {
      case 'EXPIRED':
        return { label: 'Window Closed', hint: 'Lead held — start a new bid anytime' };
      case 'CRITICAL':
        return { label: 'Counter Now!', hint: 'Final seconds to strike back for #1 Next' };
      case 'PRESSURE':
        return { label: 'Battle Live', hint: 'Outbid now to steal the #1 Next slot' };
      case 'CALM':
      default:
        return { label: 'Aux War Live', hint: 'Counter-bid window open for rival tables' };
    }
  }

  // mode === 'auction-battle'
  switch (urgency) {
    case 'EXPIRED':
      return { label: 'Slot Locking', hint: 'Handing off to #1 Next on speakers' };
    case 'CRITICAL':
      return { label: 'Last Chance!', hint: 'Final seconds before #1 Next locks in' };
    case 'PRESSURE':
      return { label: 'Closing Soon', hint: 'Outbid before this track finishes' };
    case 'CALM':
    default:
      return { label: 'Bidding Open', hint: 'Time left to steal #1 Next before handoff' };
  }
}

/**
 * Computes full deterministic countdown state for any Aux Wars timer.
 */
export function computeCountdownState(input: AuxCountdownInput): AuxCountdownState {
  const mode = input.mode ?? 'price-lock';
  const totalMs = Math.max(1, Math.round(input.totalDurationMs));
  const remainingMs = Math.max(0, input.expiresAtMs - input.nowMs);
  const progress = Math.max(0, Math.min(1, remainingMs / totalMs));
  const secondsCeil = remainingMs === 0 ? 0 : Math.ceil(remainingMs / 1000);
  const urgency = resolveAuxUrgency(remainingMs, progress);
  const formatted = formatAuxCountdown(remainingMs);
  const copy = getUrgencyCopy(urgency, mode);

  return {
    remainingMs,
    totalMs,
    progress,
    secondsCeil,
    urgency,
    formatted,
    urgencyLabel: copy.label,
    urgencyHint: copy.hint,
  };
}

/**
 * Computes SVG circular progress ring stroke-dashoffset.
 * progress = 1 => offset = 0 (full ring)
 * progress = 0 => offset = circumference (empty ring)
 */
export function computeRingDashOffset(circumference: number, progress: number): number {
  const safeCirc = Math.max(0, circumference);
  const clamped = Math.max(0, Math.min(1, progress));
  return safeCirc * (1 - clamped);
}

export interface AuctionDeadlineInfo {
  expiresAtMs: number;
  totalDurationMs: number;
  remainingMs: number;
  isPaused: boolean;
}

/**
 * Derives the live auction lock-in deadline for the #1 Next queue slot
 * from the currently playing track + host playback telemetry.
 */
export function computeAuctionDeadlineMs(
  nowPlaying: { durationMs: number; startedAt: number | null; spotifyTrackId?: string } | null,
  hostPlayback: {
    spotifyTrackId: string | null;
    positionMs: number;
    state: string;
    updatedAt: number;
  } | null,
  nowMs: number
): AuctionDeadlineInfo | null {
  if (!nowPlaying || nowPlaying.durationMs <= 0) {
    return null;
  }

  const totalDurationMs = Math.max(1000, nowPlaying.durationMs);

  if (
    hostPlayback &&
    nowPlaying.spotifyTrackId &&
    hostPlayback.spotifyTrackId === nowPlaying.spotifyTrackId &&
    hostPlayback.updatedAt > 0
  ) {
    const isPaused = hostPlayback.state === 'PAUSED';
    const drift = isPaused ? 0 : Math.max(0, nowMs - hostPlayback.updatedAt);
    const elapsedMs = Math.max(0, Math.min(totalDurationMs, hostPlayback.positionMs + drift));
    const remainingMs = Math.max(0, totalDurationMs - elapsedMs);
    return {
      expiresAtMs: nowMs + remainingMs,
      totalDurationMs,
      remainingMs,
      isPaused,
    };
  }

  if (nowPlaying.startedAt && nowPlaying.startedAt > 0) {
    const expiresAtMs = nowPlaying.startedAt + totalDurationMs;
    const remainingMs = Math.max(0, expiresAtMs - nowMs);
    return {
      expiresAtMs,
      totalDurationMs,
      remainingMs,
      isPaused: false,
    };
  }

  return null;
}
