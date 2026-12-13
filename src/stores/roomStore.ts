import { create } from 'zustand';
import type { ClientEvent, ServerEvent } from '../shared/events';
import type {
  ApprovedDedicationItem,
  ConnectionRole,
  Dedication,
  HostPlaybackStatus,
  LedgerActionType,
  LedgerEntry,
  PromoBanner,
  QueueItem,
  RoomConfig,
  TableSession,
  TickerSnapshot,
  Track,
} from '../shared/types';
import { WePlaySocketClient, type SocketConnectionState } from '../lib/wsClient';
import { AUX_WAR_ALERT_DURATION_MS } from '../shared/auxTimer';

export interface HostCommandNotice {
  seq: number;
  action: 'PLAY_URI' | 'PAUSE' | 'RESUME' | 'SKIP';
  spotifyUri?: string;
  positionMs?: number;
}

export interface ReactionBurstItem {
  id: string;
  emoji: string;
  tableCode: string;
  receivedAt: number;
  optimistic?: boolean;
}

export interface RoomToast {
  id: number;
  code: string;
  message: string;
  tone: 'error' | 'info';
}

export interface ActiveQuoteState {
  quoteId: string;
  pricePaise: number;
  actionType: LedgerActionType;
  expiresAt: number;
}

export interface AuxWarAlertState {
  id: number;
  challengerTable: string;
  displacedTable: string | null;
  trackTitle: string;
  bidPaise: number;
  createdAt: number;
  expiresAt: number;
}

export type PendingPriceModal =
  | { kind: 'PRIORITY_SKIP'; track: Track }
  | { kind: 'AUX_OUTBID'; item: QueueItem }
  | { kind: 'DEDICATION'; queueItemId?: string; trackTitle?: string }
  | null;

const GUEST_STORAGE_PREFIX = 'weplay:guest:';

export function saveGuestSession(venueSlug: string, tableCode: string, token: string): void {
  try {
    sessionStorage.setItem(
      `${GUEST_STORAGE_PREFIX}${venueSlug}:${tableCode.toUpperCase()}`,
      JSON.stringify({ token, tableCode: tableCode.toUpperCase(), savedAt: Date.now() })
    );
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function loadGuestSession(venueSlug: string, tableCode: string): { token: string; tableCode: string } | null {
  try {
    const raw = sessionStorage.getItem(`${GUEST_STORAGE_PREFIX}${venueSlug}:${tableCode.toUpperCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; tableCode?: unknown };
    if (typeof parsed.token === 'string' && parsed.token.length > 0 && typeof parsed.tableCode === 'string') {
      return { token: parsed.token, tableCode: parsed.tableCode };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearGuestSession(venueSlug: string, tableCode?: string | null): void {
  try {
    if (tableCode) {
      sessionStorage.removeItem(`${GUEST_STORAGE_PREFIX}${venueSlug}:${tableCode.toUpperCase()}`);
      return;
    }
    const prefix = `${GUEST_STORAGE_PREFIX}${venueSlug}:`;
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(prefix)) {
        sessionStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

interface RoomStoreState {
  venueSlug: string;
  role: ConnectionRole;
  connectionState: SocketConnectionState;
  guestToken: string | null;
  guestTableCode: string | null;
  nowPlaying: QueueItem | null;
  queue: QueueItem[];
  skipVoteCount: number;
  skipVoteThreshold: number;
  ticker: TickerSnapshot | null;
  config: RoomConfig | null;
  promos: PromoBanner[];
  hostPlayback: HostPlaybackStatus | null;
  lastHostCommand: HostCommandNotice | null;
  sessionState: TableSession | null;
  tableLedger: LedgerEntry[];
  allOpenTables: TableSession[];
  pendingDedications: Dedication[];
  approvedDedications: ApprovedDedicationItem[];
  latestApprovedDedication: ApprovedDedicationItem | null;
  upvotedItemIds: string[];
  reactions: ReactionBurstItem[];
  toast: RoomToast | null;
  activeQuote: ActiveQuoteState | null;
  auxWarAlert: AuxWarAlertState | null;
  pendingModal: PendingPriceModal;

  connectRoom: (opts: { venueSlug: string; role: ConnectionRole; token?: string | null; tableCode?: string | null }) => void;
  disconnectRoom: () => void;
  sendEvent: (event: ClientEvent) => boolean;
  toggleUpvoteOptimistic: (queueItemId: string) => void;
  sendReactionOptimistic: (emoji: '🔥' | '❤️' | '🎉' | '💃' | '🎸') => void;
  leaveGuestTable: () => void;
  clearToast: () => void;
  setInfoToast: (message: string) => void;
  openPriorityModal: (track: Track) => void;
  openOutbidModal: (item: QueueItem) => void;
  openDedicationModal: (opts?: { queueItemId?: string; trackTitle?: string }) => void;
  closePriceModal: () => void;
  clearActiveQuote: () => void;
  clearAuxWarAlert: () => void;
}

let activeSocket: WePlaySocketClient | null = null;
let toastSeq = 0;
let auxAlertSeq = 0;
let hostCmdSeq = 0;
let optimisticReactionSeq = 0;

export const useRoomStore = create<RoomStoreState>((set, get) => ({
  venueSlug: 'the-brew-room',
  role: 'screen',
  connectionState: 'disconnected',
  guestToken: null,
  guestTableCode: null,
  nowPlaying: null,
  queue: [],
  skipVoteCount: 0,
  skipVoteThreshold: 3,
  ticker: null,
  config: null,
  promos: [],
  hostPlayback: null,
  lastHostCommand: null,
  sessionState: null,
  tableLedger: [],
  allOpenTables: [],
  pendingDedications: [],
  approvedDedications: [],
  latestApprovedDedication: null,
  upvotedItemIds: [],
  reactions: [],
  toast: null,
  activeQuote: null,
  auxWarAlert: null,
  pendingModal: null,

  connectRoom: ({ venueSlug, role, token = null, tableCode = null }) => {
    if (activeSocket) {
      activeSocket.disconnect();
      activeSocket = null;
    }

    if (role === 'guest' && token && tableCode) {
      saveGuestSession(venueSlug, tableCode, token);
    }

    set({
      venueSlug,
      role,
      guestToken: role === 'guest' ? token : null,
      guestTableCode: role === 'guest' ? tableCode : null,
      sessionState: role === 'guest' ? get().sessionState : null,
      tableLedger: role === 'guest' ? get().tableLedger : [],
      activeQuote: null,
      pendingModal: null,
    });

    activeSocket = new WePlaySocketClient({
      venueSlug,
      role,
      token,
      onStateChange: (connectionState) => {
        set({ connectionState });
      },
      onEvent: (event: ServerEvent) => {
        switch (event.type) {
          case 'ROOM_SNAPSHOT': {
            const p = event.payload;
            set({
              venueSlug: p.venueSlug,
              nowPlaying: p.nowPlaying,
              queue: p.queue,
              skipVoteCount: p.skipVoteCount,
              skipVoteThreshold: p.skipVoteThreshold,
              ticker: p.ticker,
              config: p.config,
              promos: p.promos,
              hostPlayback: p.hostPlayback ?? get().hostPlayback,
              sessionState: p.sessionState ?? (get().role === 'guest' ? get().sessionState : null),
              tableLedger: p.tableLedger ?? (get().role === 'guest' ? get().tableLedger : []),
              allOpenTables: p.allOpenTables ?? get().allOpenTables,
              pendingDedications: p.pendingDedications ?? get().pendingDedications,
              approvedDedications: p.approvedDedications ?? get().approvedDedications,
            });
            return;
          }
          case 'HOST_COMMAND': {
            hostCmdSeq += 1;
            set({
              lastHostCommand: {
                seq: hostCmdSeq,
                action: event.payload.action,
                spotifyUri: event.payload.spotifyUri,
                positionMs: event.payload.positionMs,
              },
            });
            return;
          }
          case 'QUEUE_UPDATED': {
            set({
              nowPlaying: event.payload.nowPlaying,
              queue: event.payload.queue,
              skipVoteCount: event.payload.skipVoteCount,
              skipVoteThreshold: event.payload.skipVoteThreshold,
            });
            return;
          }
          case 'TICKER_UPDATED': {
            const prev = get().ticker;
            if (!prev) return;
            const exists = prev.ticks.some((t) => t.id === event.payload.tickPoint.id);
            const ticks = exists ? prev.ticks : [...prev.ticks.slice(-59), event.payload.tickPoint];
            set({
              ticker: {
                ...prev,
                currentPricePaise: event.payload.pricePaise,
                crashUntil: event.payload.crashUntil,
                ticks,
              },
            });
            return;
          }
          case 'PRICE_QUOTE_ISSUED': {
            set({
              activeQuote: {
                quoteId: event.payload.quoteId,
                pricePaise: event.payload.pricePaise,
                actionType: event.payload.actionType,
                expiresAt: event.payload.expiresAt,
              },
            });
            return;
          }
          case 'LEDGER_UPDATED': {
            set((state) => {
              const isOwnSession = state.sessionState?.id === event.payload.sessionId;
              return {
                tableLedger: isOwnSession ? event.payload.entries : state.tableLedger,
                sessionState:
                  isOwnSession && state.sessionState
                    ? { ...state.sessionState, totalSpentPaise: event.payload.totalSpentPaise }
                    : state.sessionState,
                allOpenTables: state.allOpenTables.map((t) =>
                  t.id === event.payload.sessionId
                    ? { ...t, totalSpentPaise: event.payload.totalSpentPaise }
                    : t
                ),
              };
            });
            return;
          }
          case 'AUX_WAR_ALERT': {
            auxAlertSeq += 1;
            const alertId = auxAlertSeq;
            const createdAt = Date.now();
            const expiresAt = createdAt + AUX_WAR_ALERT_DURATION_MS;
            set({
              auxWarAlert: {
                id: alertId,
                challengerTable: event.payload.challengerTable,
                displacedTable: event.payload.displacedTable,
                trackTitle: event.payload.trackTitle,
                bidPaise: event.payload.bidPaise,
                createdAt,
                expiresAt,
              },
            });
            setTimeout(() => {
              set((state) => (state.auxWarAlert?.id === alertId ? { auxWarAlert: null } : state));
            }, AUX_WAR_ALERT_DURATION_MS);
            return;
          }
          case 'DEDICATION_APPROVED': {
            const approved: ApprovedDedicationItem = {
              id: event.payload.id,
              tableCode: event.payload.tableCode,
              message: event.payload.message,
              trackTitle: event.payload.trackTitle ?? null,
              createdAt: Date.now(),
            };
            set((state) => {
              const deduped = state.approvedDedications.filter((d) => d.id !== approved.id);
              return {
                approvedDedications: [approved, ...deduped].slice(0, 12),
                latestApprovedDedication: approved,
              };
            });
            setTimeout(() => {
              set((state) =>
                state.latestApprovedDedication?.id === approved.id
                  ? { latestApprovedDedication: null }
                  : state
              );
            }, 9000);
            return;
          }
          case 'REACTION_BURST': {
            const item: ReactionBurstItem = {
              ...event.payload,
              receivedAt: Date.now(),
            };
            set((state) => {
              if (state.reactions.some((r) => r.id === item.id)) {
                return state;
              }
              // Replace matching optimistic reaction from the same table+emoji to prevent double-bursts
              const optIdx = state.reactions.findIndex(
                (r) => r.optimistic && r.emoji === item.emoji && r.tableCode === item.tableCode
              );
              const next =
                optIdx >= 0
                  ? [
                      ...state.reactions.slice(0, optIdx),
                      item,
                      ...state.reactions.slice(optIdx + 1),
                    ]
                  : [...state.reactions.slice(-15), item];
              return { reactions: next };
            });
            setTimeout(() => {
              set((state) => ({
                reactions: state.reactions.filter((r) => r.id !== item.id),
              }));
            }, 3500);
            return;
          }
          case 'ERROR_TOAST': {
            toastSeq += 1;
            const settled = event.payload.code === 'SESSION_SETTLED';
            set({
              toast: {
                id: toastSeq,
                code: event.payload.code,
                message: event.payload.message,
                tone: settled ? 'info' : 'error',
              },
              ...(settled ? { pendingModal: null, activeQuote: null } : {}),
            });
            if (settled && get().role === 'guest') {
              const slug = get().venueSlug;
              const code = get().guestTableCode;
              clearGuestSession(slug, code);
              set({
                sessionState: null,
                tableLedger: [],
                guestToken: null,
                guestTableCode: null,
              });
              get().connectRoom({ venueSlug: slug, role: 'screen' });
            }
            return;
          }
          default:
            return;
        }
      },
    });
  },

  disconnectRoom: () => {
    if (activeSocket) {
      activeSocket.disconnect();
      activeSocket = null;
    }
    set({ connectionState: 'disconnected' });
  },

  sendEvent: (event) => {
    if (!activeSocket) return false;
    return activeSocket.send(event);
  },

  toggleUpvoteOptimistic: (queueItemId) => {
    const state = get();
    if (state.role !== 'guest') return;
    const alreadyUpvoted = state.upvotedItemIds.includes(queueItemId);
    const delta = alreadyUpvoted ? -1 : 1;

    // Optimistic UI update immediately reflected before server ACK
    set({
      upvotedItemIds: alreadyUpvoted
        ? state.upvotedItemIds.filter((id) => id !== queueItemId)
        : [...state.upvotedItemIds, queueItemId],
      queue: state.queue.map((item) =>
        item.id === queueItemId
          ? { ...item, upvotes: Math.max(0, item.upvotes + delta) }
          : item
      ),
    });

    get().sendEvent({
      type: 'QUEUE_UPVOTE',
      payload: { queueItemId },
    });
  },

  sendReactionOptimistic: (emoji) => {
    const state = get();
    if (state.role !== 'guest') return;
    const tableCode = state.sessionState?.tableCode ?? state.guestTableCode ?? 'GUEST';
    optimisticReactionSeq += 1;
    const optId = `opt_rx_${optimisticReactionSeq}`;
    const item: ReactionBurstItem = {
      id: optId,
      emoji,
      tableCode,
      receivedAt: Date.now(),
      optimistic: true,
    };

    set((s) => ({
      reactions: [...s.reactions.slice(-15), item],
    }));

    setTimeout(() => {
      set((s) => ({
        reactions: s.reactions.filter((r) => r.id !== optId),
      }));
    }, 3500);

    get().sendEvent({
      type: 'REACTION_SEND',
      payload: { emoji },
    });
  },

  leaveGuestTable: () => {
    const slug = get().venueSlug;
    const code = get().guestTableCode;
    clearGuestSession(slug, code);
    set({
      sessionState: null,
      tableLedger: [],
      guestToken: null,
      guestTableCode: null,
      upvotedItemIds: [],
      pendingModal: null,
      activeQuote: null,
    });
    get().connectRoom({ venueSlug: slug, role: 'screen' });
  },

  clearToast: () => set({ toast: null }),

  setInfoToast: (message) => {
    toastSeq += 1;
    set({
      toast: {
        id: toastSeq,
        code: 'INFO',
        message,
        tone: 'info',
      },
    });
  },

  openPriorityModal: (track) => {
    set({ pendingModal: { kind: 'PRIORITY_SKIP', track }, activeQuote: null });
    get().sendEvent({
      type: 'PRICE_QUOTE_REQUEST',
      payload: { actionType: 'PRIORITY_SKIP' },
    });
  },

  openOutbidModal: (item) => {
    set({ pendingModal: { kind: 'AUX_OUTBID', item }, activeQuote: null });
    get().sendEvent({
      type: 'PRICE_QUOTE_REQUEST',
      payload: { actionType: 'AUX_OUTBID', targetQueueItemId: item.id },
    });
  },

  openDedicationModal: (opts) => {
    set({
      pendingModal: {
        kind: 'DEDICATION',
        queueItemId: opts?.queueItemId,
        trackTitle: opts?.trackTitle,
      },
      activeQuote: null,
    });
    get().sendEvent({
      type: 'PRICE_QUOTE_REQUEST',
      payload: { actionType: 'DEDICATION' },
    });
  },

  closePriceModal: () => set({ pendingModal: null, activeQuote: null }),

  clearActiveQuote: () => set({ activeQuote: null }),

  clearAuxWarAlert: () => set({ auxWarAlert: null }),
}));
