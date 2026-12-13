export type ConnectionRole = 'guest' | 'admin' | 'host' | 'screen';

export type AdminRole = 'OWNER' | 'STAFF';

export type QueueTier = 'PRIORITY' | 'STANDARD' | 'FALLBACK';

export type QueueItemStatus = 'QUEUED' | 'PLAYING' | 'PLAYED' | 'SKIPPED' | 'NUKED';

export type TableSessionStatus = 'OPEN' | 'SETTLED';

export type PaymentMode = 'TABLE_BILL' | 'UPI_WALLET';

export type LedgerActionType = 'PRIORITY_SKIP' | 'AUX_OUTBID' | 'DEDICATION';

export type LedgerEntryStatus = 'CHARGED' | 'REFUNDED';

export type PriceTickReason = 'INITIAL' | 'PAID_SKIP' | 'OUTBID' | 'DECAY' | 'CRASH' | 'RECOVERY';

export type DedicationStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SHOWN';

export type BlocklistEntityType = 'TRACK' | 'ARTIST';

export interface Track {
  spotifyTrackId: string;
  title: string;
  artist: string;
  artistId: string;
  album: string;
  albumArtUrl: string;
  accentHue: string;
  durationMs: number;
  explicit: boolean;
  bpm?: number;
  vibeTag: string;
}

export interface VenueSummary {
  id: string;
  slug: string;
  name: string;
  city: string;
  timezone: string;
  isDemo: boolean;
  createdAt: number;
}

export interface AdminUser {
  id: string;
  venueId: string;
  venueSlug: string;
  email: string;
  role: AdminRole;
  createdAt: number;
}

export interface CuratedPlaylist {
  id: string;
  venueId: string;
  spotifyPlaylistId: string;
  name: string;
  trackCount: number;
  tracks: Track[];
  syncedAt: number;
}

export interface PlaylistSchedule {
  id: string;
  venueId: string;
  playlistId: string;
  dayMask: number;
  startMinute: number;
  endMinute: number;
  isActive: boolean;
}

export interface PromoBanner {
  id: string;
  venueId: string;
  title: string;
  subtitle: string;
  badgeText: string;
  expiresAt: number | null;
  isActive: boolean;
}

export interface RoomConfig {
  id: 1;
  floorPaise: number;
  ceilingPaise: number;
  crashPaise: number;
  baseSpikePaise: number;
  surgeSpikePaise: number;
  surgeQueueThreshold: number;
  decayPaisePerMin: number;
  freeQuotaPerHour: number;
  freeCooldownSec: number;
  tableSpendCapPaise: number;
  allowExplicit: boolean;
  queueFrozen: boolean;
  activePlaylistId: string | null;
  crashUntil: number | null;
  currentPricePaise: number;
  lastPaidAt: number | null;
  demoBotsEnabled: boolean;
}

export interface TableSession {
  id: string;
  tableCode: string;
  status: TableSessionStatus;
  termsAcceptedAt: number | null;
  freeAddsUsed: number;
  lastFreeAddAt: number | null;
  windowResetAt: number;
  totalSpentPaise: number;
  openedAt: number;
}

export interface QueueItem {
  id: string;
  spotifyTrackId: string;
  title: string;
  artist: string;
  albumArtUrl: string;
  durationMs: number;
  addedBySessionId: string | null;
  tableCode: string;
  tier: QueueTier;
  bidPaise: number;
  upvotes: number;
  status: QueueItemStatus;
  startedAt: number | null;
  createdAt: number;
}

export interface PriceTick {
  id: number;
  pricePaise: number;
  reason: PriceTickReason;
  createdAt: number;
}

export interface PriceQuote {
  quoteId: string;
  sessionId: string;
  pricePaise: number;
  actionType: LedgerActionType;
  expiresAt: number;
  consumed: boolean;
}

export interface TickerSnapshot {
  currentPricePaise: number;
  floorPaise: number;
  ceilingPaise: number;
  crashPaise: number;
  crashUntil: number | null;
  ticks: PriceTick[];
}

export interface LedgerEntry {
  id: string;
  sessionId: string;
  tableCode: string;
  actionType: LedgerActionType;
  refItemId: string | null;
  description: string;
  amountPaise: number;
  status: LedgerEntryStatus;
  createdAt: number;
}

export interface Dedication {
  id: string;
  sessionId: string;
  tableCode: string;
  queueItemId: string | null;
  message: string;
  amountPaise: number;
  status: DedicationStatus;
  createdAt: number;
}

export interface BlocklistEntry {
  id: string;
  entityType: BlocklistEntityType;
  spotifyId: string;
  label: string;
  createdAt: number;
}

export interface HostPlaybackStatus {
  connected: boolean;
  state: 'IDLE' | 'PLAYING' | 'PAUSED' | 'ENDED' | 'ERROR';
  spotifyTrackId: string | null;
  positionMs: number;
  durationMs: number;
  updatedAt: number;
}

export interface ApprovedDedicationItem {
  id: string;
  tableCode: string;
  message: string;
  trackTitle: string | null;
  createdAt: number;
}

export interface RoomSnapshot {
  venueSlug: string;
  nowPlaying: QueueItem | null;
  queue: QueueItem[];
  skipVoteCount: number;
  skipVoteThreshold: number;
  ticker: TickerSnapshot;
  config: RoomConfig;
  promos: PromoBanner[];
  hostPlayback?: HostPlaybackStatus;
  sessionState?: TableSession;
  tableLedger?: LedgerEntry[];
  allOpenTables?: TableSession[];
  pendingDedications?: Dedication[];
  approvedDedications?: ApprovedDedicationItem[];
}


