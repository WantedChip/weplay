export interface SyncedLyricLine {
  timeMs: number;
  text: string;
}

export interface TrackLyricsPayload {
  spotifyTrackId: string;
  title: string;
  artist: string;
  synced: boolean;
  source: 'curated' | 'generated';
  lines: SyncedLyricLine[];
}

const CURATED_SINGALONG_LINES: Record<string, SyncedLyricLine[]> = {
  trk_01: [
    { timeMs: 0, text: 'Warm acoustic strums — grab your brew and sing along' },
    { timeMs: 16000, text: 'Jo bhi main kehna chahoon, barbaad kare alfaaz mere' },
    { timeMs: 36000, text: 'Ye dil mera, kasoor tera…' },
    { timeMs: 58000, text: 'Hands up at your table — chorus coming in' },
    { timeMs: 82000, text: 'Khoya raha, main teri baaton mein kahin' },
    { timeMs: 112000, text: 'Bridge swells — acoustic percussion & crowd hum' },
    { timeMs: 145000, text: 'Final chorus — sing it loud across the room' },
    { timeMs: 178000, text: 'Outro fade — next queued track crossfading soon' },
  ],
  trk_02: [
    { timeMs: 0, text: 'Clean electric guitar intro — The Local Train' },
    { timeMs: 18000, text: 'Khada hoon aaj bhi wahin, ke dil phir bekaraar hai' },
    { timeMs: 42000, text: 'Khada hoon aaj bhi wahin, tera hi intezaar hai' },
    { timeMs: 68000, text: 'Choo lo jo mujhe tum kabhi, kho na jaaun main raat din' },
    { timeMs: 98000, text: 'Drums kick in — full restobar sing-along' },
    { timeMs: 132000, text: 'Nazron mein tum ho base…' },
    { timeMs: 172000, text: 'Guitar solo & stadium chorus build' },
    { timeMs: 210000, text: 'Final refrain fading into the crowd' },
  ],
  trk_03: [
    { timeMs: 0, text: 'Soft piano chords opening the room' },
    { timeMs: 18000, text: 'Kahan hai waqt humein, haan dil bharne de' },
    { timeMs: 44000, text: 'Kho gaye hum kahan, rangon sa ye jahaan' },
    { timeMs: 74000, text: 'Tedhe medhe raaste hain, jaadui imaaratein hain' },
    { timeMs: 108000, text: 'Main bhi hoon, tu bhi hai yahaan' },
    { timeMs: 144000, text: 'Harmonies layer — café lights glowing' },
    { timeMs: 182000, text: 'Gentle acoustic close' },
  ],
  trk_04: [
    { timeMs: 0, text: 'Delicate acoustic plucking — Anuv Jain' },
    { timeMs: 18000, text: 'Haule se, dheeme se, mujhko baahon mein bhar lo na tum' },
    { timeMs: 46000, text: 'Narm si saanson mein, mujhko aahon mein bhar lo na tum' },
    { timeMs: 78000, text: 'Ab toh aaja tu, baarishein yun hi barasti rahein' },
    { timeMs: 114000, text: 'Quiet sway across the tables' },
    { timeMs: 152000, text: 'Final verse — acoustic guitar resonance' },
    { timeMs: 186000, text: 'Soft rainfall outro' },
  ],
  trk_05: [
    { timeMs: 0, text: 'Synth drop building — Ritviz on the deck' },
    { timeMs: 15000, text: 'Hum toh udd gaye, jab tum jhuke' },
    { timeMs: 38000, text: 'Bassline drops — hands in the air!' },
    { timeMs: 66000, text: 'Hum toh udd gaye, udd gaye, udd gaye' },
    { timeMs: 96000, text: 'Electro-folk hook — crowd bounce' },
    { timeMs: 130000, text: 'Final festival drop across the floor' },
    { timeMs: 162000, text: 'Percussive outro' },
  ],
  trk_28: [
    { timeMs: 0, text: 'High-energy brass & dhol intro — dance floor alert!' },
    { timeMs: 20000, text: 'Paan mein pudina dekha, naak ka nagina dekha' },
    { timeMs: 46000, text: 'Badtameez dil, badtameez dil, maane na maane na!' },
    { timeMs: 78000, text: 'Whole venue chanting the chorus' },
    { timeMs: 118000, text: 'Guitar riff & restobar anthem breakdown' },
    { timeMs: 162000, text: 'Peak energy hook — keep the Aux Wars rolling' },
    { timeMs: 215000, text: 'Big brass finale' },
  ],
};

export function resolveTrackLyrics(track: {
  spotifyTrackId: string;
  title: string;
  artist: string;
  durationMs: number;
}): TrackLyricsPayload {
  const curated = CURATED_SINGALONG_LINES[track.spotifyTrackId];
  if (curated) {
    return {
      spotifyTrackId: track.spotifyTrackId,
      title: track.title,
      artist: track.artist,
      synced: true,
      source: 'curated',
      lines: curated,
    };
  }

  const dur = Math.max(60_000, track.durationMs);
  const step = Math.floor(dur / 7);
  return {
    spotifyTrackId: track.spotifyTrackId,
    title: track.title,
    artist: track.artist,
    synced: true,
    source: 'generated',
    lines: [
      { timeMs: 0, text: `Intro · ${track.title} by ${track.artist}` },
      { timeMs: step, text: 'Verse 1 — settling into the groove' },
      { timeMs: step * 2, text: 'Pre-chorus build — lights up across the room' },
      { timeMs: step * 3, text: `Chorus · Sing along to ${track.title}` },
      { timeMs: step * 4, text: 'Verse 2 & instrumental pocket' },
      { timeMs: step * 5, text: 'Bridge & final chorus peak' },
      { timeMs: step * 6, text: 'Outro — next queued track coming up' },
    ],
  };
}

export function getActiveLyricIndex(lines: SyncedLyricLine[], positionMs: number): number {
  if (lines.length === 0) return -1;
  let active = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (positionMs >= lines[i].timeMs) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}
