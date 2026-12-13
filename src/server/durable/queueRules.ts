import { QUOTA_DEFAULTS } from '../../shared/constants';
import type { QueueItem } from '../../shared/types';

/**
 * Pure two-tier queue comparator:
 * 1. PRIORITY lane first (bidPaise DESC, createdAt ASC)
 * 2. STANDARD lane second (upvotes DESC, createdAt ASC)
 * 3. FALLBACK lane last (createdAt ASC)
 */
const TIER_RANK: Record<QueueItem['tier'], number> = {
  PRIORITY: 0,
  STANDARD: 1,
  FALLBACK: 2,
};

export function compareQueueItems(a: QueueItem, b: QueueItem): number {
  const rankDiff = TIER_RANK[a.tier] - TIER_RANK[b.tier];
  if (rankDiff !== 0) {
    return rankDiff;
  }
  if (a.tier === 'PRIORITY') {
    if (b.bidPaise !== a.bidPaise) {
      return b.bidPaise - a.bidPaise;
    }
    return a.createdAt - b.createdAt;
  }
  if (a.tier === 'STANDARD') {
    if (b.upvotes !== a.upvotes) {
      return b.upvotes - a.upvotes;
    }
    return a.createdAt - b.createdAt;
  }
  return a.createdAt - b.createdAt;
}

export function sortQueueItems(items: QueueItem[]): QueueItem[] {
  return [...items].sort(compareQueueItems);
}

/**
 * Computes Democracy Skip threshold: max(3, ceil(0.4 * activeTables)).
 */
export function computeSkipVoteThreshold(activeOpenTableCount: number): number {
  const scaled = Math.ceil(QUOTA_DEFAULTS.SKIP_VOTE_RATIO * Math.max(0, activeOpenTableCount));
  return Math.max(QUOTA_DEFAULTS.SKIP_VOTE_MIN_TABLES, scaled);
}

/**
 * Checks whether adding another track for `tableCode` would exceed the max consecutive
 * songs limit at the tail of the current queue (including nowPlaying when queue is empty/short).
 */
export function wouldExceedConsecutiveLimit(
  nowPlaying: QueueItem | null,
  sortedQueue: QueueItem[],
  tableCode: string,
  maxConsecutive = QUOTA_DEFAULTS.MAX_CONSECUTIVE_PER_TABLE
): boolean {
  const sequence: QueueItem[] = [];
  if (nowPlaying) {
    sequence.push(nowPlaying);
  }
  for (const item of sortedQueue) {
    sequence.push(item);
  }

  let trailingCount = 0;
  for (let i = sequence.length - 1; i >= 0; i -= 1) {
    if (sequence[i].tableCode === tableCode) {
      trailingCount += 1;
    } else {
      break;
    }
  }
  return trailingCount >= maxConsecutive;
}
