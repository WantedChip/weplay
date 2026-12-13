import { z } from 'zod';
import { QUOTA_DEFAULTS } from './constants';

const NonEmptyString = z.string().trim().min(1);

export const LedgerActionTypeSchema = z.enum(['PRIORITY_SKIP', 'AUX_OUTBID', 'DEDICATION']);
export const QueueTierSchema = z.enum(['PRIORITY', 'STANDARD', 'FALLBACK']);
export const QueueItemStatusSchema = z.enum(['QUEUED', 'PLAYING', 'PLAYED', 'SKIPPED', 'NUKED']);
export const PriceTickReasonSchema = z.enum(['INITIAL', 'PAID_SKIP', 'OUTBID', 'DECAY', 'CRASH', 'RECOVERY']);
export const DedicationStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SHOWN']);
export const TableSessionStatusSchema = z.enum(['OPEN', 'SETTLED']);

export const QueueItemSchema = z.object({
  id: NonEmptyString,
  spotifyTrackId: NonEmptyString,
  title: NonEmptyString,
  artist: NonEmptyString,
  albumArtUrl: z.string(),
  durationMs: z.number().int().positive(),
  addedBySessionId: z.string().nullable(),
  tableCode: NonEmptyString,
  tier: QueueTierSchema,
  bidPaise: z.number().int().nonnegative(),
  upvotes: z.number().int().nonnegative(),
  status: QueueItemStatusSchema,
  startedAt: z.number().int().nullable(),
  createdAt: z.number().int(),
});

export const PriceTickSchema = z.object({
  id: z.number().int(),
  pricePaise: z.number().int().nonnegative(),
  reason: PriceTickReasonSchema,
  createdAt: z.number().int(),
});

export const LedgerEntrySchema = z.object({
  id: NonEmptyString,
  sessionId: NonEmptyString,
  tableCode: NonEmptyString,
  actionType: LedgerActionTypeSchema,
  refItemId: z.string().nullable(),
  description: NonEmptyString,
  amountPaise: z.number().int().nonnegative(),
  status: z.enum(['CHARGED', 'REFUNDED']),
  createdAt: z.number().int(),
});

export const TableSessionSchema = z.object({
  id: NonEmptyString,
  tableCode: NonEmptyString,
  status: TableSessionStatusSchema,
  termsAcceptedAt: z.number().int().nullable(),
  freeAddsUsed: z.number().int().nonnegative(),
  lastFreeAddAt: z.number().int().nullable(),
  windowResetAt: z.number().int(),
  totalSpentPaise: z.number().int().nonnegative(),
  openedAt: z.number().int(),
});

export const DedicationSchema = z.object({
  id: NonEmptyString,
  sessionId: NonEmptyString,
  tableCode: NonEmptyString,
  queueItemId: z.string().nullable(),
  message: z.string().trim().min(1).max(QUOTA_DEFAULTS.DEDICATION_MAX_CHARS),
  amountPaise: z.number().int().nonnegative(),
  status: DedicationStatusSchema,
  createdAt: z.number().int(),
});

export const PromoBannerSchema = z.object({
  id: NonEmptyString,
  venueId: NonEmptyString,
  title: NonEmptyString,
  subtitle: z.string(),
  badgeText: z.string(),
  expiresAt: z.number().int().nullable(),
  isActive: z.boolean(),
});

export const RoomConfigSchema = z.object({
  id: z.literal(1),
  floorPaise: z.number().int().nonnegative(),
  ceilingPaise: z.number().int().positive(),
  crashPaise: z.number().int().nonnegative(),
  baseSpikePaise: z.number().int().nonnegative(),
  surgeSpikePaise: z.number().int().nonnegative(),
  surgeQueueThreshold: z.number().int().nonnegative(),
  decayPaisePerMin: z.number().int().nonnegative(),
  freeQuotaPerHour: z.number().int().nonnegative(),
  freeCooldownSec: z.number().int().nonnegative(),
  tableSpendCapPaise: z.number().int().positive(),
  allowExplicit: z.boolean(),
  queueFrozen: z.boolean(),
  activePlaylistId: z.string().nullable(),
  crashUntil: z.number().int().nullable(),
  currentPricePaise: z.number().int().nonnegative(),
  lastPaidAt: z.number().int().nullable(),
  demoBotsEnabled: z.boolean(),
});

export const AdminCommandSchema = z.discriminatedUnion('command', [
  z.object({
    command: z.literal('NUKE_TRACK'),
    payload: z.object({ queueItemId: NonEmptyString, banTrack: z.boolean().optional() }),
  }),
  z.object({
    command: z.literal('SKIP_TRACK'),
    payload: z.object({ refundIfPaid: z.boolean().optional() }).optional(),
  }),
  z.object({
    command: z.literal('TOGGLE_FREEZE'),
    payload: z.object({ frozen: z.boolean() }),
  }),
  z.object({
    command: z.literal('TRIGGER_CRASH'),
    payload: z.object({ durationMs: z.number().int().positive().max(1_800_000).optional() }).optional(),
  }),
  z.object({
    command: z.literal('UPDATE_CONFIG'),
    payload: RoomConfigSchema.partial().omit({ id: true }),
  }),
  z.object({
    command: z.literal('SET_PLAYLIST'),
    payload: z.object({ playlistId: NonEmptyString }),
  }),
  z.object({
    command: z.literal('MODERATE_DEDICATION'),
    payload: z.object({ dedicationId: NonEmptyString, decision: z.enum(['APPROVED', 'REJECTED']) }),
  }),
  z.object({
    command: z.literal('OPEN_TABLE'),
    payload: z.object({ tableCode: NonEmptyString.max(24) }),
  }),
  z.object({
    command: z.literal('SETTLE_TABLE'),
    payload: z.object({ tableCode: NonEmptyString.max(24) }),
  }),
  z.object({
    command: z.literal('TOGGLE_DEMO_BOTS'),
    payload: z.object({ enabled: z.boolean() }),
  }),
  z.object({
    command: z.literal('HOST_PAUSE'),
    payload: z.object({}).optional(),
  }),
  z.object({
    command: z.literal('HOST_RESUME'),
    payload: z.object({}).optional(),
  }),
  z.object({
    command: z.literal('START_FALLBACK'),
    payload: z.object({}).optional(),
  }),
]);

export const ClientEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('QUEUE_ADD_FREE'),
    payload: z.object({ spotifyTrackId: NonEmptyString }),
  }),
  z.object({
    type: z.literal('PRICE_QUOTE_REQUEST'),
    payload: z.object({
      actionType: LedgerActionTypeSchema,
      targetQueueItemId: NonEmptyString.optional(),
    }),
  }),
  z.object({
    type: z.literal('QUEUE_ADD_PRIORITY'),
    payload: z.object({
      quoteId: NonEmptyString,
      spotifyTrackId: NonEmptyString,
      acceptTerms: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal('AUX_OUTBID'),
    payload: z.object({
      quoteId: NonEmptyString,
      queueItemId: NonEmptyString,
      acceptTerms: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal('QUEUE_UPVOTE'),
    payload: z.object({ queueItemId: NonEmptyString }),
  }),
  z.object({
    type: z.literal('VOTE_SKIP_CURRENT'),
    payload: z.object({ queueItemId: NonEmptyString }),
  }),
  z.object({
    type: z.literal('REACTION_SEND'),
    payload: z.object({ emoji: z.string().trim().min(1).max(8) }),
  }),
  z.object({
    type: z.literal('DEDICATION_SUBMIT'),
    payload: z.object({
      quoteId: NonEmptyString,
      message: z.string().trim().min(1).max(QUOTA_DEFAULTS.DEDICATION_MAX_CHARS),
      queueItemId: NonEmptyString.optional(),
      acceptTerms: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal('ADMIN_COMMAND'),
    payload: AdminCommandSchema,
  }),
  z.object({
    type: z.literal('HOST_PLAYER_STATE'),
    payload: z.object({
      state: z.enum(['PLAYING', 'PAUSED', 'ENDED', 'ERROR']),
      spotifyTrackId: z.string().nullable(),
      positionMs: z.number().int().nonnegative(),
      durationMs: z.number().int().nonnegative(),
    }),
  }),
]);

export type ClientEvent = z.infer<typeof ClientEventSchema>;

export const ServerEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ROOM_SNAPSHOT'),
    payload: z.object({
      venueSlug: NonEmptyString,
      nowPlaying: QueueItemSchema.nullable(),
      queue: z.array(QueueItemSchema),
      skipVoteCount: z.number().int().nonnegative(),
      skipVoteThreshold: z.number().int().positive(),
      ticker: z.object({
        currentPricePaise: z.number().int().nonnegative(),
        floorPaise: z.number().int().nonnegative(),
        ceilingPaise: z.number().int().positive(),
        crashPaise: z.number().int().nonnegative(),
        crashUntil: z.number().int().nullable(),
        ticks: z.array(PriceTickSchema),
      }),
      config: RoomConfigSchema,
      promos: z.array(PromoBannerSchema),
      hostPlayback: z
        .object({
          connected: z.boolean(),
          state: z.enum(['IDLE', 'PLAYING', 'PAUSED', 'ENDED', 'ERROR']),
          spotifyTrackId: z.string().nullable(),
          positionMs: z.number().int().nonnegative(),
          durationMs: z.number().int().nonnegative(),
          updatedAt: z.number().int(),
        })
        .optional(),
      sessionState: TableSessionSchema.optional(),
      tableLedger: z.array(LedgerEntrySchema).optional(),
      allOpenTables: z.array(TableSessionSchema).optional(),
      pendingDedications: z.array(DedicationSchema).optional(),
      approvedDedications: z
        .array(
          z.object({
            id: NonEmptyString,
            tableCode: NonEmptyString,
            message: NonEmptyString,
            trackTitle: z.string().nullable(),
            createdAt: z.number().int(),
          })
        )
        .optional(),
    }),
  }),
  z.object({
    type: z.literal('QUEUE_UPDATED'),
    payload: z.object({
      nowPlaying: QueueItemSchema.nullable(),
      queue: z.array(QueueItemSchema),
      skipVoteCount: z.number().int().nonnegative(),
      skipVoteThreshold: z.number().int().positive(),
    }),
  }),
  z.object({
    type: z.literal('TICKER_UPDATED'),
    payload: z.object({
      pricePaise: z.number().int().nonnegative(),
      deltaPaise: z.number().int(),
      reason: PriceTickReasonSchema,
      crashUntil: z.number().int().nullable(),
      tickPoint: PriceTickSchema,
    }),
  }),
  z.object({
    type: z.literal('PRICE_QUOTE_ISSUED'),
    payload: z.object({
      quoteId: NonEmptyString,
      pricePaise: z.number().int().nonnegative(),
      actionType: LedgerActionTypeSchema,
      expiresAt: z.number().int(),
    }),
  }),
  z.object({
    type: z.literal('AUX_WAR_ALERT'),
    payload: z.object({
      challengerTable: NonEmptyString,
      displacedTable: z.string().nullable(),
      trackTitle: NonEmptyString,
      bidPaise: z.number().int().nonnegative(),
    }),
  }),
  z.object({
    type: z.literal('REACTION_BURST'),
    payload: z.object({
      id: NonEmptyString,
      emoji: NonEmptyString,
      tableCode: NonEmptyString,
    }),
  }),
  z.object({
    type: z.literal('DEDICATION_APPROVED'),
    payload: z.object({
      id: NonEmptyString,
      tableCode: NonEmptyString,
      message: NonEmptyString,
      trackTitle: z.string().nullable(),
    }),
  }),
  z.object({
    type: z.literal('LEDGER_UPDATED'),
    payload: z.object({
      sessionId: NonEmptyString,
      tableCode: NonEmptyString,
      totalSpentPaise: z.number().int().nonnegative(),
      entries: z.array(LedgerEntrySchema),
    }),
  }),
  z.object({
    type: z.literal('HOST_COMMAND'),
    payload: z.object({
      action: z.enum(['PLAY_URI', 'PAUSE', 'RESUME', 'SKIP']),
      spotifyUri: z.string().optional(),
      positionMs: z.number().int().nonnegative().optional(),
    }),
  }),
  z.object({
    type: z.literal('ERROR_TOAST'),
    payload: z.object({
      code: NonEmptyString,
      message: NonEmptyString,
    }),
  }),
]);

export type ServerEvent = z.infer<typeof ServerEventSchema>;
