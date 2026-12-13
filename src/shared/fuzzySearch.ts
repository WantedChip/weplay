import type { Track } from './types';

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks whether `needle` is an ordered character subsequence of `haystack`
 * and returns a compactness bonus (0 if not a match).
 */
function subsequenceScore(haystack: string, needle: string): number {
  if (!needle || needle.length > haystack.length) return 0;
  let hi = 0;
  let ni = 0;
  let firstMatch = -1;
  let consecutive = 0;
  let maxConsecutive = 0;

  while (hi < haystack.length && ni < needle.length) {
    if (haystack[hi] === needle[ni]) {
      if (firstMatch === -1) firstMatch = hi;
      ni += 1;
      consecutive += 1;
      if (consecutive > maxConsecutive) maxConsecutive = consecutive;
    } else {
      consecutive = 0;
    }
    hi += 1;
  }

  if (ni !== needle.length) return 0;
  const span = Math.max(1, hi - firstMatch);
  const density = needle.length / span;
  return 18 + Math.round(density * 20) + maxConsecutive * 3;
}

function scoreField(fieldRaw: string, queryNorm: string, tokens: string[], weight: number): number {
  const field = normalizeText(fieldRaw);
  if (!field) return 0;

  if (field === queryNorm) return 120 * weight;
  if (field.startsWith(queryNorm)) return 95 * weight;
  if (field.includes(queryNorm)) return 75 * weight;

  // Multi-word token coverage
  if (tokens.length > 1) {
    let matchedTokens = 0;
    for (const token of tokens) {
      if (field.includes(token)) matchedTokens += 1;
    }
    if (matchedTokens === tokens.length) {
      return 68 * weight;
    }
    if (matchedTokens > 0) {
      return Math.round((42 * matchedTokens) / tokens.length) * weight;
    }
  }

  // Typo/abbreviated subsequence match (only for queries >= 3 chars)
  const compactQuery = queryNorm.replace(/\s+/g, '');
  if (compactQuery.length >= 3) {
    const sub = subsequenceScore(field.replace(/\s+/g, ''), compactQuery);
    if (sub > 0) {
      return Math.round(sub * weight);
    }
  }

  return 0;
}

export function scoreTrackMatch(track: Track, rawQuery: string): number {
  const queryNorm = normalizeText(rawQuery);
  if (!queryNorm) return 1;
  const tokens = queryNorm.split(' ').filter(Boolean);

  const titleScore = scoreField(track.title, queryNorm, tokens, 1.5);
  const artistScore = scoreField(track.artist, queryNorm, tokens, 1.2);
  const albumScore = scoreField(track.album, queryNorm, tokens, 0.8);
  const vibeScore = scoreField(track.vibeTag, queryNorm, tokens, 0.7);

  const combined = `${track.title} ${track.artist} ${track.vibeTag}`;
  const combinedNorm = normalizeText(combined);
  let crossFieldBonus = 0;
  if (tokens.length > 1 && tokens.every((t) => combinedNorm.includes(t))) {
    crossFieldBonus = 80;
  }

  return Math.max(titleScore, artistScore, albumScore, vibeScore, crossFieldBonus);
}

export function fuzzySearchTracks(tracks: Track[], rawQuery: string, vibeFilter = 'All'): Track[] {
  const queryNorm = normalizeText(rawQuery);
  const vibeFiltered =
    vibeFilter === 'All' ? tracks : tracks.filter((track) => track.vibeTag === vibeFilter);

  if (!queryNorm) {
    return vibeFiltered;
  }

  const scored: Array<{ track: Track; score: number; index: number }> = [];
  for (let i = 0; i < vibeFiltered.length; i += 1) {
    const track = vibeFiltered[i];
    const score = scoreTrackMatch(track, queryNorm);
    if (score > 0) {
      scored.push({ track, score, index: i });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });

  return scored.map((entry) => entry.track);
}
