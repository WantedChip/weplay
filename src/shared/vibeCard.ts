import type { QueueItem, Track } from './types';

export interface VibeCardTrackItem {
  spotifyTrackId: string;
  title: string;
  artist: string;
  accentHue: string;
  vibeTag: string;
  tableCode: string;
  tier: 'PRIORITY' | 'STANDARD' | 'FALLBACK';
  bidPaise: number;
  upvotes: number;
}

export interface VibeCardData {
  venueSlug: string;
  venueName: string;
  venueCity: string;
  tableCode: string | null;
  dateLabel: string;
  headline: string;
  dominantVibe: string;
  totalTracksPlayed: number;
  totalSpentPaise: number;
  peakTickerPaise: number;
  topTracks: VibeCardTrackItem[];
}

export function formatVibeDateLabel(timestampMs: number): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(timestampMs));
  } catch {
    return new Date(timestampMs).toDateString();
  }
}

/**
 * Pure deterministic builder that ranks and deduplicates up to 5 tracks for the
 * 1080x1920 "Tonight's Vibe" Instagram Story share card.
 */
export function buildVibeCardSummary(opts: {
  venueSlug: string;
  venueName: string;
  venueCity: string;
  tableCode: string | null;
  historyItems: QueueItem[];
  catalogTracks: Track[];
  totalSpentPaise: number;
  peakTickerPaise: number;
  nowMs?: number;
}): VibeCardData {
  const nowMs = opts.nowMs ?? Date.now();
  const trackMeta = new Map<string, Track>();
  for (const t of opts.catalogTracks) {
    trackMeta.set(t.spotifyTrackId, t);
  }

  // Deduplicate by spotifyTrackId, prioritizing higher bid -> higher upvotes -> most recent
  const bestByTrack = new Map<string, QueueItem>();
  for (const item of opts.historyItems) {
    if (item.status === 'NUKED') continue;
    const prev = bestByTrack.get(item.spotifyTrackId);
    if (!prev) {
      bestByTrack.set(item.spotifyTrackId, item);
      continue;
    }
    const prevScore =
      (prev.tier === 'PRIORITY' ? 10000 : 0) + prev.bidPaise + prev.upvotes * 200;
    const nextScore =
      (item.tier === 'PRIORITY' ? 10000 : 0) + item.bidPaise + item.upvotes * 200;
    if (nextScore > prevScore || (nextScore === prevScore && item.createdAt > prev.createdAt)) {
      bestByTrack.set(item.spotifyTrackId, item);
    }
  }

  const ranked = Array.from(bestByTrack.values()).sort((a, b) => {
    const scoreA = (a.tier === 'PRIORITY' ? 10000 : 0) + a.bidPaise + a.upvotes * 200;
    const scoreB = (b.tier === 'PRIORITY' ? 10000 : 0) + b.bidPaise + b.upvotes * 200;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return b.createdAt - a.createdAt;
  });

  const topTracks: VibeCardTrackItem[] = ranked.slice(0, 5).map((item, idx) => {
    const meta = trackMeta.get(item.spotifyTrackId);
    const fallbackHues = ['#E94F37', '#068D9D', '#87C38F', '#6D9DC5', '#B26E63'];
    return {
      spotifyTrackId: item.spotifyTrackId,
      title: item.title,
      artist: item.artist,
      accentHue: meta?.accentHue || fallbackHues[idx % fallbackHues.length],
      vibeTag: meta?.vibeTag || 'Live Mix',
      tableCode: item.tableCode,
      tier: item.tier,
      bidPaise: item.bidPaise,
      upvotes: item.upvotes,
    };
  });

  // Fallback to curated catalog highlights if room has fewer than 5 played/queued items
  if (topTracks.length < 5) {
    const seen = new Set(topTracks.map((t) => t.spotifyTrackId));
    for (const track of opts.catalogTracks) {
      if (topTracks.length >= 5) break;
      if (seen.has(track.spotifyTrackId) || track.explicit) continue;
      seen.add(track.spotifyTrackId);
      topTracks.push({
        spotifyTrackId: track.spotifyTrackId,
        title: track.title,
        artist: track.artist,
        accentHue: track.accentHue || '#068D9D',
        vibeTag: track.vibeTag || 'House Mix',
        tableCode: 'HOUSE',
        tier: 'FALLBACK',
        bidPaise: 0,
        upvotes: 0,
      });
    }
  }

  // Dominant vibe calculation across top 5 tracks
  const vibeCounts = new Map<string, number>();
  for (const t of topTracks) {
    vibeCounts.set(t.vibeTag, (vibeCounts.get(t.vibeTag) ?? 0) + 1);
  }
  let dominantVibe = 'Social Jukebox';
  let maxCount = 0;
  for (const [vibe, count] of vibeCounts.entries()) {
    if (count > maxCount) {
      maxCount = count;
      dominantVibe = vibe;
    }
  }

  const totalTracksPlayed = opts.historyItems.filter((i) => i.status !== 'NUKED').length;
  const headline = opts.tableCode
    ? `Table ${opts.tableCode} Owned the Aux`
    : `Tonight's Vibe at ${opts.venueName}`;

  return {
    venueSlug: opts.venueSlug,
    venueName: opts.venueName,
    venueCity: opts.venueCity,
    tableCode: opts.tableCode,
    dateLabel: formatVibeDateLabel(nowMs),
    headline,
    dominantVibe,
    totalTracksPlayed,
    totalSpentPaise: Math.max(0, Math.round(opts.totalSpentPaise)),
    peakTickerPaise: Math.max(1900, Math.round(opts.peakTickerPaise)),
    topTracks,
  };
}
