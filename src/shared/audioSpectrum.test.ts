import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTrackSpectrumFrame,
  resolveTvTrackProfile,
  smoothSpectrumLevels,
  updatePeakHolds,
} from './audioSpectrum';
import { ALL_SOUNDSCAPE_IDS, SOUNDSCAPE_PRESETS } from '../lib/simAudioProfiles';

test('resolveTvTrackProfile returns null for empty input and deterministic profile for tracks', () => {
  assert.equal(resolveTvTrackProfile(null), null);

  const profileA = resolveTvTrackProfile({
    spotifyTrackId: 'trk_house_1',
    title: 'Sunset Terrace',
    artist: 'DJ Horizon',
    vibeTag: 'Deep House',
    bpm: 122,
  });
  const profileB = resolveTvTrackProfile({
    spotifyTrackId: 'trk_house_1',
    title: 'Sunset Terrace',
    artist: 'DJ Horizon',
    vibeTag: 'Deep House',
    bpm: 122,
  });

  assert.ok(profileA && profileB);
  assert.equal(profileA.preset.id, 'deep_house');
  assert.equal(profileA.bpm, 122);
  assert.deepEqual(profileA.melodyMotif, profileB.melodyMotif);
});

test('computeTrackSpectrumFrame synchronizes sub-bass peaks with kick beats and stays bounded [0, 1]', () => {
  const houseProfile = resolveTvTrackProfile({
    spotifyTrackId: 'trk_house_beat',
    title: 'Midnight Floor',
    artist: 'Club Collective',
    vibeTag: 'Deep House',
    bpm: 120, // 120 BPM => 16th note = 125ms
  });
  assert.ok(houseProfile);

  // Step 0 (0ms) is a four-on-the-floor kick hit (kickPattern[0] = 1); Step 1 (125ms) has no kick
  const onKick = computeTrackSpectrumFrame({
    profile: houseProfile,
    elapsedMs: 10,
    isPlaying: true,
    barCount: 32,
  });
  const offKick = computeTrackSpectrumFrame({
    profile: houseProfile,
    elapsedMs: 210, // late into step 1 rest
    isPlaying: true,
    barCount: 32,
  });

  assert.equal(onKick.bars.length, 32);
  assert.equal(onKick.stepIndex, 0);
  assert.ok(onKick.beatPulse > offKick.beatPulse, 'Kick step must yield higher beat pulse than rest step');

  // Sub-bass average (first 4 bars) should be noticeably higher on kick transient
  const subAvg = (bars: number[]) => bars.slice(0, 4).reduce((s, v) => s + v, 0) / 4;
  assert.ok(
    subAvg(onKick.bars) > subAvg(offKick.bars) + 0.12,
    `Expected strong kick sub-bass punch: onKick=${subAvg(onKick.bars)}, offKick=${subAvg(offKick.bars)}`
  );

  // Validate bounds across all 6 soundscape presets and multiple timestamps
  for (const presetId of ALL_SOUNDSCAPE_IDS) {
    const preset = SOUNDSCAPE_PRESETS[presetId];
    const prof = {
      preset,
      bpm: preset.defaultBpm,
      transposeSemitones: 0,
      chordStartOffset: 0,
      melodyMotif: [0, 2, 4, 3, 1, 5, 2, 0, 3, 4, 6, 2, 1, 3, 2, 0],
      seedHash: 4242,
    };
    for (const ms of [0, 145, 780, 4200, 31_500]) {
      const frame = computeTrackSpectrumFrame({
        profile: prof,
        elapsedMs: ms,
        isPlaying: true,
        barCount: 24,
      });
      assert.equal(frame.bars.length, 24);
      for (const val of frame.bars) {
        assert.ok(val >= 0 && val <= 1, `Bar value out of bounds [0,1]: ${val}`);
      }
    }
  }
});

test('computeTrackSpectrumFrame settles cleanly when paused or idle', () => {
  const profile = resolveTvTrackProfile({
    spotifyTrackId: 'trk_acoustic_1',
    title: 'Kasoor',
    artist: 'Prateek Kuhad',
    vibeTag: 'Indie Acoustic',
  });
  assert.ok(profile);

  const paused = computeTrackSpectrumFrame({
    profile,
    elapsedMs: 12_000,
    isPlaying: false,
    barCount: 20,
  });
  assert.equal(paused.beatPulse, 0);
  assert.ok(paused.bars.every((v) => v <= 0.12 && v >= 0.04));

  const idle = computeTrackSpectrumFrame({
    profile: null,
    elapsedMs: 0,
    isPlaying: false,
    barCount: 20,
    ambientTimeMs: 2500,
  });
  assert.equal(idle.beatPulse, 0);
  assert.ok(idle.bars.every((v) => v <= 0.15 && v >= 0.04));
});

test('smoothSpectrumLevels and updatePeakHolds handle attack, release, and peak decay accurately', () => {
  const prev = [0.2, 0.8];
  const target = [0.9, 0.2];
  const smoothed = smoothSpectrumLevels(prev, target, 32);

  // Attack should rise quickly; release should fall more gently
  const riseDelta = smoothed[0] - prev[0];
  const fallDelta = prev[1] - smoothed[1];
  assert.ok(riseDelta > 0.35, `Expected snappy attack rise, got ${riseDelta}`);
  assert.ok(fallDelta > 0 && fallDelta < riseDelta, `Expected smoother release fall than attack rise`);

  // Peak holds snap up immediately and drift downward smoothly
  const peaksUp = updatePeakHolds([0.4, 0.8], [0.85, 0.3], 50);
  assert.equal(peaksUp[0], 0.85);
  assert.ok(peaksUp[1] < 0.8 && peaksUp[1] > 0.75, `Expected gentle peak decay, got ${peaksUp[1]}`);
});
