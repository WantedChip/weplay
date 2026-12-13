import type { QueueItem, TableSession, Track } from '../../shared/types';

export type DemoBotActionKind =
  | 'REACTION'
  | 'UPVOTE'
  | 'QUEUE_STANDARD'
  | 'PRIORITY_BID'
  | 'AUX_OUTBID'
  | 'DEDICATION';

export interface DemoBotSeedTable {
  tableCode: string;
  pin: string;
}

export const DEMO_SANDBOX_TABLES: readonly DemoBotSeedTable[] = [
  { tableCode: 'T1', pin: '1111' },
  { tableCode: 'T2', pin: '2222' },
  { tableCode: 'T4', pin: '4444' },
  { tableCode: 'T7', pin: '7777' },
] as const;

export const DEMO_BOT_REACTIONS = ['🔥', '💃', '🎉', '❤️', '🎸'] as const;

export const DEMO_DEDICATION_TEMPLATES: readonly string[] = [
  'Happy Birthday Ananya from Table 4! Shots on us!',
  'Cheers to Friday night with the Indiranagar crew!',
  'Table 7 owns the aux tonight — try beating this track!',
  'Shoutout to Rohan & Meera celebrating 2 years tonight!',
  'Raise your glasses Table 2 — best brew in town!',
] as const;

export interface BotDecisionContext {
  tickIndex: number;
  queueLength: number;
  standardItemsCount: number;
  hasPriorityLeader: boolean;
  pendingDedicationsCount: number;
  openBotTableCount: number;
}

/**
 * Pure deterministic Rush Hour bot action selector.
 * Ensures a lively, realistic mix of queue growth, upvotes, Aux Wars outbids,
 * emoji reactions, and occasional TV shoutout dedications without flooding the queue.
 */
export function pickNextBotAction(ctx: BotDecisionContext): DemoBotActionKind {
  if (ctx.openBotTableCount === 0) {
    return 'REACTION';
  }

  // Keep the queue lively if nearly empty
  if (ctx.queueLength < 3) {
    return ctx.tickIndex % 2 === 0 ? 'PRIORITY_BID' : 'QUEUE_STANDARD';
  }

  const slot = ctx.tickIndex % 8;
  switch (slot) {
    case 0:
      return 'REACTION';
    case 1:
      return ctx.standardItemsCount > 0 ? 'UPVOTE' : 'QUEUE_STANDARD';
    case 2:
      return 'AUX_OUTBID';
    case 3:
      return 'REACTION';
    case 4:
      return ctx.queueLength < 7 ? 'QUEUE_STANDARD' : 'UPVOTE';
    case 5:
      return ctx.pendingDedicationsCount < 2 ? 'DEDICATION' : 'REACTION';
    case 6:
      return ctx.hasPriorityLeader ? 'AUX_OUTBID' : 'PRIORITY_BID';
    case 7:
    default:
      return 'REACTION';
  }
}

/**
 * Pure helper picking an eligible track from the curated catalog not currently in the queue.
 */
export function pickBotTrack(
  catalog: Track[],
  nowPlaying: QueueItem | null,
  queue: QueueItem[],
  seed: number
): Track | null {
  const activeIds = new Set<string>();
  if (nowPlaying) activeIds.add(nowPlaying.spotifyTrackId);
  for (const item of queue) activeIds.add(item.spotifyTrackId);

  const candidates = catalog.filter((t) => !t.explicit && !activeIds.has(t.spotifyTrackId));
  if (candidates.length === 0) {
    return catalog.find((t) => !t.explicit) ?? null;
  }
  return candidates[Math.abs(seed) % candidates.length] ?? null;
}

/**
 * Pure helper picking a rival bot table (preferring T2/T4/T7 so T1 stays clean for the human guest pane).
 */
export function pickBotSession(
  openSessions: TableSession[],
  seed: number,
  excludeSessionId?: string | null
): TableSession | null {
  const rivalBots = openSessions.filter(
    (s) => s.tableCode !== 'T1' && s.id !== excludeSessionId
  );
  if (rivalBots.length > 0) {
    return rivalBots[Math.abs(seed) % rivalBots.length] ?? null;
  }
  const fallback = openSessions.filter((s) => s.id !== excludeSessionId);
  if (fallback.length === 0) return openSessions[0] ?? null;
  return fallback[Math.abs(seed) % fallback.length] ?? null;
}
