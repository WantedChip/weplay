/**
 * Pure soundscape & musical profile definitions for WePlay's Simulated Venue Audio engine.
 *
 * Maps any queued track's metadata (vibeTag, title, artist, bpm, spotifyTrackId) into a
 * distinct multi-instrument procedural groove (chord progression, scale, bass pattern,
 * drum kit groove, tempo, timbre, and stereo warmth) so every song in the venue catalog
 * feels rich, distinct, and close to real Spotify speaker playback.
 */

export type SoundscapeId =
  | 'indie_acoustic'
  | 'lofi_cafe'
  | 'bollywood_groove'
  | 'deep_house'
  | 'club_anthem'
  | 'jazz_velvet';

export type SoundscapeOverride = 'auto' | SoundscapeId;

export interface TrackAudioHint {
  spotifyTrackId: string;
  title?: string;
  artist?: string;
  vibeTag?: string;
  bpm?: number;
}

export interface SoundscapePreset {
  id: SoundscapeId;
  label: string;
  shortLabel: string;
  description: string;
  defaultBpm: number;
  minBpm: number;
  maxBpm: number;
  swing: number; // 0 .. 0.16 (16th-note swing amount)
  padWave: OscillatorType;
  leadWave: OscillatorType;
  bassWave: OscillatorType;
  filterCutoffHz: number;
  vinylNoiseLevel: number; // 0 .. 0.03
  /** 4-bar chord progressions as MIDI note numbers */
  chords: readonly (readonly number[])[];
  /** Melodic scale intervals (semitones above root) */
  scaleOffsets: readonly number[];
  /** 16-step percussion & rhythm grids (1 = hit, 0 = rest, 0.5 = ghost note) */
  kickPattern: readonly number[];
  snarePattern: readonly number[];
  hatPattern: readonly number[];
  percPattern: readonly number[];
  bassPattern: readonly number[];
  arpPattern: readonly number[];
}

export const SOUNDSCAPE_PRESETS: Record<SoundscapeId, SoundscapePreset> = {
  indie_acoustic: {
    id: 'indie_acoustic',
    label: 'Indie Acoustic',
    shortLabel: 'Acoustic',
    description: 'Warm fingerpicked plucks, mellow sub-bass & soft brushed shaker',
    defaultBpm: 94,
    minBpm: 82,
    maxBpm: 108,
    swing: 0.04,
    padWave: 'triangle',
    leadWave: 'triangle',
    bassWave: 'sine',
    filterCutoffHz: 1150,
    vinylNoiseLevel: 0.008,
    // Cmaj7 -> Am7 -> Fmaj7 -> G6
    chords: [
      [60, 64, 67, 71],
      [57, 60, 64, 67],
      [53, 57, 60, 64],
      [55, 59, 62, 64],
    ],
    scaleOffsets: [0, 2, 4, 7, 9, 12, 14, 16],
    kickPattern: [0.85, 0, 0, 0, 0, 0, 0.6, 0, 0.8, 0, 0, 0, 0, 0, 0.4, 0],
    snarePattern: [0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0.55, 0, 0, 0],
    hatPattern: [0.4, 0, 0.3, 0, 0.45, 0, 0.3, 0.25, 0.4, 0, 0.3, 0, 0.45, 0, 0.35, 0],
    percPattern: [0, 0, 0, 0.35, 0, 0, 0, 0, 0, 0, 0.35, 0, 0, 0, 0, 0.3],
    bassPattern: [1, 0, 0, 0, 0, 0, 0.7, 0, 0.85, 0, 0, 0, 0, 0, 0.6, 0],
    arpPattern: [1, 0, 0.75, 0, 0.8, 0, 0.7, 0, 0.9, 0, 0.7, 0, 0.8, 0, 0.65, 0],
  },

  lofi_cafe: {
    id: 'lofi_cafe',
    label: 'Lo-Fi Café',
    shortLabel: 'Lo-Fi',
    description: 'Dusty Rhodes 9th chords, swung boom-bap groove & gentle vinyl warmth',
    defaultBpm: 84,
    minBpm: 74,
    maxBpm: 94,
    swing: 0.12,
    padWave: 'sine',
    leadWave: 'sine',
    bassWave: 'triangle',
    filterCutoffHz: 780,
    vinylNoiseLevel: 0.018,
    // Dm9 -> G13 -> Cmaj9 -> A7alt
    chords: [
      [50, 53, 57, 60, 64],
      [55, 59, 62, 64, 69],
      [48, 52, 55, 59, 62],
      [57, 61, 64, 67, 71],
    ],
    scaleOffsets: [0, 2, 3, 5, 7, 10, 12, 14],
    kickPattern: [0.95, 0, 0, 0, 0, 0, 0, 0.65, 0, 0, 0.85, 0, 0, 0, 0, 0],
    snarePattern: [0, 0, 0, 0, 0.8, 0, 0, 0, 0, 0, 0, 0, 0.85, 0, 0, 0.25],
    hatPattern: [0.45, 0, 0.35, 0.2, 0.5, 0, 0.35, 0, 0.45, 0, 0.35, 0.25, 0.5, 0, 0.3, 0],
    percPattern: [0, 0, 0, 0, 0, 0, 0.3, 0, 0, 0, 0, 0, 0, 0, 0.35, 0],
    bassPattern: [1, 0, 0, 0, 0, 0, 0, 0.7, 0, 0, 0.9, 0, 0, 0, 0, 0],
    arpPattern: [0.7, 0, 0, 0.6, 0, 0, 0.75, 0, 0, 0.6, 0, 0, 0.7, 0, 0.55, 0],
  },

  bollywood_groove: {
    id: 'bollywood_groove',
    label: 'Bollywood Groove',
    shortLabel: 'Bollywood',
    description: 'Syncopated tabla percussion, lush strings & melodic pentatonic hook',
    defaultBpm: 112,
    minBpm: 98,
    maxBpm: 124,
    swing: 0.03,
    padWave: 'triangle',
    leadWave: 'sine',
    bassWave: 'triangle',
    filterCutoffHz: 1450,
    vinylNoiseLevel: 0.005,
    // Am -> G -> F -> E7
    chords: [
      [57, 60, 64, 69],
      [55, 59, 62, 67],
      [53, 57, 60, 65],
      [52, 56, 59, 64],
    ],
    scaleOffsets: [0, 2, 3, 5, 7, 8, 10, 12],
    kickPattern: [1, 0, 0, 0.55, 0, 0, 0.85, 0, 1, 0, 0, 0.55, 0, 0, 0.8, 0],
    snarePattern: [0, 0, 0, 0, 0.75, 0, 0, 0, 0, 0, 0, 0, 0.8, 0, 0, 0],
    hatPattern: [0.45, 0.25, 0.45, 0.25, 0.55, 0.25, 0.45, 0.25, 0.45, 0.25, 0.45, 0.25, 0.55, 0.25, 0.45, 0.3],
    percPattern: [0.7, 0, 0.55, 0.75, 0, 0.6, 0, 0.55, 0.7, 0, 0.55, 0.8, 0, 0.6, 0.5, 0.65],
    bassPattern: [1, 0, 0, 0.65, 0, 0, 0.85, 0, 1, 0, 0, 0.65, 0, 0, 0.75, 0],
    arpPattern: [0.9, 0, 0.7, 0.65, 0, 0.8, 0, 0.6, 0.9, 0, 0.7, 0.65, 0, 0.85, 0.6, 0],
  },

  deep_house: {
    id: 'deep_house',
    label: 'Deep House',
    shortLabel: 'Deep House',
    description: 'Four-on-the-floor kick, off-beat hats, pumping synth stabs & groove bass',
    defaultBpm: 122,
    minBpm: 114,
    maxBpm: 128,
    swing: 0.06,
    padWave: 'sawtooth',
    leadWave: 'triangle',
    bassWave: 'sawtooth',
    filterCutoffHz: 1100,
    vinylNoiseLevel: 0.004,
    // Fm9 -> DbMaj7 -> Bbm7 -> C7sus4
    chords: [
      [53, 56, 60, 63, 67],
      [49, 53, 56, 60, 65],
      [46, 49, 53, 56, 60],
      [48, 53, 55, 58, 63],
    ],
    scaleOffsets: [0, 3, 5, 7, 10, 12, 15, 17],
    kickPattern: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    snarePattern: [0, 0, 0, 0, 0.8, 0, 0, 0, 0, 0, 0, 0, 0.85, 0, 0, 0],
    hatPattern: [0.25, 0, 0.8, 0, 0.25, 0, 0.8, 0.25, 0.25, 0, 0.8, 0, 0.25, 0, 0.85, 0.3],
    percPattern: [0, 0, 0, 0.45, 0, 0, 0, 0, 0, 0.45, 0, 0, 0, 0, 0.45, 0],
    bassPattern: [0, 0, 0.9, 0.65, 0, 0, 0.85, 0, 0, 0, 0.9, 0.7, 0, 0, 0.85, 0.55],
    arpPattern: [0.8, 0, 0, 0.7, 0, 0, 0.85, 0, 0, 0.65, 0, 0.75, 0, 0, 0.8, 0],
  },

  club_anthem: {
    id: 'club_anthem',
    label: 'Friday Rush Club',
    shortLabel: 'Club',
    description: 'Punchy 808 drive, bright synth chord stabs & high-energy hook',
    defaultBpm: 126,
    minBpm: 118,
    maxBpm: 134,
    swing: 0.02,
    padWave: 'sawtooth',
    leadWave: 'square',
    bassWave: 'sawtooth',
    filterCutoffHz: 1850,
    vinylNoiseLevel: 0.0,
    // Em -> C -> G -> D
    chords: [
      [52, 55, 59, 64],
      [48, 52, 55, 60],
      [55, 59, 62, 67],
      [50, 54, 57, 62],
    ],
    scaleOffsets: [0, 2, 3, 5, 7, 10, 12, 14],
    kickPattern: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.6, 0],
    snarePattern: [0, 0, 0, 0, 0.95, 0, 0, 0, 0, 0, 0, 0, 0.95, 0, 0, 0.45],
    hatPattern: [0.4, 0.3, 0.85, 0.3, 0.4, 0.3, 0.85, 0.45, 0.4, 0.3, 0.85, 0.3, 0.4, 0.45, 0.9, 0.55],
    percPattern: [0, 0, 0.5, 0, 0, 0, 0.5, 0.4, 0, 0, 0.5, 0, 0, 0.4, 0.5, 0.6],
    bassPattern: [1, 0, 0.85, 0, 1, 0, 0.85, 0.65, 1, 0, 0.85, 0, 1, 0, 0.9, 0.7],
    arpPattern: [1, 0.6, 0.85, 0, 0.9, 0.6, 0.85, 0.7, 1, 0.6, 0.85, 0, 0.95, 0.7, 0.85, 0.75],
  },

  jazz_velvet: {
    id: 'jazz_velvet',
    label: 'Velvet Jazz',
    shortLabel: 'Jazz',
    description: 'Smooth Rhodes extensions, walking bassline & swinging ride cymbal',
    defaultBpm: 98,
    minBpm: 84,
    maxBpm: 112,
    swing: 0.14,
    padWave: 'sine',
    leadWave: 'triangle',
    bassWave: 'sine',
    filterCutoffHz: 980,
    vinylNoiseLevel: 0.014,
    // Ebmaj7 -> Cm9 -> Fm9 -> Bb13
    chords: [
      [51, 55, 58, 62],
      [48, 51, 55, 58, 62],
      [53, 56, 60, 63, 67],
      [46, 50, 53, 56, 63],
    ],
    scaleOffsets: [0, 2, 4, 7, 9, 11, 12, 14],
    kickPattern: [0.7, 0, 0, 0, 0, 0, 0, 0, 0.6, 0, 0, 0, 0, 0, 0.4, 0],
    snarePattern: [0, 0, 0, 0, 0.45, 0, 0, 0.25, 0, 0, 0, 0, 0.5, 0, 0, 0],
    hatPattern: [0.65, 0, 0, 0.4, 0.7, 0, 0.5, 0, 0.65, 0, 0, 0.4, 0.7, 0, 0.55, 0],
    percPattern: [0, 0, 0.25, 0, 0, 0, 0, 0, 0, 0, 0.25, 0, 0, 0, 0, 0.3],
    bassPattern: [0.95, 0, 0, 0, 0.9, 0, 0, 0, 0.95, 0, 0, 0, 0.9, 0, 0.5, 0],
    arpPattern: [0.7, 0, 0, 0.65, 0, 0.7, 0, 0, 0.65, 0, 0.75, 0, 0, 0.6, 0, 0],
  },
};

export const ALL_SOUNDSCAPE_IDS: readonly SoundscapeId[] = [
  'indie_acoustic',
  'lofi_cafe',
  'bollywood_groove',
  'deep_house',
  'club_anthem',
  'jazz_velvet',
];

export function hashTrackSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export interface ResolvedTrackAudioProfile {
  preset: SoundscapePreset;
  bpm: number;
  transposeSemitones: number;
  chordStartOffset: number;
  melodyMotif: readonly number[];
  seedHash: number;
}

/**
 * Deterministically resolves a soundscape preset, BPM, key transposition, and unique
 * 16-step melodic motif from track metadata (with optional Host override).
 */
export function resolveTrackAudioProfile(
  hint: TrackAudioHint,
  override: SoundscapeOverride = 'auto'
): ResolvedTrackAudioProfile {
  const seedHash = hashTrackSeed(`${hint.spotifyTrackId}|${hint.title ?? ''}|${hint.artist ?? ''}`);
  const combined = `${hint.vibeTag ?? ''} ${hint.title ?? ''} ${hint.artist ?? ''}`.toLowerCase();

  let presetId: SoundscapeId;
  if (override !== 'auto' && SOUNDSCAPE_PRESETS[override]) {
    presetId = override;
  } else if (/(house|electronic|techno|disco|sundowner|electro|edm|club mix|synth)/.test(combined)) {
    presetId = 'deep_house';
  } else if (/(party|anthem|dance|rush|friday|punjabi|hip.?hop|rap|banger|energy|upbeat|club)/.test(combined)) {
    presetId = 'club_anthem';
  } else if (/(bollywood|desi|hindi|pritam|arijit|rahman|retro|filmi|sufi|shreya|vishal|amit trivedi)/.test(combined)) {
    presetId = 'bollywood_groove';
  } else if (/(jazz|soul|r&b|velvet|late night|blues|bossa|sax)/.test(combined)) {
    presetId = 'jazz_velvet';
  } else if (/(lo-?fi|chillhop|study|downtempo|ambient|coffee|brew|chill|mellow)/.test(combined)) {
    presetId = 'lofi_cafe';
  } else if (/(indie|acoustic|folk|prateek|anuv|when chai|jasleen|ritviz|unplugged|guitar)/.test(combined)) {
    presetId = 'indie_acoustic';
  } else if (hint.bpm && hint.bpm >= 122) {
    presetId = 'club_anthem';
  } else if (hint.bpm && hint.bpm >= 114) {
    presetId = 'deep_house';
  } else if (hint.bpm && hint.bpm <= 88) {
    presetId = 'lofi_cafe';
  } else {
    presetId = ALL_SOUNDSCAPE_IDS[seedHash % ALL_SOUNDSCAPE_IDS.length];
  }

  const preset = SOUNDSCAPE_PRESETS[presetId];
  const rawBpm =
    typeof hint.bpm === 'number' && Number.isFinite(hint.bpm) && hint.bpm >= 60 && hint.bpm <= 180
      ? hint.bpm
      : preset.defaultBpm + ((seedHash % 9) - 4);
  const bpm = Math.max(preset.minBpm, Math.min(preset.maxBpm, Math.round(rawBpm)));

  // Transpose subtly (-3 to +4 semitones) so consecutive songs in the same vibe sit in different keys
  const transposeSemitones = ((seedHash >>> 4) % 8) - 3;
  const chordStartOffset = (seedHash >>> 8) % preset.chords.length;

  // Generate a memorable, musical 16-step scale index motif per track
  const scaleLen = preset.scaleOffsets.length;
  const melodyMotif: number[] = [];
  let state = seedHash || 1337;
  let lastIdx = state % Math.min(4, scaleLen);
  for (let step = 0; step < 16; step += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    if (step % 4 === 0) {
      // Anchor beat 1/2/3/4 on strong chord/pentatonic tones
      lastIdx = (state % 3) * 2 % scaleLen;
    } else {
      const delta = (state % 3) - 1; // smooth step-wise motion (-1, 0, +1)
      lastIdx = Math.max(0, Math.min(scaleLen - 1, lastIdx + delta));
    }
    melodyMotif.push(lastIdx);
  }

  return {
    preset,
    bpm,
    transposeSemitones,
    chordStartOffset,
    melodyMotif,
    seedHash,
  };
}
