/**
 * Host Audio Engine for WePlay `/host/:venueSlug`.
 *
 * 1. SimulatedVenueAudio: Multi-instrument procedural Web Audio API venue deck
 *    (drums, tabla/percussion, bass, Rhodes/pad harmony, melodic lead with echo,
 *    optional room warmth/vinyl crackle, smooth track crossfade, seek support,
 *    and live FFT AnalyserNode spectrum feed) designed to mirror real Spotify
 *    Web Playback SDK behavior before Spotify API credentials are connected.
 * 2. SpotifySdkBridge: Official Spotify Web Playback SDK loader & playback
 *    controller when the venue links its host Spotify Premium account.
 */

import {
  midiToHz,
  resolveTrackAudioProfile,
  type ResolvedTrackAudioProfile,
  type SoundscapeOverride,
  type TrackAudioHint,
} from './simAudioProfiles';

export interface SimulatedPlayOptions {
  positionMs?: number;
  isPriority?: boolean;
  crossfade?: boolean;
}

export class SimulatedVenueAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private trackGain: GainNode | null = null;
  private masterFilter: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private delayWet: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private vinylSource: AudioBufferSourceNode | null = null;
  private vinylGain: GainNode | null = null;

  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private nextStepTime = 0;
  private currentStep = 0; // 0..63 (4 bars * 16 sixteenth notes)
  private activeProfile: ResolvedTrackAudioProfile | null = null;
  private activeTrackHint: TrackAudioHint | null = null;

  private styleOverride: SoundscapeOverride = 'auto';
  private crossfadeEnabled = true;
  private roomWarmthEnabled = true;
  private volume = 0.34;
  private muted = false;
  private playing = false;
  private fftScratch: Uint8Array<ArrayBuffer> | null = null;

  public unlock(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      if (!this.ctx) {
        const ctx = new AudioCtx();
        this.ctx = ctx;

        // Master chain: trackGain -> compressor -> masterFilter -> analyser -> masterGain -> destination
        this.trackGain = ctx.createGain();
        this.trackGain.gain.value = 1;

        this.compressor = ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -16;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 4;
        this.compressor.attack.value = 0.008;
        this.compressor.release.value = 0.18;

        this.masterFilter = ctx.createBiquadFilter();
        this.masterFilter.type = 'lowpass';
        this.masterFilter.frequency.value = 2600;
        this.masterFilter.Q.value = 0.7;

        this.analyser = ctx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.76;
        this.fftScratch = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

        this.masterGain = ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : this.volume;

        // Subtle stereo-feel echo send for lead & plucks
        this.delayNode = ctx.createDelay(1.0);
        this.delayNode.delayTime.value = 0.28;
        this.delayFeedback = ctx.createGain();
        this.delayFeedback.gain.value = 0.26;
        this.delayWet = ctx.createGain();
        this.delayWet.gain.value = 0.22;

        this.delayNode.connect(this.delayFeedback);
        this.delayFeedback.connect(this.delayNode);
        this.delayNode.connect(this.delayWet);
        this.delayWet.connect(this.trackGain);

        this.trackGain.connect(this.compressor);
        this.compressor.connect(this.masterFilter);
        this.masterFilter.connect(this.analyser);
        this.analyser.connect(this.masterGain);
        this.masterGain.connect(ctx.destination);

        this.noiseBuffer = this.createNoiseBuffer(ctx, 2.0);
      }

      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return true;
    } catch {
      return false;
    }
  }

  public getActiveProfile(): ResolvedTrackAudioProfile | null {
    return this.activeProfile;
  }

  public setVolume(nextVolume: number): void {
    this.volume = Math.max(0, Math.min(1, nextVolume));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public setStyleOverride(nextOverride: SoundscapeOverride): ResolvedTrackAudioProfile | null {
    this.styleOverride = nextOverride;
    if (this.activeTrackHint) {
      this.activeProfile = resolveTrackAudioProfile(this.activeTrackHint, this.styleOverride);
      this.applyProfileMasterSettings(this.activeProfile);
      return this.activeProfile;
    }
    return null;
  }

  public setCrossfadeEnabled(enabled: boolean): void {
    this.crossfadeEnabled = enabled;
  }

  public setRoomWarmthEnabled(enabled: boolean): void {
    this.roomWarmthEnabled = enabled;
    this.updateVinylLayer();
  }

  /**
   * Starts (or crossfades into) a full procedural musical arrangement tailored to the track.
   */
  public playTrack(hint: TrackAudioHint, opts: SimulatedPlayOptions = {}): ResolvedTrackAudioProfile {
    this.activeTrackHint = hint;
    const profile = resolveTrackAudioProfile(hint, this.styleOverride);
    this.activeProfile = profile;
    this.playing = true;

    this.unlock();
    this.applyProfileMasterSettings(profile);

    // Derive initial bar/step offset from positionMs (just like Spotify SDK seek-on-start)
    const stepDurationSec = 60 / profile.bpm / 4;
    const posSec = Math.max(0, (opts.positionMs ?? 0) / 1000);
    this.currentStep = Math.floor(posSec / stepDurationSec) % 64;

    if (this.ctx && this.trackGain) {
      const now = this.ctx.currentTime;
      const shouldCrossfade = opts.crossfade ?? this.crossfadeEnabled;
      this.trackGain.gain.cancelScheduledValues(now);
      if (shouldCrossfade) {
        this.trackGain.gain.setValueAtTime(0.08, now);
        this.trackGain.gain.linearRampToValueAtTime(1.0, now + 0.85);
      } else {
        this.trackGain.gain.setValueAtTime(1.0, now);
      }
      if (opts.isPriority) {
        this.playPriorityStinger(now + 0.03);
      }
      this.nextStepTime = now + 0.05;
    }

    this.updateVinylLayer();
    this.startSchedulerLoop();
    return profile;
  }

  /**
   * Backwards-compatible alias for starting playback from a simple track ID seed.
   */
  public startTrackPulse(seedStr: string): void {
    this.playTrack({ spotifyTrackId: seedStr });
  }

  public seek(positionMs: number): void {
    if (!this.activeProfile) return;
    const stepDurationSec = 60 / this.activeProfile.bpm / 4;
    const posSec = Math.max(0, positionMs / 1000);
    this.currentStep = Math.floor(posSec / stepDurationSec) % 64;
    if (this.ctx && this.trackGain && this.playing) {
      const now = this.ctx.currentTime;
      this.trackGain.gain.cancelScheduledValues(now);
      this.trackGain.gain.setValueAtTime(0.35, now);
      this.trackGain.gain.linearRampToValueAtTime(1.0, now + 0.18);
      this.nextStepTime = now + 0.03;
    }
  }

  public resume(): void {
    if (!this.activeTrackHint) return;
    this.playing = true;
    this.unlock();
    if (this.ctx) {
      this.nextStepTime = this.ctx.currentTime + 0.04;
    }
    this.updateVinylLayer();
    this.startSchedulerLoop();
  }

  public pause(): void {
    this.playing = false;
    this.stopSchedulerLoop();
    this.stopVinylLayer();
  }

  public destroy(): void {
    this.playing = false;
    this.stopSchedulerLoop();
    this.stopVinylLayer();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
      this.trackGain = null;
      this.masterFilter = null;
      this.compressor = null;
      this.analyser = null;
      this.delayNode = null;
      this.delayFeedback = null;
      this.delayWet = null;
      this.noiseBuffer = null;
      this.fftScratch = null;
    }
  }

  /**
   * Returns live normalized FFT spectrum bar heights (0.12 .. 1.0) for the Host equalizer UI.
   */
  public getFrequencyBars(barCount = 12): number[] {
    if (!this.playing || this.muted) {
      return Array.from({ length: barCount }, () => 0.12);
    }

    if (this.analyser && this.fftScratch && this.ctx && this.ctx.state === 'running') {
      this.analyser.getByteFrequencyData(this.fftScratch);
      let energySum = 0;
      for (let i = 0; i < this.fftScratch.length; i += 1) {
        energySum += this.fftScratch[i];
      }
      if (energySum > 8) {
        // Perceptual logarithmic bin distribution across musical range (~90Hz .. ~8.5kHz)
        const maxBin = Math.min(this.fftScratch.length - 1, 46);
        const bars: number[] = [];
        for (let b = 0; b < barCount; b += 1) {
          const t0 = b / barCount;
          const t1 = (b + 1) / barCount;
          const start = Math.max(0, Math.floor(Math.pow(maxBin, t0)) - 1);
          const end = Math.max(start + 1, Math.min(this.fftScratch.length, Math.ceil(Math.pow(maxBin, t1))));
          let peak = 0;
          for (let j = start; j < end; j += 1) {
            if (this.fftScratch[j] > peak) peak = this.fftScratch[j];
          }
          // Gentle perceptual treble tilt so warm low-pass chords/melody/hats animate higher bars naturally
          const tilt = 0.92 + (b / barCount) * 0.95;
          const normalized = Math.min(1, Math.max(0.14, (peak / 255) * 1.15 * tilt));
          bars.push(normalized);
        }
        return bars;
      }
    }

    // Fallback smooth groove envelope when AudioContext hasn't resumed yet (e.g. headless preview)
    const nowSec = performance.now() / 1000;
    const bpm = this.activeProfile?.bpm ?? 108;
    const beatPhase = (nowSec * bpm) / 60;
    return Array.from({ length: barCount }, (_, i) => {
      const wave =
        0.5 +
        0.35 * Math.sin(beatPhase * Math.PI * (i < 4 ? 2 : 1) + i * 0.7) +
        0.15 * Math.cos(beatPhase * Math.PI * 0.5 + i * 1.3);
      return Math.min(1, Math.max(0.16, wave));
    });
  }

  private applyProfileMasterSettings(profile: ResolvedTrackAudioProfile): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.masterFilter) {
      this.masterFilter.frequency.setTargetAtTime(
        Math.max(1200, profile.preset.filterCutoffHz * 2.1),
        now,
        0.12
      );
    }
    if (this.delayNode) {
      // Dotted-eighth echo synced to track BPM!
      const dottedEighthSec = (60 / profile.bpm) * 0.75;
      this.delayNode.delayTime.setTargetAtTime(Math.min(0.65, dottedEighthSec), now, 0.1);
    }
    this.updateVinylLayer();
  }

  private startSchedulerLoop(): void {
    this.stopSchedulerLoop();
    this.schedulerTimer = setInterval(() => {
      this.scheduleAhead();
    }, 25);
  }

  private stopSchedulerLoop(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private scheduleAhead(): void {
    if (!this.playing || !this.ctx || !this.activeProfile || this.ctx.state !== 'running') {
      return;
    }
    const lookaheadSec = 0.12;
    const stepDurationSec = 60 / this.activeProfile.bpm / 4;

    // Catch up cleanly if browser tab was backgrounded
    if (this.nextStepTime < this.ctx.currentTime - 0.35) {
      this.nextStepTime = this.ctx.currentTime + 0.04;
    }

    while (this.nextStepTime < this.ctx.currentTime + lookaheadSec) {
      const stepInBar = this.currentStep % 16;
      const swingOffset = stepInBar % 2 === 1 ? stepDurationSec * this.activeProfile.preset.swing : 0;
      this.triggerStep(this.currentStep, this.nextStepTime + swingOffset, stepDurationSec);
      this.nextStepTime += stepDurationSec;
      this.currentStep = (this.currentStep + 1) % 64;
    }
  }

  private triggerStep(globalStep: number, time: number, stepDur: number): void {
    if (!this.ctx || !this.trackGain || !this.activeProfile) return;
    const { preset, transposeSemitones, chordStartOffset, melodyMotif } = this.activeProfile;
    const barIndex = Math.floor(globalStep / 16) % preset.chords.length;
    const stepInBar = globalStep % 16;
    const chordIdx =
      (((barIndex + chordStartOffset) % preset.chords.length) + preset.chords.length) %
      preset.chords.length;
    const chord = preset.chords[chordIdx];
    const rootMidi = chord[0] + transposeSemitones;

    // 1. Drums & Percussion
    const kickVel = preset.kickPattern[stepInBar] ?? 0;
    if (kickVel > 0) {
      this.playKick(time, kickVel);
    }
    const snareVel = preset.snarePattern[stepInBar] ?? 0;
    if (snareVel > 0) {
      this.playSnare(time, snareVel);
    }
    const hatVel = preset.hatPattern[stepInBar] ?? 0;
    if (hatVel > 0) {
      this.playHat(time, hatVel, preset.id === 'jazz_velvet');
    }
    const percVel = preset.percPattern[stepInBar] ?? 0;
    if (percVel > 0) {
      this.playPercussion(time, percVel, preset.id === 'bollywood_groove', rootMidi);
    }

    // 2. Bassline
    const bassVel = preset.bassPattern[stepInBar] ?? 0;
    if (bassVel > 0) {
      // Walking or groovy fifth/octave motion on late-bar hits
      let bassMidi = rootMidi - 12;
      if (preset.id === 'jazz_velvet' && stepInBar === 4) bassMidi += 4;
      else if (preset.id === 'jazz_velvet' && stepInBar === 8) bassMidi += 7;
      else if (preset.id === 'jazz_velvet' && stepInBar === 12) bassMidi += 5;
      else if (stepInBar === 14 || stepInBar === 15) bassMidi += 7;
      else if (stepInBar === 6 && preset.id === 'deep_house') bassMidi += 12;

      this.playBass(time, midiToHz(bassMidi), stepDur * 1.9, bassVel, preset.bassWave);
    }

    // 3. Chord Harmony Pad / Stabs
    const isHouseStab =
      (preset.id === 'deep_house' || preset.id === 'club_anthem') &&
      (stepInBar === 0 || stepInBar === 6 || stepInBar === 10);
    if (stepInBar === 0 || isHouseStab) {
      const chordDur = isHouseStab ? stepDur * 2.4 : stepDur * 15.2;
      const chordGain = isHouseStab ? 0.055 : 0.048;
      this.playChordVoicing(
        time,
        chord.map((m) => midiToHz(m + transposeSemitones)),
        chordDur,
        chordGain,
        preset.padWave,
        preset.filterCutoffHz
      );
    }

    // 4. Melodic Lead / Arpeggio Motif
    const arpVel = preset.arpPattern[stepInBar] ?? 0;
    if (arpVel > 0) {
      const motifIndex = melodyMotif[stepInBar] ?? 0;
      const semitoneOffset = preset.scaleOffsets[motifIndex % preset.scaleOffsets.length] ?? 0;
      const leadMidi = rootMidi + 12 + semitoneOffset;
      this.playLeadNote(
        time,
        midiToHz(leadMidi),
        stepDur * (preset.id === 'indie_acoustic' ? 2.8 : 1.7),
        arpVel,
        preset.leadWave,
        preset.filterCutoffHz * 1.65
      );
    }
  }

  private playKick(time: number, velocity: number): void {
    if (!this.ctx || !this.trackGain) return;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, time);
    osc.frequency.exponentialRampToValueAtTime(44, time + 0.11);

    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(0.36 * velocity, time + 0.006);
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.24);

    osc.connect(env);
    env.connect(this.trackGain);
    osc.start(time);
    osc.stop(time + 0.26);
  }

  private playSnare(time: number, velocity: number): void {
    if (!this.ctx || !this.trackGain || !this.noiseBuffer) return;

    // Noise snap
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1750, time);
    filter.Q.value = 1.1;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.18 * velocity, time);
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.15);

    noise.connect(filter);
    filter.connect(env);
    env.connect(this.trackGain);
    noise.start(time);
    noise.stop(time + 0.17);

    // Body tone
    const body = this.ctx.createOscillator();
    const bodyEnv = this.ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(195, time);
    body.frequency.exponentialRampToValueAtTime(110, time + 0.07);
    bodyEnv.gain.setValueAtTime(0.11 * velocity, time);
    bodyEnv.gain.exponentialRampToValueAtTime(0.001, time + 0.09);

    body.connect(bodyEnv);
    bodyEnv.connect(this.trackGain);
    body.start(time);
    body.stop(time + 0.1);
  }

  private playHat(time: number, velocity: number, isRide: boolean): void {
    if (!this.ctx || !this.trackGain || !this.noiseBuffer) return;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(isRide ? 5200 : 7200, time);

    const env = this.ctx.createGain();
    const dur = isRide ? 0.18 : 0.055;
    env.gain.setValueAtTime(0.08 * velocity, time);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);

    noise.connect(hp);
    hp.connect(env);
    env.connect(this.trackGain);
    noise.start(time);
    noise.stop(time + dur + 0.02);
  }

  private playPercussion(time: number, velocity: number, isTabla: boolean, rootMidi: number): void {
    if (!this.ctx || !this.trackGain) return;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = isTabla ? 'sine' : 'triangle';

    const baseHz = isTabla ? midiToHz(rootMidi) * 0.95 : 320;
    osc.frequency.setValueAtTime(isTabla ? baseHz * 1.38 : baseHz * 1.25, time);
    osc.frequency.exponentialRampToValueAtTime(baseHz, time + (isTabla ? 0.09 : 0.05));

    env.gain.setValueAtTime(0.14 * velocity, time);
    env.gain.exponentialRampToValueAtTime(0.001, time + (isTabla ? 0.19 : 0.1));

    osc.connect(env);
    env.connect(this.trackGain);
    osc.start(time);
    osc.stop(time + 0.22);
  }

  private playBass(
    time: number,
    freq: number,
    dur: number,
    velocity: number,
    wave: OscillatorType
  ): void {
    if (!this.ctx || !this.trackGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();

    osc.type = wave;
    osc.frequency.setValueAtTime(freq, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, time);
    filter.frequency.exponentialRampToValueAtTime(180, time + dur);

    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(0.22 * velocity, time + 0.015);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.trackGain);
    osc.start(time);
    osc.stop(time + dur + 0.03);
  }

  private playChordVoicing(
    time: number,
    freqs: readonly number[],
    dur: number,
    peakGain: number,
    wave: OscillatorType,
    cutoffHz: number
  ): void {
    if (!this.ctx || !this.trackGain) return;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz * 1.15, time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(380, cutoffHz * 0.65), time + dur);
    filter.connect(this.trackGain);

    for (let i = 0; i < freqs.length; i += 1) {
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freqs[i], time);
      // Slight chorus detune for warm analog Rhodes/pad width
      osc.detune.setValueAtTime((i % 2 === 0 ? 1 : -1) * 4.5, time);

      const attack = Math.min(0.18, dur * 0.2);
      env.gain.setValueAtTime(0.0005, time);
      env.gain.linearRampToValueAtTime(peakGain, time + attack);
      env.gain.exponentialRampToValueAtTime(0.0005, time + dur);

      osc.connect(env);
      env.connect(filter);
      osc.start(time);
      osc.stop(time + dur + 0.04);
    }
  }

  private playLeadNote(
    time: number,
    freq: number,
    dur: number,
    velocity: number,
    wave: OscillatorType,
    cutoffHz: number
  ): void {
    if (!this.ctx || !this.trackGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();

    osc.type = wave;
    osc.frequency.setValueAtTime(freq, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(3400, cutoffHz), time);
    filter.Q.value = 1.4;

    env.gain.setValueAtTime(0.0008, time);
    env.gain.linearRampToValueAtTime(0.075 * velocity, time + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0008, time + dur);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.trackGain);
    if (this.delayNode) {
      env.connect(this.delayNode);
    }

    osc.start(time);
    osc.stop(time + dur + 0.03);
  }

  /**
   * Subtle 2-note warm chime when a paid Priority / Aux War track takes over the deck.
   */
  private playPriorityStinger(time: number): void {
    if (!this.ctx || !this.trackGain) return;
    const notes = [587.33, 880.0]; // D5 -> A5
    notes.forEach((hz, idx) => {
      if (!this.ctx || !this.trackGain) return;
      const start = time + idx * 0.09;
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, start);
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(0.08, start + 0.015);
      env.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(env);
      env.connect(this.trackGain);
      if (this.delayNode) env.connect(this.delayNode);
      osc.start(start);
      osc.stop(start + 0.38);
    });
  }

  private updateVinylLayer(): void {
    if (!this.ctx || !this.trackGain || !this.playing || !this.roomWarmthEnabled) {
      this.stopVinylLayer();
      return;
    }
    const level = this.activeProfile?.preset.vinylNoiseLevel ?? 0.008;
    if (level <= 0) {
      this.stopVinylLayer();
      return;
    }

    if (!this.vinylSource) {
      const buffer = this.createVinylBuffer(this.ctx, 3.0);
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1800;
      bp.Q.value = 0.8;

      const gain = this.ctx.createGain();
      gain.gain.value = level;

      src.connect(bp);
      bp.connect(gain);
      gain.connect(this.trackGain);
      src.start();

      this.vinylSource = src;
      this.vinylGain = gain;
    } else if (this.vinylGain) {
      this.vinylGain.gain.setTargetAtTime(level, this.ctx.currentTime, 0.15);
    }
  }

  private stopVinylLayer(): void {
    if (this.vinylSource) {
      try {
        this.vinylSource.stop();
        this.vinylSource.disconnect();
      } catch {
        // ignore
      }
      this.vinylSource = null;
    }
    if (this.vinylGain) {
      try {
        this.vinylGain.disconnect();
      } catch {
        // ignore
      }
      this.vinylGain = null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createVinylBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      // Soft pink-ish dust + occasional tiny crackle pop
      const dust = (Math.random() * 2 - 1) * 0.18;
      const pop = Math.random() > 0.9992 ? (Math.random() * 2 - 1) * 1.4 : 0;
      data[i] = dust + pop;
    }
    return buffer;
  }
}

export interface SpotifyPlayerInstance {
  connect: () => Promise<boolean>;
  disconnect: () => void;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  seek?: (positionMs: number) => Promise<void>;
  setVolume: (volume: number) => Promise<void>;
  addListener: (event: string, cb: (payload: Record<string, unknown>) => void) => void;
}

declare global {
  interface Window {
    Spotify?: {
      Player: new (opts: {
        name: string;
        getOAuthToken: (cb: (token: string) => void) => void;
        volume?: number;
      }) => SpotifyPlayerInstance;
    };
    onSpotifyWebPlaybackSDKReady?: () => void;
  }
}

export function loadSpotifyWebPlaybackSdk(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window unavailable.'));
  }
  if (window.Spotify?.Player) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-weplay-spotify-sdk="1"]');
    const timeout = window.setTimeout(() => {
      reject(new Error('Timed out loading Spotify Web Playback SDK.'));
    }, 12_000);

    window.onSpotifyWebPlaybackSDKReady = () => {
      window.clearTimeout(timeout);
      resolve();
    };

    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://sdk.scdn.co/spotify-player.js';
      script.async = true;
      script.dataset.weplaySpotifySdk = '1';
      script.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('Failed to load Spotify Web Playback SDK script.'));
      };
      document.body.appendChild(script);
    }
  });
}

export async function startSpotifyDevicePlayback(opts: {
  accessToken: string;
  deviceId: string;
  spotifyUri: string;
  positionMs?: number;
}): Promise<boolean> {
  const resp = await fetch(
    `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(opts.deviceId)}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${opts.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        uris: [opts.spotifyUri],
        position_ms: opts.positionMs ?? 0,
      }),
    }
  );
  return resp.ok || resp.status === 204;
}
