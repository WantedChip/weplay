/**
 * Pure, deterministic track-synchronized frequency spectrum synthesis & smoothing
 * for the WePlay Live Venue TV visualizer.
 *
 * Uses each track's resolved soundscape preset (BPM, kick/snare/hat/perc/bass/arp
 * 16-step rhythm patterns, melodic motif, and filter cutoff) together with the live
 * synchronized playback position (`elapsedMs`) so every bar reacts tightly to the
 * actual beat, groove, and harmonic profile of the currently playing song.
 */

import {
  resolveTrackAudioProfile,
  type ResolvedTrackAudioProfile,
  type TrackAudioHint,
} from '../lib/simAudioProfiles';

export interface SpectrumSampleParams {
  profile: ResolvedTrackAudioProfile | null;
  elapsedMs: number;
  isPlaying: boolean;
  barCount: number;
  /** Optional wall-clock ms for subtle idle ambient breathing when no track is playing */
  ambientTimeMs?: number;
  /** Subtle energy boost when a Priority/Aux War track is playing */
  energyBoost?: number;
}

export interface SpectrumFrame {
  bars: number[];
  stepIndex: number;
  beatPulse: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function gaussianWeight(pos: number, center: number, width: number): number {
  const dist = (pos - center) / Math.max(0.01, width);
  return Math.exp(-0.5 * dist * dist);
}

/**
 * Resolves a track's audio profile from queue metadata for TV spectrum synchronization.
 */
export function resolveTvTrackProfile(hint: TrackAudioHint | null): ResolvedTrackAudioProfile | null {
  if (!hint) return null;
  return resolveTrackAudioProfile(hint, 'auto');
}

/**
 * Computes instantaneous normalized frequency bar amplitudes (0..1) synchronized to
 * the playing track's BPM, 16-step percussion/bass/melody patterns, and elapsed time.
 */
export function computeTrackSpectrumFrame(params: SpectrumSampleParams): SpectrumFrame {
  const barCount = Math.max(4, Math.min(64, Math.floor(params.barCount)));
  const { profile, elapsedMs, isPlaying } = params;
  const ambientSec = (params.ambientTimeMs ?? elapsedMs) / 1000;

  // Idle (no track playing): quiet, understated studio floor wave
  if (!profile) {
    const bars = Array.from({ length: barCount }, (_, i) => {
      const pos = barCount > 1 ? i / (barCount - 1) : 0;
      const arch = Math.sin(pos * Math.PI);
      const breath = 0.055 + 0.045 * arch * (0.5 + 0.5 * Math.sin(ambientSec * 1.35 + pos * 4.2));
      return clamp01(breath);
    });
    return { bars, stepIndex: 0, beatPulse: 0 };
  }

  // Paused track: calm settled meter floor
  if (!isPlaying) {
    const bars = Array.from({ length: barCount }, (_, i) => {
      const pos = barCount > 1 ? i / (barCount - 1) : 0;
      const centerShape = 0.05 + 0.035 * Math.sin(pos * Math.PI);
      return clamp01(centerShape);
    });
    return { bars, stepIndex: 0, beatPulse: 0 };
  }

  const { preset, bpm, melodyMotif, seedHash } = profile;
  const safeElapsedSec = Math.max(0, elapsedMs / 1000);
  const stepDurationSec = 60 / bpm / 4; // 16th-note duration
  const stepFloat = safeElapsedSec / stepDurationSec;
  const totalStep = Math.floor(stepFloat);
  const stepIndex = ((totalStep % 16) + 16) % 16;
  const prevStepIndex = (stepIndex + 15) % 16;
  const subStep = stepFloat - Math.floor(stepFloat); // 0 .. <1 within current 16th note
  const barPhase = (stepFloat % 64) / 64; // 4-bar musical phrase progress

  // Transient envelopes for current step + smooth carryover tail from previous 16th note
  const kickNow = (preset.kickPattern[stepIndex] ?? 0) * Math.exp(-subStep * 3.2);
  const kickTail = (preset.kickPattern[prevStepIndex] ?? 0) * Math.exp(-(1 + subStep) * 3.2) * 0.55;
  const kickEnergy = clamp01(Math.max(kickNow, kickTail));

  const bassNow = (preset.bassPattern[stepIndex] ?? 0) * Math.exp(-subStep * 1.85);
  const bassTail = (preset.bassPattern[prevStepIndex] ?? 0) * Math.exp(-(1 + subStep) * 1.85) * 0.6;
  const bassEnergy = clamp01(Math.max(bassNow, bassTail));

  const snareNow = (preset.snarePattern[stepIndex] ?? 0) * Math.exp(-subStep * 4.1);
  const snareTail = (preset.snarePattern[prevStepIndex] ?? 0) * Math.exp(-(1 + subStep) * 4.1) * 0.35;
  const snareEnergy = clamp01(Math.max(snareNow, snareTail));

  const percNow = (preset.percPattern[stepIndex] ?? 0) * Math.exp(-subStep * 3.6);
  const percTail = (preset.percPattern[prevStepIndex] ?? 0) * Math.exp(-(1 + subStep) * 3.6) * 0.4;
  const percEnergy = clamp01(Math.max(percNow, percTail));

  const arpNow = (preset.arpPattern[stepIndex] ?? 0) * Math.exp(-subStep * 2.1);
  const arpTail = (preset.arpPattern[prevStepIndex] ?? 0) * Math.exp(-(1 + subStep) * 2.1) * 0.5;
  const melodyEnergy = clamp01(Math.max(arpNow, arpTail));

  const hatNow = (preset.hatPattern[stepIndex] ?? 0) * Math.exp(-subStep * 5.2);
  const hatEnergy = clamp01(hatNow);

  // Melody note pitch shifts the spectral peak dynamically across the midrange
  const scaleLen = Math.max(1, preset.scaleOffsets.length);
  const motifNorm = (melodyMotif[stepIndex] ?? 0) / Math.max(1, scaleLen - 1);
  const melodyCenter = 0.44 + motifNorm * 0.24;

  // Spectral brightness from the soundscape's low-pass filter cutoff (~780Hz .. ~1850Hz)
  const brightness = clamp01((preset.filterCutoffHz - 650) / 1300);

  // Slow 4-bar chord swell so sustained pads breathe organically
  const phraseSwell = 0.78 + 0.22 * Math.sin(barPhase * Math.PI * 2 - Math.PI * 0.5);
  const boost = params.energyBoost ?? 1.0;

  // Track-specific subtle harmonic fingerprint
  const seedPhase = ((seedHash % 360) * Math.PI) / 180;

  const bars: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    const pos = barCount > 1 ? i / (barCount - 1) : 0; // 0 = sub-bass (60Hz), 1 = air/treble (12kHz)

    // Sub-bass & Kick (60Hz - 140Hz)
    const subBand = kickEnergy * gaussianWeight(pos, 0.08, 0.11) * 0.92;

    // Warm Bassline (120Hz - 320Hz)
    const bassBand = bassEnergy * gaussianWeight(pos, 0.21, 0.13) * 0.74;

    // Warm Chord Pad Body (220Hz - 900Hz)
    const padFloor =
      (0.24 + 0.14 * Math.sin(stepFloat * 0.5 + pos * 7.5 + seedPhase)) *
      phraseSwell *
      gaussianWeight(pos, 0.36, 0.22);

    // Snare Body & Snap (300Hz - 3kHz)
    const snareBand =
      snareEnergy *
      (gaussianWeight(pos, 0.32, 0.1) * 0.55 + gaussianWeight(pos, 0.66, 0.14) * 0.68);

    // Percussion / Tabla Mid-Punch (450Hz - 2kHz)
    const percBand = percEnergy * gaussianWeight(pos, 0.48, 0.12) * 0.62;

    // Melodic Lead / Vocal Presence (moves smoothly with the track's 16-step motif)
    const melodyBand =
      melodyEnergy *
      (gaussianWeight(pos, melodyCenter, 0.11) * 0.72 +
        gaussianWeight(pos, Math.min(0.92, melodyCenter + 0.2), 0.08) * 0.32);

    // Hi-Hat & High-Frequency Shimmer (5kHz - 14kHz)
    const trebleTilt = 0.55 + brightness * 0.65;
    const hatBand =
      hatEnergy * gaussianWeight(pos, 0.85, 0.15) * 0.78 * trebleTilt +
      (0.1 + 0.08 * Math.sin(stepFloat * 2.2 + i * 1.45 + seedPhase)) *
        gaussianWeight(pos, 0.9, 0.16) *
        trebleTilt;

    // Natural per-bin micro-ripple for realistic FFT granularity
    const binRipple =
      0.92 +
      0.08 * Math.sin(stepFloat * 1.35 + i * 2.17 + seedPhase) +
      0.05 * Math.cos(stepFloat * 0.85 - i * 1.63);

    const rawLevel =
      (0.13 + subBand + bassBand + padFloor + snareBand + percBand + melodyBand + hatBand) *
      binRipple *
      boost;

    bars.push(clamp01(rawLevel));
  }

  const beatPulse = clamp01(kickEnergy * 0.7 + snareEnergy * 0.3);
  return { bars, stepIndex, beatPulse };
}

/**
 * Applies fast attack / smooth release exponential damping between frames (frame-rate independent).
 */
export function smoothSpectrumLevels(
  previous: readonly number[],
  target: readonly number[],
  dtMs: number
): number[] {
  const safeDt = Math.max(0, Math.min(120, dtMs));
  const attackAlpha = 1 - Math.exp(-safeDt / 26); // ~26ms snappy transient rise
  const releaseAlpha = 1 - Math.exp(-safeDt / 115); // ~115ms musical falloff

  return target.map((nextVal, idx) => {
    const prevVal = previous[idx] ?? 0;
    const alpha = nextVal >= prevVal ? attackAlpha : releaseAlpha;
    return clamp01(prevVal + (nextVal - prevVal) * alpha);
  });
}

/**
 * Maintains floating studio peak-hold caps above each frequency bar with smooth gravity decay.
 */
export function updatePeakHolds(
  previousPeaks: readonly number[],
  currentBars: readonly number[],
  dtMs: number
): number[] {
  const safeDtSec = Math.max(0, Math.min(0.15, dtMs / 1000));
  const fallPerSec = 0.42;

  return currentBars.map((barVal, idx) => {
    const prevPeak = previousPeaks[idx] ?? barVal;
    if (barVal >= prevPeak) {
      return clamp01(barVal);
    }
    return clamp01(Math.max(barVal, prevPeak - fallPerSec * safeDtSec));
  });
}
