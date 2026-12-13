import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { WebSocket } from 'ws';
import { ERROR_CODES, PRICING_DEFAULTS, QUOTA_DEFAULTS, type ErrorCode } from '../../shared/constants';
import { ClientEventSchema, type ClientEvent, type ServerEvent } from '../../shared/events';
import {
  calculateNextPrice,
  clampPrice,
  computeMinOutbid,
  getEffectivePrice,
  isMarketCrashActive,
  isQuoteValid,
} from '../../shared/pricing';
import type {
  ApprovedDedicationItem,
  BlocklistEntry,
  ConnectionRole,
  Dedication,
  HostPlaybackStatus,
  LedgerActionType,
  LedgerEntry,
  PlaylistSchedule,
  PriceQuote,
  PriceTick,
  PromoBanner,
  QueueItem,
  RoomConfig,
  RoomSnapshot,
  TableSession,
  Track,
} from '../../shared/types';
import { validateDedicationMessage } from '../../shared/profanity';
import { generateTablePin, hashPassword, verifyPassword } from '../auth/crypto';
import { runRoomMigrations } from '../db/roomSchema';
import { DEMO_PLAYLIST_CHILL_ID, SANDBOX_PLAYLIST_ID, SANDBOX_VENUE_SLUG } from '../db/seed';
import { resolveScheduledPlaylist } from '../services/vibeScheduler';
import {
  DEMO_BOT_REACTIONS,
  DEMO_DEDICATION_TEMPLATES,
  DEMO_SANDBOX_TABLES,
  pickBotSession,
  pickBotTrack,
  pickNextBotAction,
  type DemoBotActionKind,
} from './DemoBotEngine';
import { computeSkipVoteThreshold, sortQueueItems, wouldExceedConsecutiveLimit } from './queueRules';

const SAFE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SAFE_TABLE_CODE = /^[A-Za-z0-9_-]{1,24}$/;

export interface VenueRoomHealth {
  venueSlug: string;
  bootedAt: number;
  appliedMigrations: number[];
  currentPricePaise: number;
  openTableCount: number;
  queuedCount: number;
  queueFrozen: boolean;
  connectedClients: number;
  crashUntil: number | null;
}

export interface RoomConnectionMeta {
  id: string;
  socket: WebSocket;
  role: ConnectionRole;
  tags: Set<string>;
  sessionId?: string;
  tableCode?: string;
  reactionTimestamps: number[];
}

export interface SettledSessionArchivePayload {
  venueSlug: string;
  session: TableSession;
  settledAt: number;
  entries: LedgerEntry[];
}

export interface VenueCatalogProvider {
  getActiveTracks: (venueSlug: string, activePlaylistId: string | null) => Track[];
  getActivePromos: (venueSlug: string) => PromoBanner[];
  getPlaylistSchedules?: (venueSlug: string) => { timezone: string; schedules: PlaylistSchedule[] };
  archiveSettledSession?: (payload: SettledSessionArchivePayload) => void;
}

export interface OpenTableResult {
  session: TableSession;
  pin: string;
}

export interface RoomActionError {
  ok: false;
  code: ErrorCode;
  message: string;
}

export interface RoomActionSuccess<T = void> {
  ok: true;
  data: T;
}

export type RoomActionResult<T = void> = RoomActionSuccess<T> | RoomActionError;

function rowToTableSession(row: Record<string, unknown>): TableSession {
  return {
    id: String(row.id),
    tableCode: String(row.table_code),
    status: row.status as TableSession['status'],
    termsAcceptedAt: row.terms_accepted_at !== null ? Number(row.terms_accepted_at) : null,
    freeAddsUsed: Number(row.free_adds_used),
    lastFreeAddAt: row.last_free_add_at !== null ? Number(row.last_free_add_at) : null,
    windowResetAt: Number(row.window_reset_at),
    totalSpentPaise: Number(row.total_spent_paise),
    openedAt: Number(row.opened_at),
  };
}

function rowToQueueItem(row: Record<string, unknown>): QueueItem {
  return {
    id: String(row.id),
    spotifyTrackId: String(row.spotify_track_id),
    title: String(row.title),
    artist: String(row.artist),
    albumArtUrl: String(row.album_art_url ?? ''),
    durationMs: Number(row.duration_ms),
    addedBySessionId: row.added_by_session_id ? String(row.added_by_session_id) : null,
    tableCode: String(row.table_code),
    tier: row.tier as QueueItem['tier'],
    bidPaise: Number(row.bid_paise),
    upvotes: Number(row.upvotes),
    status: row.status as QueueItem['status'],
    startedAt: row.started_at !== null ? Number(row.started_at) : null,
    createdAt: Number(row.created_at),
  };
}

function rowToLedgerEntry(row: Record<string, unknown>): LedgerEntry {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    tableCode: String(row.table_code),
    actionType: row.action_type as LedgerEntry['actionType'],
    refItemId: row.ref_item_id ? String(row.ref_item_id) : null,
    description: String(row.description),
    amountPaise: Number(row.amount_paise),
    status: row.status as LedgerEntry['status'],
    createdAt: Number(row.created_at),
  };
}

function rowToDedication(row: Record<string, unknown>): Dedication {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    tableCode: String(row.table_code),
    queueItemId: row.queue_item_id ? String(row.queue_item_id) : null,
    message: String(row.message),
    amountPaise: Number(row.amount_paise),
    status: row.status as Dedication['status'],
    createdAt: Number(row.created_at),
  };
}

function rowToPriceQuote(row: Record<string, unknown>): PriceQuote {
  return {
    quoteId: String(row.quote_id),
    sessionId: String(row.session_id),
    pricePaise: Number(row.price_paise),
    actionType: row.action_type as LedgerActionType,
    expiresAt: Number(row.expires_at),
    consumed: Boolean(row.consumed),
  };
}

export class VenueRoom {
  public readonly venueSlug: string;
  public readonly db: Database.Database;
  public readonly bootedAt: number;
  public readonly appliedMigrations: number[];

  private readonly connections = new Map<string, RoomConnectionMeta>();
  // Active table PINs held strictly in volatile memory for Admin display (never stored plaintext in SQLite)
  private readonly activeTablePins = new Map<string, string>();
  private catalogProvider: VenueCatalogProvider | null = null;

  // Single unified alarm multiplexer mirroring Cloudflare Durable Object Alarms
  private alarmTimer: ReturnType<typeof setTimeout> | null = null;
  private demoBotTimer: ReturnType<typeof setInterval> | null = null;
  private demoBotTickSeq = 0;
  private lastDecayTickAt: number | null = null;
  private lastAppliedScheduleId: string | null = null;
  private hostPlaybackState: HostPlaybackStatus = {
    connected: false,
    state: 'IDLE',
    spotifyTrackId: null,
    positionMs: 0,
    durationMs: 0,
    updatedAt: Date.now(),
  };

  constructor(
    venueSlug: string,
    dbPath: string,
    defaultPlaylistId: string | null = DEMO_PLAYLIST_CHILL_ID,
    catalogProvider: VenueCatalogProvider | null = null
  ) {
    if (!SAFE_SLUG_PATTERN.test(venueSlug)) {
      throw new Error(`Invalid venue slug: ${venueSlug}`);
    }
    this.venueSlug = venueSlug;
    this.bootedAt = Date.now();
    this.catalogProvider = catalogProvider;

    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }

    this.db = new Database(dbPath);
    if (dbPath !== ':memory:') {
      this.db.pragma('journal_mode = WAL');
    }

    // Mirrors Durable Object blockConcurrencyWhile() cold-boot migrations
    this.appliedMigrations = runRoomMigrations(this.db, defaultPlaylistId);
    this.scheduleNextAlarm();
  }

  public setCatalogProvider(provider: VenueCatalogProvider): void {
    this.catalogProvider = provider;
  }

  public getConfig(): RoomConfig {
    const row = this.db.prepare('SELECT * FROM room_config WHERE id = 1').get() as Record<string, unknown>;
    return {
      id: 1,
      floorPaise: Number(row.floor_paise),
      ceilingPaise: Number(row.ceiling_paise),
      crashPaise: Number(row.crash_paise),
      baseSpikePaise: Number(row.base_spike_paise),
      surgeSpikePaise: Number(row.surge_spike_paise),
      surgeQueueThreshold: Number(row.surge_queue_threshold),
      decayPaisePerMin: Number(row.decay_paise_per_min),
      freeQuotaPerHour: Number(row.free_quota_per_hour),
      freeCooldownSec: Number(row.free_cooldown_sec),
      tableSpendCapPaise: Number(row.table_spend_cap_paise),
      allowExplicit: Boolean(row.allow_explicit),
      queueFrozen: Boolean(row.queue_frozen),
      activePlaylistId: row.active_playlist_id ? String(row.active_playlist_id) : null,
      crashUntil: row.crash_until !== null ? Number(row.crash_until) : null,
      currentPricePaise: Number(row.current_price_paise),
      lastPaidAt: row.last_paid_at !== null ? Number(row.last_paid_at) : null,
      demoBotsEnabled: Boolean(row.demo_bots_enabled),
    };
  }

  public getRecentPriceTicks(limit = 60): PriceTick[] {
    const rows = this.db
      .prepare('SELECT id, price_paise, reason, created_at FROM price_ticks ORDER BY id DESC LIMIT ?')
      .all(limit) as Array<{ id: number; price_paise: number; reason: PriceTick['reason']; created_at: number }>;

    return rows.reverse().map((r) => ({
      id: r.id,
      pricePaise: r.price_paise,
      reason: r.reason,
      createdAt: r.created_at,
    }));
  }

  public getHealth(): VenueRoomHealth {
    const config = this.getConfig();
    const openTables = this.db
      .prepare("SELECT COUNT(*) as cnt FROM table_sessions WHERE status = 'OPEN'")
      .get() as { cnt: number };
    const queued = this.db
      .prepare("SELECT COUNT(*) as cnt FROM queue_items WHERE status = 'QUEUED'")
      .get() as { cnt: number };

    return {
      venueSlug: this.venueSlug,
      bootedAt: this.bootedAt,
      appliedMigrations: this.appliedMigrations,
      currentPricePaise: config.currentPricePaise,
      openTableCount: openTables.cnt,
      queuedCount: queued.cnt,
      queueFrozen: config.queueFrozen,
      connectedClients: this.connections.size,
      crashUntil: config.crashUntil,
    };
  }

  // --- Unified Alarm Multiplexer (Idle Decay + Market Crash + Playback Watchdog + Vibe Autopilot) ---

  private static readonly PLAYBACK_WATCHDOG_GRACE_MS = 5_000;

  public scheduleNextAlarm(nowMs = Date.now()): number | null {
    if (this.alarmTimer) {
      clearTimeout(this.alarmTimer);
      this.alarmTimer = null;
    }

    const config = this.getConfig();
    const candidates: number[] = [];

    if (config.crashUntil !== null) {
      candidates.push(Math.max(nowMs, config.crashUntil));
    } else if (config.currentPricePaise > config.floorPaise) {
      const idleReadyAt =
        config.lastPaidAt !== null
          ? config.lastPaidAt + PRICING_DEFAULTS.DECAY_IDLE_MS
          : nowMs + PRICING_DEFAULTS.DECAY_INTERVAL_MS;
      const nextStepAt =
        this.lastDecayTickAt !== null
          ? this.lastDecayTickAt + PRICING_DEFAULTS.DECAY_INTERVAL_MS
          : idleReadyAt;
      candidates.push(Math.max(idleReadyAt, nextStepAt));
    }

    // Playback watchdog: auto-advance if the current track's duration expires without a host ENDED report
    const nowPlaying = this.getNowPlaying();
    if (nowPlaying && nowPlaying.startedAt !== null && this.hostPlaybackState.state !== 'PAUSED') {
      const watchdogAt = nowPlaying.startedAt + nowPlaying.durationMs + VenueRoom.PLAYBACK_WATCHDOG_GRACE_MS;
      candidates.push(Math.max(nowMs + 250, watchdogAt));
    }

    // Time-Based Vibe Autopilot check boundary
    const schedData = this.catalogProvider?.getPlaylistSchedules?.(this.venueSlug);
    if (schedData && schedData.schedules.some((s) => s.isActive)) {
      const resolved = resolveScheduledPlaylist(schedData.schedules, schedData.timezone, nowMs);
      candidates.push(nowMs + resolved.nextCheckDelayMs);
    }

    if (candidates.length === 0) {
      return null;
    }

    const nextAt = Math.min(...candidates);
    const delayMs = Math.max(50, Math.min(nextAt - nowMs, 60_000));
    this.alarmTimer = setTimeout(() => {
      this.alarmTimer = null;
      this.runAlarmCheck(Date.now());
    }, delayMs);
    this.alarmTimer.unref?.();

    return nextAt;
  }

  /**
   * Evaluates Time-Based Vibe Autopilot schedules against the venue's local clock.
   * When `force` is true (manual admin sync), always aligns active_playlist_id to the matching window.
   * When `force` is false (alarm tick), swaps automatically whenever entering a new schedule window.
   */
  public evaluateVibeSchedule(
    nowMs = Date.now(),
    force = false
  ): { swapped: boolean; activePlaylistId: string | null; matchedScheduleId: string | null } {
    const schedData = this.catalogProvider?.getPlaylistSchedules?.(this.venueSlug);
    const config = this.getConfig();
    if (!schedData || schedData.schedules.length === 0) {
      return { swapped: false, activePlaylistId: config.activePlaylistId, matchedScheduleId: null };
    }

    const { matchedSchedule } = resolveScheduledPlaylist(schedData.schedules, schedData.timezone, nowMs);
    if (!matchedSchedule) {
      this.lastAppliedScheduleId = null;
      return { swapped: false, activePlaylistId: config.activePlaylistId, matchedScheduleId: null };
    }

    const windowChanged = this.lastAppliedScheduleId !== matchedSchedule.id;
    if ((force || windowChanged) && config.activePlaylistId !== matchedSchedule.playlistId) {
      this.lastAppliedScheduleId = matchedSchedule.id;
      this.db.prepare('UPDATE room_config SET active_playlist_id = ? WHERE id = 1').run(matchedSchedule.playlistId);
      this.broadcastFullSnapshots();
      return {
        swapped: true,
        activePlaylistId: matchedSchedule.playlistId,
        matchedScheduleId: matchedSchedule.id,
      };
    }

    this.lastAppliedScheduleId = matchedSchedule.id;
    return {
      swapped: false,
      activePlaylistId: config.activePlaylistId,
      matchedScheduleId: matchedSchedule.id,
    };
  }

  /**
   * Executes due alarm checks (Market Crash expiration, idle price decay, playback watchdog, and Vibe Autopilot).
   * Public so deterministic tests can advance virtual time without sleeping.
   */
  public runAlarmCheck(nowMs = Date.now()): {
    crashRecovered: boolean;
    decayed: boolean;
    trackAdvanced: boolean;
    playlistSwapped: boolean;
  } {
    if (!this.db.open) {
      return { crashRecovered: false, decayed: false, trackAdvanced: false, playlistSwapped: false };
    }
    let crashRecovered = false;
    let decayed = false;
    let trackAdvanced = false;
    let playlistSwapped = false;

    const config = this.getConfig();

    // 1. Check Market Crash expiration
    if (config.crashUntil !== null && nowMs >= config.crashUntil) {
      const next = calculateNextPrice({
        ...config,
        nowMs,
        event: 'CRASH_EXPIRED',
      });

      const tick = this.recordPriceTickAndUpdateConfig({
        pricePaise: next.pricePaise,
        reason: 'RECOVERY',
        crashUntil: null,
        nowMs,
      });

      this.broadcast({
        type: 'TICKER_UPDATED',
        payload: {
          pricePaise: next.pricePaise,
          deltaPaise: next.deltaPaise,
          reason: 'RECOVERY',
          crashUntil: null,
          tickPoint: tick,
        },
      });
      this.broadcastFullSnapshots();
      crashRecovered = true;
    } else if (!isMarketCrashActive(config.crashUntil, nowMs) && config.currentPricePaise > config.floorPaise) {
      // 2. Check Idle Price Decay (every 60s when idle >= 120s since last paid action)
      const decayIntervalReady =
        this.lastDecayTickAt === null || nowMs - this.lastDecayTickAt >= PRICING_DEFAULTS.DECAY_INTERVAL_MS;

      if (decayIntervalReady) {
        const next = calculateNextPrice({
          ...config,
          nowMs,
          event: 'DECAY_TICK',
          lastPaidAt: config.lastPaidAt,
          idleThresholdMs: PRICING_DEFAULTS.DECAY_IDLE_MS,
        });

        if (next.changed && next.reason) {
          this.lastDecayTickAt = nowMs;
          const tick = this.recordPriceTickAndUpdateConfig({
            pricePaise: next.pricePaise,
            reason: next.reason,
            crashUntil: config.crashUntil,
            nowMs,
          });

          this.broadcast({
            type: 'TICKER_UPDATED',
            payload: {
              pricePaise: next.pricePaise,
              deltaPaise: next.deltaPaise,
              reason: next.reason,
              crashUntil: config.crashUntil,
              tickPoint: tick,
            },
          });
          decayed = true;
        }
      }
    }

    // 3. Playback Watchdog: advance if playing track outlived its duration + grace window
    const nowPlaying = this.getNowPlaying();
    if (
      nowPlaying &&
      nowPlaying.startedAt !== null &&
      this.hostPlaybackState.state !== 'PAUSED' &&
      nowMs >= nowPlaying.startedAt + nowPlaying.durationMs + VenueRoom.PLAYBACK_WATCHDOG_GRACE_MS
    ) {
      this.db.prepare("UPDATE queue_items SET status = 'PLAYED' WHERE id = ?").run(nowPlaying.id);
      this.promoteNextTrackIfIdle(nowMs, this.hasConnectedHost());
      this.broadcastQueueUpdated();
      trackAdvanced = true;
    }

    // 4. Time-Based Vibe Autopilot playlist rotation
    const scheduleEval = this.evaluateVibeSchedule(nowMs, false);
    if (scheduleEval.swapped) {
      playlistSwapped = true;
    }

    this.scheduleNextAlarm(nowMs);
    return { crashRecovered, decayed, trackAdvanced, playlistSwapped };
  }

  private recordPriceTickAndUpdateConfig(opts: {
    pricePaise: number;
    reason: PriceTick['reason'];
    crashUntil: number | null;
    lastPaidAt?: number | null;
    nowMs: number;
  }): PriceTick {
    if (opts.lastPaidAt !== undefined) {
      this.db
        .prepare(
          'UPDATE room_config SET current_price_paise = ?, crash_until = ?, last_paid_at = ? WHERE id = 1'
        )
        .run(opts.pricePaise, opts.crashUntil, opts.lastPaidAt);
    } else {
      this.db
        .prepare('UPDATE room_config SET current_price_paise = ?, crash_until = ? WHERE id = 1')
        .run(opts.pricePaise, opts.crashUntil);
    }

    const info = this.db
      .prepare('INSERT INTO price_ticks (price_paise, reason, created_at) VALUES (?, ?, ?)')
      .run(opts.pricePaise, opts.reason, opts.nowMs);

    return {
      id: Number(info.lastInsertRowid),
      pricePaise: opts.pricePaise,
      reason: opts.reason,
      createdAt: opts.nowMs,
    };
  }

  // --- Table Sessions & Rotating 4-Digit PINs ---

  public normalizeTableCode(rawCode: string): string {
    return rawCode.trim().toUpperCase();
  }

  public openTable(rawTableCode: string, explicitPin?: string): RoomActionResult<OpenTableResult> {
    const tableCode = this.normalizeTableCode(rawTableCode);
    if (!SAFE_TABLE_CODE.test(tableCode)) {
      return {
        ok: false,
        code: ERROR_CODES.VALIDATION_ERROR,
        message: 'Table code must be 1–24 alphanumeric characters.',
      };
    }

    const pin = explicitPin && /^\d{4}$/.test(explicitPin) ? explicitPin : generateTablePin();
    const pinHash = hashPassword(pin);
    const now = Date.now();

    const existingOpen = this.db
      .prepare("SELECT * FROM table_sessions WHERE table_code = ? AND status = 'OPEN' LIMIT 1")
      .get(tableCode) as Record<string, unknown> | undefined;

    let session: TableSession;
    if (existingOpen) {
      this.db
        .prepare('UPDATE table_sessions SET pin_hash = ? WHERE id = ?')
        .run(pinHash, String(existingOpen.id));
      session = rowToTableSession(existingOpen);
    } else {
      const id = `sess_${crypto.randomBytes(8).toString('hex')}`;
      const windowResetAt = now + 3_600_000;
      this.db
        .prepare(
          `INSERT INTO table_sessions (
            id, table_code, pin_hash, status, terms_accepted_at,
            free_adds_used, last_free_add_at, window_reset_at, total_spent_paise, opened_at
          ) VALUES (?, ?, ?, 'OPEN', NULL, 0, NULL, ?, 0, ?)`
        )
        .run(id, tableCode, pinHash, windowResetAt, now);

      const created = this.db.prepare('SELECT * FROM table_sessions WHERE id = ?').get(id) as Record<string, unknown>;
      session = rowToTableSession(created);
    }

    this.activeTablePins.set(session.id, pin);
    this.broadcastSnapshotsToAdmins();

    return { ok: true, data: { session, pin } };
  }

  public settleTable(rawTableCode: string, nowMs = Date.now()): RoomActionResult<SettledSessionArchivePayload> {
    const tableCode = this.normalizeTableCode(rawTableCode);
    const row = this.db
      .prepare("SELECT * FROM table_sessions WHERE table_code = ? AND status = 'OPEN' LIMIT 1")
      .get(tableCode) as Record<string, unknown> | undefined;

    if (!row) {
      return {
        ok: false,
        code: ERROR_CODES.NOT_FOUND,
        message: `No open session found for Table ${tableCode}.`,
      };
    }

    const sessionId = String(row.id);

    const tx = this.db.transaction(() => {
      // Invalidate session status and scrub PIN hash so old PIN can never re-authenticate
      this.db
        .prepare("UPDATE table_sessions SET status = 'SETTLED', pin_hash = 'SETTLED' WHERE id = ?")
        .run(sessionId);

      // Consume any outstanding price quotes for this settled session
      this.db.prepare('UPDATE price_locks SET consumed = 1 WHERE session_id = ?').run(sessionId);

      const settledRow = this.db.prepare('SELECT * FROM table_sessions WHERE id = ?').get(sessionId) as Record<
        string,
        unknown
      >;
      const ledgerRows = this.db
        .prepare('SELECT * FROM ledger_entries WHERE session_id = ? ORDER BY created_at ASC')
        .all(sessionId) as Array<Record<string, unknown>>;

      return {
        venueSlug: this.venueSlug,
        session: rowToTableSession(settledRow),
        settledAt: nowMs,
        entries: ledgerRows.map(rowToLedgerEntry),
      } satisfies SettledSessionArchivePayload;
    });

    const payload = tx();
    this.activeTablePins.delete(sessionId);

    // Flush finalized billing record into Global DB archive
    this.catalogProvider?.archiveSettledSession?.(payload);

    // Disconnect active guest sockets bound to this settled table session
    for (const conn of Array.from(this.connections.values())) {
      if (conn.sessionId === sessionId) {
        this.sendError(conn, ERROR_CODES.SESSION_SETTLED, `Table ${tableCode} has been settled. Thanks for vibing!`);
        try {
          conn.socket.close(4001, 'Session settled');
        } catch {
          // ignore
        }
        this.connections.delete(conn.id);
      }
    }

    this.broadcastSnapshotsToAdmins();
    return { ok: true, data: payload };
  }

  public getOpenTablesWithPins(): Array<
    TableSession & { pin: string | null; itemCount: number; ledgerEntries: LedgerEntry[] }
  > {
    const rows = this.db
      .prepare("SELECT * FROM table_sessions WHERE status = 'OPEN' ORDER BY table_code ASC")
      .all() as Array<Record<string, unknown>>;

    return rows.map((row) => {
      const session = rowToTableSession(row);
      const ledgerEntries = this.getSessionLedger(session.id);
      const itemCount = ledgerEntries.filter((e) => e.status === 'CHARGED').length;
      return {
        ...session,
        pin: this.activeTablePins.get(session.id) ?? null,
        itemCount,
        ledgerEntries,
      };
    });
  }

  public getSessionLedger(sessionId: string): LedgerEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM ledger_entries WHERE session_id = ? ORDER BY created_at DESC')
      .all(sessionId) as Array<Record<string, unknown>>;
    return rows.map(rowToLedgerEntry);
  }

  public getOpenTableSessionById(sessionId: string): TableSession | null {
    const row = this.db
      .prepare("SELECT * FROM table_sessions WHERE id = ? AND status = 'OPEN'")
      .get(sessionId) as Record<string, unknown> | undefined;
    return row ? rowToTableSession(row) : null;
  }

  public verifyTablePin(rawTableCode: string, pin: string): RoomActionResult<TableSession> {
    const tableCode = this.normalizeTableCode(rawTableCode);
    if (!/^\d{4}$/.test(pin.trim())) {
      return { ok: false, code: ERROR_CODES.INVALID_PIN, message: 'Enter a valid 4-digit Table PIN.' };
    }

    const row = this.db
      .prepare("SELECT * FROM table_sessions WHERE table_code = ? AND status = 'OPEN' LIMIT 1")
      .get(tableCode) as Record<string, unknown> | undefined;

    if (!row) {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_PIN,
        message: `Table ${tableCode} is not currently open. Ask your server to activate your table.`,
      };
    }

    const storedHash = String(row.pin_hash);
    if (!verifyPassword(pin.trim(), storedHash)) {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_PIN,
        message: 'Incorrect 4-digit Table PIN. Check the tent card on your table.',
      };
    }

    return { ok: true, data: rowToTableSession(row) };
  }

  // --- Queue State Helpers ---

  public getNowPlaying(): QueueItem | null {
    const row = this.db
      .prepare("SELECT * FROM queue_items WHERE status = 'PLAYING' ORDER BY started_at DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    return row ? rowToQueueItem(row) : null;
  }

  public getSortedQueue(): QueueItem[] {
    const rows = this.db
      .prepare("SELECT * FROM queue_items WHERE status = 'QUEUED'")
      .all() as Array<Record<string, unknown>>;
    return sortQueueItems(rows.map(rowToQueueItem));
  }

  public getSkipVoteStatus(nowPlaying: QueueItem | null): { count: number; threshold: number } {
    const openTables = (
      this.db.prepare("SELECT COUNT(*) as cnt FROM table_sessions WHERE status = 'OPEN'").get() as { cnt: number }
    ).cnt;
    const threshold = computeSkipVoteThreshold(openTables);
    if (!nowPlaying) {
      return { count: 0, threshold };
    }
    const votes = (
      this.db
        .prepare("SELECT COUNT(*) as cnt FROM queue_votes WHERE queue_item_id = ? AND vote_type = 'SKIP'")
        .get(nowPlaying.id) as { cnt: number }
    ).cnt;
    return { count: votes, threshold };
  }

  public getBlocklist(): BlocklistEntry[] {
    const rows = this.db
      .prepare('SELECT id, entity_type, spotify_id, label, created_at FROM blocklist ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      entityType: r.entity_type as BlocklistEntry['entityType'],
      spotifyId: String(r.spotify_id),
      label: String(r.label),
      createdAt: Number(r.created_at),
    }));
  }

  public addToBlocklist(entityType: 'TRACK' | 'ARTIST', spotifyId: string, label: string): void {
    const id = `blk_${crypto.randomBytes(6).toString('hex')}`;
    this.db
      .prepare(
        `INSERT OR IGNORE INTO blocklist (id, entity_type, spotify_id, label, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, entityType, spotifyId, label, Date.now());
  }

  public removeFromBlocklist(blocklistId: string): void {
    this.db.prepare('DELETE FROM blocklist WHERE id = ?').run(blocklistId);
  }

  public hasConnectedHost(): boolean {
    for (const conn of this.connections.values()) {
      if (conn.role === 'host' && conn.socket.readyState === 1) {
        return true;
      }
    }
    return false;
  }

  public getHostPlaybackStatus(): HostPlaybackStatus {
    return {
      ...this.hostPlaybackState,
      connected: this.hasConnectedHost(),
    };
  }

  private selectNextFallbackTrack(nowMs: number): Track | null {
    const config = this.getConfig();
    const activeTracks = this.catalogProvider
      ? this.catalogProvider.getActiveTracks(this.venueSlug, config.activePlaylistId)
      : [];
    if (activeTracks.length === 0) {
      return null;
    }

    const blockRows = this.db
      .prepare('SELECT entity_type, spotify_id FROM blocklist')
      .all() as Array<{ entity_type: string; spotify_id: string }>;
    const blockedTracks = new Set(blockRows.filter((b) => b.entity_type === 'TRACK').map((b) => b.spotify_id));
    const blockedArtists = new Set(blockRows.filter((b) => b.entity_type === 'ARTIST').map((b) => b.spotify_id));

    const eligible = activeTracks.filter((track) => {
      if (!config.allowExplicit && track.explicit) return false;
      if (blockedTracks.has(track.spotifyTrackId)) return false;
      if (blockedArtists.has(track.artistId)) return false;
      return true;
    });

    if (eligible.length === 0) {
      return null;
    }

    // Prefer tracks not played within the 60-minute duplicate cooldown window
    const recentCutoff = nowMs - QUOTA_DEFAULTS.DUPLICATE_TRACK_COOLDOWN_MS;
    const recentRows = this.db
      .prepare(
        `SELECT spotify_track_id, MAX(created_at) as last_at
         FROM queue_items
         WHERE status IN ('QUEUED', 'PLAYING', 'PLAYED', 'SKIPPED', 'NUKED')
         GROUP BY spotify_track_id`
      )
      .all() as Array<{ spotify_track_id: string; last_at: number }>;

    const lastPlayedMap = new Map(recentRows.map((r) => [r.spotify_track_id, r.last_at]));
    const unplayedRecently = eligible.filter((t) => {
      const last = lastPlayedMap.get(t.spotifyTrackId);
      return last === undefined || last < recentCutoff;
    });

    if (unplayedRecently.length > 0) {
      return unplayedRecently[0];
    }

    // If entire playlist has played recently, pick the least recently played eligible track
    return [...eligible].sort((a, b) => {
      const aTime = lastPlayedMap.get(a.spotifyTrackId) ?? 0;
      const bTime = lastPlayedMap.get(b.spotifyTrackId) ?? 0;
      return aTime - bTime;
    })[0];
  }

  public startFallbackIfIdle(nowMs = Date.now()): RoomActionResult<QueueItem> {
    const existing = this.getNowPlaying();
    if (existing) {
      return { ok: true, data: existing };
    }
    const promoted = this.promoteNextTrackIfIdle(nowMs, true);
    if (!promoted) {
      return {
        ok: false,
        code: ERROR_CODES.NOT_FOUND,
        message: 'No eligible tracks available in the active curated playlist for auto-fallback.',
      };
    }
    this.broadcastQueueUpdated();
    this.scheduleNextAlarm(nowMs);
    return { ok: true, data: promoted };
  }

  public handleHostPlayerState(
    payload: {
      state: 'PLAYING' | 'PAUSED' | 'ENDED' | 'ERROR';
      spotifyTrackId: string | null;
      positionMs: number;
      durationMs: number;
    },
    nowMs = Date.now()
  ): { advanced: boolean; nowPlaying: QueueItem | null } {
    this.hostPlaybackState = {
      connected: this.hasConnectedHost(),
      state: payload.state,
      spotifyTrackId: payload.spotifyTrackId,
      positionMs: payload.positionMs,
      durationMs: payload.durationMs,
      updatedAt: nowMs,
    };

    const current = this.getNowPlaying();

    if (payload.state === 'ENDED' || payload.state === 'ERROR') {
      let advanced = false;
      if (
        current &&
        (!payload.spotifyTrackId || payload.spotifyTrackId === current.spotifyTrackId)
      ) {
        const nextStatus = payload.state === 'ENDED' ? 'PLAYED' : 'SKIPPED';
        this.db.prepare('UPDATE queue_items SET status = ? WHERE id = ?').run(nextStatus, current.id);
        advanced = true;
      }

      const promoted = this.promoteNextTrackIfIdle(nowMs, true);
      if (promoted) {
        this.hostPlaybackState = {
          connected: this.hasConnectedHost(),
          state: 'PLAYING',
          spotifyTrackId: promoted.spotifyTrackId,
          positionMs: 0,
          durationMs: promoted.durationMs,
          updatedAt: nowMs,
        };
      }
      this.scheduleNextAlarm(nowMs);
      this.broadcastQueueUpdated();
      return { advanced: advanced || Boolean(promoted), nowPlaying: promoted };
    }

    // If host is idle/playing with no active track and queue has items, promote immediately
    if (!current && payload.state === 'PLAYING') {
      const promoted = this.promoteNextTrackIfIdle(nowMs, true);
      if (promoted) {
        this.scheduleNextAlarm(nowMs);
        this.broadcastQueueUpdated();
        return { advanced: true, nowPlaying: promoted };
      }
    }

    this.scheduleNextAlarm(nowMs);
    return { advanced: false, nowPlaying: current };
  }

  public adminHostPause(): RoomActionResult<void> {
    this.hostPlaybackState = {
      ...this.hostPlaybackState,
      connected: this.hasConnectedHost(),
      state: 'PAUSED',
      updatedAt: Date.now(),
    };
    this.broadcastToTag('role:host', { type: 'HOST_COMMAND', payload: { action: 'PAUSE' } });
    this.broadcastFullSnapshots();
    return { ok: true, data: undefined };
  }

  public adminHostResume(): RoomActionResult<void> {
    const nowMs = Date.now();
    const nowPlaying = this.getNowPlaying() ?? this.promoteNextTrackIfIdle(nowMs, true);
    this.hostPlaybackState = {
      ...this.hostPlaybackState,
      connected: this.hasConnectedHost(),
      state: nowPlaying ? 'PLAYING' : 'IDLE',
      spotifyTrackId: nowPlaying?.spotifyTrackId ?? null,
      updatedAt: nowMs,
    };
    this.broadcastToTag('role:host', { type: 'HOST_COMMAND', payload: { action: 'RESUME' } });
    this.broadcastQueueUpdated();
    this.broadcastFullSnapshots();
    this.scheduleNextAlarm(nowMs);
    return { ok: true, data: undefined };
  }

  public notifyCatalogChanged(): void {
    this.scheduleNextAlarm();
    this.broadcastFullSnapshots();
  }

  public notifyPromosChanged(): void {
    this.broadcastFullSnapshots();
  }

  public getPendingDedications(): Dedication[] {
    const rows = this.db
      .prepare("SELECT * FROM dedications WHERE status = 'PENDING' ORDER BY created_at ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map(rowToDedication);
  }

  public getRecentApprovedDedications(limit = 10): ApprovedDedicationItem[] {
    const rows = this.db
      .prepare(
        `SELECT d.id, d.table_code, d.message, d.created_at, q.title as track_title
         FROM dedications d
         LEFT JOIN queue_items q ON q.id = d.queue_item_id
         WHERE d.status IN ('APPROVED', 'SHOWN')
         ORDER BY d.created_at DESC
         LIMIT ?`
      )
      .all(limit) as Array<{
      id: string;
      table_code: string;
      message: string;
      created_at: number;
      track_title: string | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      tableCode: r.table_code,
      message: r.message,
      trackTitle: r.track_title ?? null,
      createdAt: Number(r.created_at),
    }));
  }

  public submitDedication(
    sessionId: string,
    quoteId: string,
    rawMessage: string,
    queueItemId?: string,
    acceptTerms = false,
    nowMs = Date.now()
  ): RoomActionResult<{ dedication: Dedication; ledgerEntry: LedgerEntry }> {
    const check = validateDedicationMessage(rawMessage);
    if (!check.valid) {
      return {
        ok: false,
        code: check.reason === 'PROFANITY' ? ERROR_CODES.PROFANITY_DETECTED : ERROR_CODES.VALIDATION_ERROR,
        message: check.message ?? 'Invalid dedication message.',
      };
    }

    const config = this.getConfig();

    const tx = this.db.transaction(
      (): RoomActionResult<{ dedication: Dedication; ledgerEntry: LedgerEntry }> => {
        const sessionRow = this.db
          .prepare('SELECT * FROM table_sessions WHERE id = ?')
          .get(sessionId) as Record<string, unknown> | undefined;

        if (!sessionRow || sessionRow.status !== 'OPEN') {
          return { ok: false, code: ERROR_CODES.SESSION_SETTLED, message: 'Your table session is closed.' };
        }
        const session = rowToTableSession(sessionRow);

        const quoteRow = this.db
          .prepare('SELECT * FROM price_locks WHERE quote_id = ?')
          .get(quoteId) as Record<string, unknown> | undefined;
        const quote = quoteRow ? rowToPriceQuote(quoteRow) : null;

        const validity = isQuoteValid(quote, sessionId, nowMs);
        if (!validity.valid || !quote || quote.actionType !== 'DEDICATION') {
          const code = validity.reason ?? ERROR_CODES.QUOTE_INVALID;
          const msg =
            code === 'QUOTE_EXPIRED'
              ? 'Your 30-second dedication price lock expired. Lock a fresh quote to send.'
              : 'Invalid or already used dedication quote.';
          return { ok: false, code, message: msg };
        }

        if (session.termsAcceptedAt === null) {
          if (!acceptTerms) {
            return {
              ok: false,
              code: ERROR_CODES.TERMS_NOT_ACCEPTED,
              message: `Please confirm that charges will be added to Table ${session.tableCode}'s final venue bill.`,
            };
          }
          this.db.prepare('UPDATE table_sessions SET terms_accepted_at = ? WHERE id = ?').run(nowMs, session.id);
        }

        if (session.totalSpentPaise + quote.pricePaise > config.tableSpendCapPaise) {
          return {
            ok: false,
            code: ERROR_CODES.SPEND_CAP_REACHED,
            message: `This dedication exceeds Table ${session.tableCode}'s ₹${Math.floor(
              config.tableSpendCapPaise / 100
            )} spend cap.`,
          };
        }

        let validQueueItemId: string | null = null;
        if (queueItemId) {
          const found = this.db.prepare('SELECT id FROM queue_items WHERE id = ?').get(queueItemId) as
            | { id: string }
            | undefined;
          if (found) {
            validQueueItemId = found.id;
          }
        }

        this.db.prepare('UPDATE price_locks SET consumed = 1 WHERE quote_id = ?').run(quote.quoteId);

        const dedicationId = `ded_${crypto.randomBytes(8).toString('hex')}`;
        this.db
          .prepare(
            `INSERT INTO dedications (
              id, session_id, table_code, queue_item_id, message, amount_paise, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`
          )
          .run(dedicationId, session.id, session.tableCode, validQueueItemId, check.cleaned, quote.pricePaise, nowMs);

        const ledgerId = `led_${crypto.randomBytes(8).toString('hex')}`;
        const description = `TV Shoutout: "${check.cleaned.slice(0, 48)}${check.cleaned.length > 48 ? '…' : ''}"`;
        this.db
          .prepare(
            `INSERT INTO ledger_entries (
              id, session_id, table_code, action_type, ref_item_id, description, amount_paise, status, created_at
            ) VALUES (?, ?, ?, 'DEDICATION', ?, ?, ?, 'CHARGED', ?)`
          )
          .run(ledgerId, session.id, session.tableCode, dedicationId, description, quote.pricePaise, nowMs);

        this.db
          .prepare('UPDATE table_sessions SET total_spent_paise = total_spent_paise + ? WHERE id = ?')
          .run(quote.pricePaise, session.id);

        const dedRow = this.db.prepare('SELECT * FROM dedications WHERE id = ?').get(dedicationId) as Record<
          string,
          unknown
        >;
        const ledRow = this.db.prepare('SELECT * FROM ledger_entries WHERE id = ?').get(ledgerId) as Record<
          string,
          unknown
        >;

        return {
          ok: true,
          data: {
            dedication: rowToDedication(dedRow),
            ledgerEntry: rowToLedgerEntry(ledRow),
          },
        };
      }
    );

    const result = tx();
    if (!result.ok) {
      return result;
    }

    this.broadcastLedgerUpdated(sessionId);
    this.sendSnapshotToSession(sessionId);
    this.broadcastSnapshotsToAdmins();
    return result;
  }

  public adminModerateDedication(
    dedicationId: string,
    decision: 'APPROVED' | 'REJECTED'
  ): RoomActionResult<{ dedication: Dedication; trackTitle: string | null }> {
    const tx = this.db.transaction(
      (): RoomActionResult<{ dedication: Dedication; trackTitle: string | null; refundedSessionId: string | null }> => {
        const row = this.db
          .prepare("SELECT * FROM dedications WHERE id = ? AND status = 'PENDING'")
          .get(dedicationId) as Record<string, unknown> | undefined;

        if (!row) {
          return { ok: false, code: ERROR_CODES.NOT_FOUND, message: 'Pending dedication not found.' };
        }

        const dedication = rowToDedication(row);
        this.db.prepare('UPDATE dedications SET status = ? WHERE id = ?').run(decision, dedication.id);

        let trackTitle: string | null = null;
        if (dedication.queueItemId) {
          const qi = this.db
            .prepare('SELECT title FROM queue_items WHERE id = ?')
            .get(dedication.queueItemId) as { title: string } | undefined;
          trackTitle = qi?.title ?? null;
        }

        let refundedSessionId: string | null = null;
        if (decision === 'REJECTED') {
          const entry = this.db
            .prepare(
              `SELECT id, amount_paise FROM ledger_entries
               WHERE ref_item_id = ? AND action_type = 'DEDICATION' AND status = 'CHARGED'
               LIMIT 1`
            )
            .get(dedication.id) as { id: string; amount_paise: number } | undefined;

          if (entry) {
            this.db.prepare("UPDATE ledger_entries SET status = 'REFUNDED' WHERE id = ?").run(entry.id);
            this.db
              .prepare(
                'UPDATE table_sessions SET total_spent_paise = MAX(0, total_spent_paise - ?) WHERE id = ?'
              )
              .run(entry.amount_paise, dedication.sessionId);
            refundedSessionId = dedication.sessionId;
          }
        }

        const updatedRow = this.db.prepare('SELECT * FROM dedications WHERE id = ?').get(dedication.id) as Record<
          string,
          unknown
        >;
        return {
          ok: true,
          data: {
            dedication: rowToDedication(updatedRow),
            trackTitle,
            refundedSessionId,
          },
        };
      }
    );

    const result = tx();
    if (!result.ok) {
      return result;
    }

    if (decision === 'APPROVED') {
      const evt: ServerEvent = {
        type: 'DEDICATION_APPROVED',
        payload: {
          id: result.data.dedication.id,
          tableCode: result.data.dedication.tableCode,
          message: result.data.dedication.message,
          trackTitle: result.data.trackTitle,
        },
      };
      this.broadcastToTag('role:screen', evt);
      this.broadcastToTag('role:admin', evt);
      this.broadcastToTag('role:guest', evt);
      this.broadcastFullSnapshots();
    } else {
      if (result.data.refundedSessionId) {
        this.broadcastLedgerUpdated(result.data.refundedSessionId);
        this.sendSnapshotToSession(result.data.refundedSessionId);
      }
      this.broadcastSnapshotsToAdmins();
    }

    return {
      ok: true,
      data: {
        dedication: result.data.dedication,
        trackTitle: result.data.trackTitle,
      },
    };
  }

  private promoteNextTrackIfIdle(nowMs: number, allowAutoFallback = false): QueueItem | null {
    const existing = this.getNowPlaying();
    if (existing) {
      return existing;
    }
    const queue = this.getSortedQueue();
    const next = queue[0];
    let promoted: QueueItem | null = null;

    if (next) {
      this.db
        .prepare("UPDATE queue_items SET status = 'PLAYING', started_at = ? WHERE id = ?")
        .run(nowMs, next.id);
      const updated = this.db.prepare('SELECT * FROM queue_items WHERE id = ?').get(next.id) as Record<string, unknown>;
      promoted = rowToQueueItem(updated);
    } else if (allowAutoFallback) {
      const fallbackTrack = this.selectNextFallbackTrack(nowMs);
      if (!fallbackTrack) {
        return null;
      }
      const itemId = `qi_${crypto.randomBytes(8).toString('hex')}`;
      this.db
        .prepare(
          `INSERT INTO queue_items (
            id, spotify_track_id, title, artist, album_art_url, duration_ms,
            added_by_session_id, table_code, tier, bid_paise, upvotes, status, started_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, 'HOUSE', 'FALLBACK', 0, 0, 'PLAYING', ?, ?)`
        )
        .run(
          itemId,
          fallbackTrack.spotifyTrackId,
          fallbackTrack.title,
          fallbackTrack.artist,
          fallbackTrack.albumArtUrl,
          fallbackTrack.durationMs,
          nowMs,
          nowMs
        );
      const inserted = this.db.prepare('SELECT * FROM queue_items WHERE id = ?').get(itemId) as Record<string, unknown>;
      promoted = rowToQueueItem(inserted);
    } else {
      return null;
    }

    this.broadcastToTag('role:host', {
      type: 'HOST_COMMAND',
      payload: {
        action: 'PLAY_URI',
        spotifyUri: `spotify:track:${promoted.spotifyTrackId}`,
        positionMs: 0,
      },
    });
    this.scheduleNextAlarm(nowMs);
    return promoted;
  }

  private validateCatalogTrack(spotifyTrackId: string, config: RoomConfig): RoomActionResult<Track> {
    const activeTracks = this.catalogProvider
      ? this.catalogProvider.getActiveTracks(this.venueSlug, config.activePlaylistId)
      : [];
    const track = activeTracks.find((t) => t.spotifyTrackId === spotifyTrackId);
    if (!track) {
      return {
        ok: false,
        code: ERROR_CODES.TRACK_NOT_IN_PLAYLIST,
        message: 'This track is not in the venue’s active curated playlist.',
      };
    }

    if (!config.allowExplicit && track.explicit) {
      return {
        ok: false,
        code: ERROR_CODES.TRACK_EXPLICIT_BLOCKED,
        message: 'Explicit tracks are disabled for this venue.',
      };
    }

    const blocked = this.db
      .prepare(
        `SELECT id FROM blocklist
         WHERE (entity_type = 'TRACK' AND spotify_id = ?)
            OR (entity_type = 'ARTIST' AND spotify_id = ?)
         LIMIT 1`
      )
      .get(track.spotifyTrackId, track.artistId);

    if (blocked) {
      return {
        ok: false,
        code: ERROR_CODES.TRACK_BLOCKLISTED,
        message: 'This track or artist is currently blocked by the venue.',
      };
    }

    return { ok: true, data: track };
  }

  // --- Price Locks, Priority Play, Aux Wars Outbid, Market Crash ---

  public requestPriceQuote(
    sessionId: string,
    actionType: LedgerActionType,
    targetQueueItemId?: string,
    nowMs = Date.now()
  ): RoomActionResult<PriceQuote> {
    const session = this.getOpenTableSessionById(sessionId);
    if (!session) {
      return { ok: false, code: ERROR_CODES.SESSION_SETTLED, message: 'Your table session is closed.' };
    }

    const config = this.getConfig();
    if (config.queueFrozen && actionType !== 'DEDICATION') {
      return { ok: false, code: ERROR_CODES.QUEUE_FROZEN, message: 'The queue is currently paused by the venue.' };
    }

    const effectiveTicker = getEffectivePrice(
      config.currentPricePaise,
      config.floorPaise,
      config.ceilingPaise,
      config.crashPaise,
      config.crashUntil,
      nowMs
    );

    let pricePaise = effectiveTicker;

    if (actionType === 'DEDICATION') {
      pricePaise = PRICING_DEFAULTS.DEDICATION_PRICE_PAISE;
    } else if (actionType === 'AUX_OUTBID') {
      const sorted = this.getSortedQueue();
      const topPriority = sorted.find((item) => item.tier === 'PRIORITY') ?? null;

      if (targetQueueItemId) {
        const target = sorted.find((item) => item.id === targetQueueItemId);
        if (!target) {
          return { ok: false, code: ERROR_CODES.NOT_FOUND, message: 'Queued track not found for Aux War bid.' };
        }
      }

      if (topPriority) {
        const minOutbid = computeMinOutbid({
          currentTopBidPaise: topPriority.bidPaise,
          currentTickerPaise: effectiveTicker,
          floorPaise: config.floorPaise,
          ceilingPaise: config.ceilingPaise,
        });
        if (!minOutbid.canOutbid) {
          return {
            ok: false,
            code: ERROR_CODES.INVALID_OUTBID,
            message: 'Priority #1 is already locked at the venue maximum price ceiling.',
          };
        }
        pricePaise = minOutbid.minBidPaise;
      } else {
        pricePaise = effectiveTicker;
      }
    }

    const quote: PriceQuote = {
      quoteId: `q_${crypto.randomBytes(8).toString('hex')}`,
      sessionId,
      pricePaise,
      actionType,
      expiresAt: nowMs + PRICING_DEFAULTS.QUOTE_TTL_MS,
      consumed: false,
    };

    this.db
      .prepare(
        `INSERT INTO price_locks (quote_id, session_id, price_paise, action_type, expires_at, consumed)
         VALUES (?, ?, ?, ?, ?, 0)`
      )
      .run(quote.quoteId, quote.sessionId, quote.pricePaise, quote.actionType, quote.expiresAt);

    return { ok: true, data: quote };
  }

  public queueAddPriority(
    sessionId: string,
    quoteId: string,
    spotifyTrackId: string,
    acceptTerms = false,
    nowMs = Date.now()
  ): RoomActionResult<{ item: QueueItem; ledgerEntry: LedgerEntry; priceTick: PriceTick | null }> {
    const config = this.getConfig();
    if (config.queueFrozen) {
      return { ok: false, code: ERROR_CODES.QUEUE_FROZEN, message: 'The queue is currently paused by the venue.' };
    }

    const trackCheck = this.validateCatalogTrack(spotifyTrackId, config);
    if (!trackCheck.ok) {
      return trackCheck;
    }
    const track = trackCheck.data;

    const tx = this.db.transaction(
      (): RoomActionResult<{
        item: QueueItem;
        ledgerEntry: LedgerEntry;
        priceTick: PriceTick | null;
        deltaPaise: number;
        newPricePaise: number;
        displacedTable: string | null;
      }> => {
        const sessionRow = this.db
          .prepare('SELECT * FROM table_sessions WHERE id = ?')
          .get(sessionId) as Record<string, unknown> | undefined;

        if (!sessionRow || sessionRow.status !== 'OPEN') {
          return { ok: false, code: ERROR_CODES.SESSION_SETTLED, message: 'Your table session is closed.' };
        }
        const session = rowToTableSession(sessionRow);

        const quoteRow = this.db
          .prepare('SELECT * FROM price_locks WHERE quote_id = ?')
          .get(quoteId) as Record<string, unknown> | undefined;
        const quote = quoteRow ? rowToPriceQuote(quoteRow) : null;

        const validity = isQuoteValid(quote, sessionId, nowMs);
        if (!validity.valid || !quote || quote.actionType !== 'PRIORITY_SKIP') {
          const code = validity.reason ?? ERROR_CODES.QUOTE_INVALID;
          const msg =
            code === 'QUOTE_EXPIRED'
              ? 'Your 30-second price lock expired. Request a fresh quote to confirm.'
              : code === 'QUOTE_CONSUMED'
                ? 'This price quote was already used.'
                : 'Invalid price lock quote.';
          return { ok: false, code, message: msg };
        }

        // Mandatory T&C consent on first paid action
        if (session.termsAcceptedAt === null) {
          if (!acceptTerms) {
            return {
              ok: false,
              code: ERROR_CODES.TERMS_NOT_ACCEPTED,
              message: `Please confirm that charges will be added to Table ${session.tableCode}'s final venue bill.`,
            };
          }
          this.db.prepare('UPDATE table_sessions SET terms_accepted_at = ? WHERE id = ?').run(nowMs, session.id);
        }

        // Hard table spend cap check
        if (session.totalSpentPaise + quote.pricePaise > config.tableSpendCapPaise) {
          return {
            ok: false,
            code: ERROR_CODES.SPEND_CAP_REACHED,
            message: `This action exceeds Table ${session.tableCode}'s ₹${Math.floor(
              config.tableSpendCapPaise / 100
            )} spend cap. Ask staff to adjust your limit.`,
          };
        }

        // Duplicate track cooldown check
        const duplicateCutoff = nowMs - QUOTA_DEFAULTS.DUPLICATE_TRACK_COOLDOWN_MS;
        const duplicateRow = this.db
          .prepare(
            `SELECT id FROM queue_items
             WHERE spotify_track_id = ?
               AND (
                 status IN ('QUEUED', 'PLAYING')
                 OR (status IN ('PLAYED', 'SKIPPED', 'NUKED') AND created_at >= ?)
               )
             LIMIT 1`
          )
          .get(track.spotifyTrackId, duplicateCutoff);

        if (duplicateRow) {
          return {
            ok: false,
            code: ERROR_CODES.DUPLICATE_TRACK_COOLDOWN,
            message: 'This song is already queued or was played within the last 60 minutes.',
          };
        }

        const existingSorted = this.getSortedQueue();
        const previousTopPriority = existingSorted.find((i) => i.tier === 'PRIORITY') ?? null;
        const displacedTable =
          previousTopPriority && quote.pricePaise > previousTopPriority.bidPaise
            ? previousTopPriority.tableCode
            : null;

        // Consume price lock
        this.db.prepare('UPDATE price_locks SET consumed = 1 WHERE quote_id = ?').run(quote.quoteId);

        // Insert into PRIORITY lane
        const itemId = `qi_${crypto.randomBytes(8).toString('hex')}`;
        this.db
          .prepare(
            `INSERT INTO queue_items (
              id, spotify_track_id, title, artist, album_art_url, duration_ms,
              added_by_session_id, table_code, tier, bid_paise, upvotes, status, started_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PRIORITY', ?, 0, 'QUEUED', NULL, ?)`
          )
          .run(
            itemId,
            track.spotifyTrackId,
            track.title,
            track.artist,
            track.albumArtUrl,
            track.durationMs,
            session.id,
            session.tableCode,
            quote.pricePaise,
            nowMs
          );

        // Charge live table ledger
        const ledgerId = `led_${crypto.randomBytes(8).toString('hex')}`;
        const description = `Priority Play: ${track.title} — ${track.artist}`;
        this.db
          .prepare(
            `INSERT INTO ledger_entries (
              id, session_id, table_code, action_type, ref_item_id, description, amount_paise, status, created_at
            ) VALUES (?, ?, ?, 'PRIORITY_SKIP', ?, ?, ?, 'CHARGED', ?)`
          )
          .run(ledgerId, session.id, session.tableCode, itemId, description, quote.pricePaise, nowMs);

        this.db
          .prepare('UPDATE table_sessions SET total_spent_paise = total_spent_paise + ? WHERE id = ?')
          .run(quote.pricePaise, session.id);

        this.promoteNextTrackIfIdle(nowMs);

        // Spike stock ticker (unless locked in Market Crash)
        const currentQueueLen = this.getSortedQueue().length;
        const nextPrice = calculateNextPrice({
          ...config,
          nowMs,
          event: 'PAID_SKIP',
          queueLength: currentQueueLen,
        });

        let priceTick: PriceTick | null = null;
        if (nextPrice.changed && nextPrice.reason) {
          this.lastDecayTickAt = null;
          priceTick = this.recordPriceTickAndUpdateConfig({
            pricePaise: nextPrice.pricePaise,
            reason: nextPrice.reason,
            crashUntil: config.crashUntil,
            lastPaidAt: nowMs,
            nowMs,
          });
        } else {
          this.db.prepare('UPDATE room_config SET last_paid_at = ? WHERE id = 1').run(nowMs);
        }

        const itemRow = this.db.prepare('SELECT * FROM queue_items WHERE id = ?').get(itemId) as Record<
          string,
          unknown
        >;
        const ledgerRow = this.db.prepare('SELECT * FROM ledger_entries WHERE id = ?').get(ledgerId) as Record<
          string,
          unknown
        >;

        return {
          ok: true,
          data: {
            item: rowToQueueItem(itemRow),
            ledgerEntry: rowToLedgerEntry(ledgerRow),
            priceTick,
            deltaPaise: nextPrice.deltaPaise,
            newPricePaise: nextPrice.pricePaise,
            displacedTable,
          },
        };
      }
    );

    const result = tx();
    if (!result.ok) {
      return result;
    }

    this.scheduleNextAlarm(nowMs);
    this.broadcastQueueUpdated();
    if (result.data.priceTick) {
      this.broadcast({
        type: 'TICKER_UPDATED',
        payload: {
          pricePaise: result.data.newPricePaise,
          deltaPaise: result.data.deltaPaise,
          reason: result.data.priceTick.reason,
          crashUntil: this.getConfig().crashUntil,
          tickPoint: result.data.priceTick,
        },
      });
    }
    if (result.data.displacedTable && result.data.displacedTable !== result.data.item.tableCode) {
      this.broadcast({
        type: 'AUX_WAR_ALERT',
        payload: {
          challengerTable: result.data.item.tableCode,
          displacedTable: result.data.displacedTable,
          trackTitle: result.data.item.title,
          bidPaise: result.data.item.bidPaise,
        },
      });
    }
    this.broadcastLedgerUpdated(sessionId);
    this.sendSnapshotToSession(sessionId);
    this.broadcastSnapshotsToAdmins();

    return {
      ok: true,
      data: {
        item: result.data.item,
        ledgerEntry: result.data.ledgerEntry,
        priceTick: result.data.priceTick,
      },
    };
  }

  public auxOutbid(
    sessionId: string,
    quoteId: string,
    queueItemId: string,
    acceptTerms = false,
    nowMs = Date.now()
  ): RoomActionResult<{ item: QueueItem; ledgerEntry: LedgerEntry; priceTick: PriceTick | null }> {
    const config = this.getConfig();
    if (config.queueFrozen) {
      return { ok: false, code: ERROR_CODES.QUEUE_FROZEN, message: 'The queue is currently paused by the venue.' };
    }

    const tx = this.db.transaction(
      (): RoomActionResult<{
        item: QueueItem;
        ledgerEntry: LedgerEntry;
        priceTick: PriceTick | null;
        deltaPaise: number;
        newPricePaise: number;
        challengerTable: string;
        displacedTable: string | null;
      }> => {
        const sessionRow = this.db
          .prepare('SELECT * FROM table_sessions WHERE id = ?')
          .get(sessionId) as Record<string, unknown> | undefined;

        if (!sessionRow || sessionRow.status !== 'OPEN') {
          return { ok: false, code: ERROR_CODES.SESSION_SETTLED, message: 'Your table session is closed.' };
        }
        const session = rowToTableSession(sessionRow);

        const quoteRow = this.db
          .prepare('SELECT * FROM price_locks WHERE quote_id = ?')
          .get(quoteId) as Record<string, unknown> | undefined;
        const quote = quoteRow ? rowToPriceQuote(quoteRow) : null;

        const validity = isQuoteValid(quote, sessionId, nowMs);
        if (!validity.valid || !quote || quote.actionType !== 'AUX_OUTBID') {
          const code = validity.reason ?? ERROR_CODES.QUOTE_INVALID;
          const msg =
            code === 'QUOTE_EXPIRED'
              ? 'Your 30-second Aux War quote expired. Request a new bid.'
              : 'Invalid or already used Aux War quote.';
          return { ok: false, code, message: msg };
        }

        const itemRow = this.db
          .prepare("SELECT * FROM queue_items WHERE id = ? AND status = 'QUEUED'")
          .get(queueItemId) as Record<string, unknown> | undefined;

        if (!itemRow) {
          return { ok: false, code: ERROR_CODES.NOT_FOUND, message: 'Queued track not found.' };
        }
        const targetItem = rowToQueueItem(itemRow);

        // Must beat current #1 Priority track if another item holds Priority #1
        const sorted = this.getSortedQueue();
        const topPriority = sorted.find((i) => i.tier === 'PRIORITY') ?? null;
        if (topPriority && topPriority.id !== targetItem.id && quote.pricePaise <= topPriority.bidPaise) {
          return {
            ok: false,
            code: ERROR_CODES.INVALID_OUTBID,
            message: 'Another table already placed a higher bid. Request an updated Aux War quote.',
          };
        }
        if (quote.pricePaise <= targetItem.bidPaise) {
          return {
            ok: false,
            code: ERROR_CODES.INVALID_OUTBID,
            message: 'New bid must exceed the track’s current bid.',
          };
        }

        // If the same table is counter-bidding their own Priority item, charge only the incremental top-up
        const chargePaise =
          targetItem.tier === 'PRIORITY' && targetItem.addedBySessionId === session.id
            ? quote.pricePaise - targetItem.bidPaise
            : quote.pricePaise;

        if (session.termsAcceptedAt === null) {
          if (!acceptTerms) {
            return {
              ok: false,
              code: ERROR_CODES.TERMS_NOT_ACCEPTED,
              message: `Please confirm that charges will be added to Table ${session.tableCode}'s final venue bill.`,
            };
          }
          this.db.prepare('UPDATE table_sessions SET terms_accepted_at = ? WHERE id = ?').run(nowMs, session.id);
        }

        if (session.totalSpentPaise + chargePaise > config.tableSpendCapPaise) {
          return {
            ok: false,
            code: ERROR_CODES.SPEND_CAP_REACHED,
            message: `This bid exceeds Table ${session.tableCode}'s ₹${Math.floor(
              config.tableSpendCapPaise / 100
            )} spend cap.`,
          };
        }

        this.db.prepare('UPDATE price_locks SET consumed = 1 WHERE quote_id = ?').run(quote.quoteId);

        this.db
          .prepare("UPDATE queue_items SET tier = 'PRIORITY', bid_paise = ?, table_code = ?, added_by_session_id = ? WHERE id = ?")
          .run(quote.pricePaise, session.tableCode, session.id, targetItem.id);

        const ledgerId = `led_${crypto.randomBytes(8).toString('hex')}`;
        const description = `Aux War Bid: ${targetItem.title} — ${targetItem.artist}`;
        this.db
          .prepare(
            `INSERT INTO ledger_entries (
              id, session_id, table_code, action_type, ref_item_id, description, amount_paise, status, created_at
            ) VALUES (?, ?, ?, 'AUX_OUTBID', ?, ?, ?, 'CHARGED', ?)`
          )
          .run(ledgerId, session.id, session.tableCode, targetItem.id, description, chargePaise, nowMs);

        this.db
          .prepare('UPDATE table_sessions SET total_spent_paise = total_spent_paise + ? WHERE id = ?')
          .run(chargePaise, session.id);

        const nextPrice = calculateNextPrice({
          ...config,
          nowMs,
          event: 'OUTBID',
          queueLength: sorted.length,
        });

        let priceTick: PriceTick | null = null;
        if (nextPrice.changed && nextPrice.reason) {
          this.lastDecayTickAt = null;
          priceTick = this.recordPriceTickAndUpdateConfig({
            pricePaise: nextPrice.pricePaise,
            reason: nextPrice.reason,
            crashUntil: config.crashUntil,
            lastPaidAt: nowMs,
            nowMs,
          });
        } else {
          this.db.prepare('UPDATE room_config SET last_paid_at = ? WHERE id = 1').run(nowMs);
        }

        const updatedItemRow = this.db
          .prepare('SELECT * FROM queue_items WHERE id = ?')
          .get(targetItem.id) as Record<string, unknown>;
        const ledgerRow = this.db.prepare('SELECT * FROM ledger_entries WHERE id = ?').get(ledgerId) as Record<
          string,
          unknown
        >;

        const displacedTable =
          topPriority && topPriority.id !== targetItem.id ? topPriority.tableCode : null;

        return {
          ok: true,
          data: {
            item: rowToQueueItem(updatedItemRow),
            ledgerEntry: rowToLedgerEntry(ledgerRow),
            priceTick,
            deltaPaise: nextPrice.deltaPaise,
            newPricePaise: nextPrice.pricePaise,
            challengerTable: session.tableCode,
            displacedTable,
          },
        };
      }
    );

    const result = tx();
    if (!result.ok) {
      return result;
    }

    this.scheduleNextAlarm(nowMs);
    this.broadcastQueueUpdated();
    if (result.data.priceTick) {
      this.broadcast({
        type: 'TICKER_UPDATED',
        payload: {
          pricePaise: result.data.newPricePaise,
          deltaPaise: result.data.deltaPaise,
          reason: result.data.priceTick.reason,
          crashUntil: this.getConfig().crashUntil,
          tickPoint: result.data.priceTick,
        },
      });
    }
    this.broadcast({
      type: 'AUX_WAR_ALERT',
      payload: {
        challengerTable: result.data.challengerTable,
        displacedTable: result.data.displacedTable,
        trackTitle: result.data.item.title,
        bidPaise: result.data.item.bidPaise,
      },
    });
    this.broadcastLedgerUpdated(sessionId);
    this.sendSnapshotToSession(sessionId);
    this.broadcastSnapshotsToAdmins();

    return {
      ok: true,
      data: {
        item: result.data.item,
        ledgerEntry: result.data.ledgerEntry,
        priceTick: result.data.priceTick,
      },
    };
  }

  public adminTriggerCrash(
    durationMs: number = PRICING_DEFAULTS.CRASH_DURATION_MS,
    nowMs = Date.now()
  ): RoomActionResult<{ crashUntil: number; pricePaise: number }> {
    const config = this.getConfig();
    const safeDuration = Math.max(5_000, Math.min(1_800_000, Math.round(durationMs)));
    const crashUntil = nowMs + safeDuration;

    const next = calculateNextPrice({
      ...config,
      crashUntil,
      nowMs,
      event: 'TRIGGER_CRASH',
    });

    const tick = this.recordPriceTickAndUpdateConfig({
      pricePaise: next.pricePaise,
      reason: 'CRASH',
      crashUntil,
      nowMs,
    });

    this.scheduleNextAlarm(nowMs);

    this.broadcast({
      type: 'TICKER_UPDATED',
      payload: {
        pricePaise: next.pricePaise,
        deltaPaise: next.deltaPaise,
        reason: 'CRASH',
        crashUntil,
        tickPoint: tick,
      },
    });
    this.broadcastFullSnapshots();

    return { ok: true, data: { crashUntil, pricePaise: next.pricePaise } };
  }

  public adminUpdateConfig(partial: Partial<Omit<RoomConfig, 'id'>>): RoomActionResult<RoomConfig> {
    const current = this.getConfig();
    const floorPaise = partial.floorPaise !== undefined ? Math.max(100, Math.round(partial.floorPaise)) : current.floorPaise;
    const ceilingPaise =
      partial.ceilingPaise !== undefined
        ? Math.max(floorPaise, Math.round(partial.ceilingPaise))
        : Math.max(floorPaise, current.ceilingPaise);
    const crashPaise =
      partial.crashPaise !== undefined
        ? Math.max(100, Math.min(floorPaise, Math.round(partial.crashPaise)))
        : Math.min(floorPaise, current.crashPaise);
    const spendCap =
      partial.tableSpendCapPaise !== undefined
        ? Math.max(floorPaise, Math.round(partial.tableSpendCapPaise))
        : current.tableSpendCapPaise;
    const allowExplicit = partial.allowExplicit !== undefined ? (partial.allowExplicit ? 1 : 0) : current.allowExplicit ? 1 : 0;
    const freeQuota =
      partial.freeQuotaPerHour !== undefined ? Math.max(0, Math.round(partial.freeQuotaPerHour)) : current.freeQuotaPerHour;
    const freeCooldownSec =
      partial.freeCooldownSec !== undefined ? Math.max(0, Math.round(partial.freeCooldownSec)) : current.freeCooldownSec;

    const clampedCurrentPrice =
      current.crashUntil !== null && Date.now() < current.crashUntil
        ? crashPaise
        : clampPrice(current.currentPricePaise, floorPaise, ceilingPaise);

    this.db
      .prepare(
        `UPDATE room_config
         SET floor_paise = ?, ceiling_paise = ?, crash_paise = ?,
             table_spend_cap_paise = ?, allow_explicit = ?,
             free_quota_per_hour = ?, free_cooldown_sec = ?,
             current_price_paise = ?
         WHERE id = 1`
      )
      .run(
        floorPaise,
        ceilingPaise,
        crashPaise,
        spendCap,
        allowExplicit,
        freeQuota,
        freeCooldownSec,
        clampedCurrentPrice
      );

    const updated = this.getConfig();
    this.scheduleNextAlarm();
    this.broadcastFullSnapshots();
    return { ok: true, data: updated };
  }

  private refundPaidItemIfApplicable(queueItemId: string): string | null {
    const entries = this.db
      .prepare("SELECT id, session_id, amount_paise FROM ledger_entries WHERE ref_item_id = ? AND status = 'CHARGED'")
      .all(queueItemId) as Array<{ id: string; session_id: string; amount_paise: number }>;

    if (entries.length === 0) {
      return null;
    }

    let affectedSessionId: string | null = null;
    for (const entry of entries) {
      this.db.prepare("UPDATE ledger_entries SET status = 'REFUNDED' WHERE id = ?").run(entry.id);
      this.db
        .prepare(
          'UPDATE table_sessions SET total_spent_paise = MAX(0, total_spent_paise - ?) WHERE id = ?'
        )
        .run(entry.amount_paise, entry.session_id);
      affectedSessionId = entry.session_id;
    }
    return affectedSessionId;
  }

  // --- Core Queue Mutations (with automatic paid refund awareness) ---

  public queueAddFree(sessionId: string, spotifyTrackId: string, nowMs = Date.now()): RoomActionResult<QueueItem> {
    const config = this.getConfig();
    if (config.queueFrozen) {
      return {
        ok: false,
        code: ERROR_CODES.QUEUE_FROZEN,
        message: 'The queue is currently paused by the venue.',
      };
    }

    const trackCheck = this.validateCatalogTrack(spotifyTrackId, config);
    if (!trackCheck.ok) {
      return trackCheck;
    }
    const track = trackCheck.data;

    const tx = this.db.transaction((): RoomActionResult<QueueItem> => {
      const sessionRow = this.db
        .prepare('SELECT * FROM table_sessions WHERE id = ?')
        .get(sessionId) as Record<string, unknown> | undefined;

      if (!sessionRow || sessionRow.status !== 'OPEN') {
        return {
          ok: false,
          code: ERROR_CODES.SESSION_SETTLED,
          message: 'Your table session is closed. Scan the QR code again when seated.',
        };
      }

      const session = rowToTableSession(sessionRow);

      const duplicateCutoff = nowMs - QUOTA_DEFAULTS.DUPLICATE_TRACK_COOLDOWN_MS;
      const duplicateRow = this.db
        .prepare(
          `SELECT id FROM queue_items
           WHERE spotify_track_id = ?
             AND (
               status IN ('QUEUED', 'PLAYING')
               OR (status IN ('PLAYED', 'SKIPPED', 'NUKED') AND created_at >= ?)
             )
           LIMIT 1`
        )
        .get(track.spotifyTrackId, duplicateCutoff);

      if (duplicateRow) {
        return {
          ok: false,
          code: ERROR_CODES.DUPLICATE_TRACK_COOLDOWN,
          message: 'This song is already queued or was played within the last 60 minutes.',
        };
      }

      const nowPlaying = this.getNowPlaying();
      const sortedQueue = this.getSortedQueue();
      if (wouldExceedConsecutiveLimit(nowPlaying, sortedQueue, session.tableCode)) {
        return {
          ok: false,
          code: ERROR_CODES.CONSECUTIVE_LIMIT_REACHED,
          message: `Max ${QUOTA_DEFAULTS.MAX_CONSECUTIVE_PER_TABLE} consecutive songs per table. Let another table queue next.`,
        };
      }

      let freeAddsUsed = session.freeAddsUsed;
      let windowResetAt = session.windowResetAt;
      if (nowMs >= windowResetAt) {
        freeAddsUsed = 0;
        windowResetAt = nowMs + 3_600_000;
      }

      if (freeAddsUsed >= config.freeQuotaPerHour) {
        const minsLeft = Math.max(1, Math.ceil((windowResetAt - nowMs) / 60_000));
        return {
          ok: false,
          code: ERROR_CODES.QUOTA_EXCEEDED,
          message: `Table ${session.tableCode} used all ${config.freeQuotaPerHour} free adds this hour. Resets in ${minsLeft}m.`,
        };
      }

      const cooldownMs = config.freeCooldownSec * 1000;
      if (session.lastFreeAddAt !== null && nowMs - session.lastFreeAddAt < cooldownMs) {
        const secsLeft = Math.max(1, Math.ceil((cooldownMs - (nowMs - session.lastFreeAddAt)) / 1000));
        const minsLeft = Math.ceil(secsLeft / 60);
        return {
          ok: false,
          code: ERROR_CODES.COOLDOWN_ACTIVE,
          message: `Table ${session.tableCode} free-add cooldown active (${minsLeft}m left).`,
        };
      }

      this.db
        .prepare(
          `UPDATE table_sessions
           SET free_adds_used = ?, last_free_add_at = ?, window_reset_at = ?
           WHERE id = ?`
        )
        .run(freeAddsUsed + 1, nowMs, windowResetAt, session.id);

      const itemId = `qi_${crypto.randomBytes(8).toString('hex')}`;
      this.db
        .prepare(
          `INSERT INTO queue_items (
            id, spotify_track_id, title, artist, album_art_url, duration_ms,
            added_by_session_id, table_code, tier, bid_paise, upvotes, status, started_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'STANDARD', 0, 0, 'QUEUED', NULL, ?)`
        )
        .run(
          itemId,
          track.spotifyTrackId,
          track.title,
          track.artist,
          track.albumArtUrl,
          track.durationMs,
          session.id,
          session.tableCode,
          nowMs
        );

      this.promoteNextTrackIfIdle(nowMs);
      const inserted = this.db.prepare('SELECT * FROM queue_items WHERE id = ?').get(itemId) as Record<string, unknown>;
      return { ok: true, data: rowToQueueItem(inserted) };
    });

    const result = tx();
    if (result.ok) {
      this.broadcastQueueUpdated();
      this.sendSnapshotToSession(sessionId);
      this.broadcastSnapshotsToAdmins();
    }
    return result;
  }

  public toggleUpvote(sessionId: string, queueItemId: string, nowMs = Date.now()): RoomActionResult<{ upvoted: boolean; upvotes: number }> {
    const session = this.getOpenTableSessionById(sessionId);
    if (!session) {
      return { ok: false, code: ERROR_CODES.SESSION_SETTLED, message: 'Table session is not open.' };
    }

    const tx = this.db.transaction((): RoomActionResult<{ upvoted: boolean; upvotes: number }> => {
      const itemRow = this.db
        .prepare("SELECT * FROM queue_items WHERE id = ? AND status = 'QUEUED'")
        .get(queueItemId) as Record<string, unknown> | undefined;

      if (!itemRow) {
        return { ok: false, code: ERROR_CODES.NOT_FOUND, message: 'Queued track not found.' };
      }

      if (itemRow.tier !== 'STANDARD') {
        return {
          ok: false,
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'Priority lane tracks are ordered by Aux War bid, not upvotes.',
        };
      }

      const existingVote = this.db
        .prepare("SELECT 1 FROM queue_votes WHERE queue_item_id = ? AND session_id = ? AND vote_type = 'UPVOTE'")
        .get(queueItemId, sessionId);

      let upvoted = false;
      if (existingVote) {
        this.db
          .prepare("DELETE FROM queue_votes WHERE queue_item_id = ? AND session_id = ? AND vote_type = 'UPVOTE'")
          .run(queueItemId, sessionId);
        upvoted = false;
      } else {
        this.db
          .prepare(
            "INSERT INTO queue_votes (queue_item_id, session_id, vote_type, created_at) VALUES (?, ?, 'UPVOTE', ?)"
          )
          .run(queueItemId, sessionId, nowMs);
        upvoted = true;
      }

      const countRow = this.db
        .prepare("SELECT COUNT(*) as cnt FROM queue_votes WHERE queue_item_id = ? AND vote_type = 'UPVOTE'")
        .get(queueItemId) as { cnt: number };

      this.db.prepare('UPDATE queue_items SET upvotes = ? WHERE id = ?').run(countRow.cnt, queueItemId);
      return { ok: true, data: { upvoted, upvotes: countRow.cnt } };
    });

    const result = tx();
    if (result.ok) {
      this.broadcastQueueUpdated();
    }
    return result;
  }

  public voteSkipCurrent(
    sessionId: string,
    queueItemId: string,
    nowMs = Date.now()
  ): RoomActionResult<{ skipped: boolean; count: number; threshold: number }> {
    const session = this.getOpenTableSessionById(sessionId);
    if (!session) {
      return { ok: false, code: ERROR_CODES.SESSION_SETTLED, message: 'Table session is not open.' };
    }

    let refundedSessionId: string | null = null;

    const tx = this.db.transaction((): RoomActionResult<{ skipped: boolean; count: number; threshold: number }> => {
      const nowPlaying = this.getNowPlaying();
      if (!nowPlaying || nowPlaying.id !== queueItemId) {
        return { ok: false, code: ERROR_CODES.NOT_FOUND, message: 'That track is no longer playing.' };
      }

      this.db
        .prepare(
          "INSERT OR IGNORE INTO queue_votes (queue_item_id, session_id, vote_type, created_at) VALUES (?, ?, 'SKIP', ?)"
        )
        .run(queueItemId, sessionId, nowMs);

      const { count, threshold } = this.getSkipVoteStatus(nowPlaying);
      if (count >= threshold) {
        this.db.prepare("UPDATE queue_items SET status = 'SKIPPED' WHERE id = ?").run(nowPlaying.id);

        // Refund paid track automatically if skipped within first 45s
        if (
          nowPlaying.tier === 'PRIORITY' &&
          nowPlaying.startedAt !== null &&
          nowMs - nowPlaying.startedAt <= QUOTA_DEFAULTS.PAID_SKIP_REFUND_WINDOW_MS
        ) {
          refundedSessionId = this.refundPaidItemIfApplicable(nowPlaying.id);
        }

        this.promoteNextTrackIfIdle(nowMs, this.hasConnectedHost());
        return { ok: true, data: { skipped: true, count, threshold } };
      }

      return { ok: true, data: { skipped: false, count, threshold } };
    });

    const result = tx();
    if (result.ok) {
      if (result.data.skipped) {
        this.broadcastToTag('role:host', { type: 'HOST_COMMAND', payload: { action: 'SKIP' } });
      }
      if (refundedSessionId) {
        this.broadcastLedgerUpdated(refundedSessionId);
        this.sendSnapshotToSession(refundedSessionId);
        this.broadcastSnapshotsToAdmins();
      }
      this.broadcastQueueUpdated();
    }
    return result;
  }

  public adminNukeTrack(queueItemId: string, banTrack = false, nowMs = Date.now()): RoomActionResult<void> {
    let refundedSessionId: string | null = null;

    const tx = this.db.transaction((): RoomActionResult<void> => {
      const row = this.db
        .prepare("SELECT * FROM queue_items WHERE id = ? AND status IN ('QUEUED', 'PLAYING')")
        .get(queueItemId) as Record<string, unknown> | undefined;

      if (!row) {
        return { ok: false, code: ERROR_CODES.NOT_FOUND, message: 'Active or queued track not found.' };
      }

      const wasPlaying = row.status === 'PLAYING';
      this.db.prepare("UPDATE queue_items SET status = 'NUKED' WHERE id = ?").run(queueItemId);
      refundedSessionId = this.refundPaidItemIfApplicable(queueItemId);

      if (banTrack) {
        this.addToBlocklist('TRACK', String(row.spotify_track_id), `${String(row.title)} — ${String(row.artist)}`);
      }

      if (wasPlaying) {
        this.promoteNextTrackIfIdle(nowMs, this.hasConnectedHost());
      }

      return { ok: true, data: undefined };
    });

    const result = tx();
    if (result.ok) {
      this.broadcastToTag('role:host', { type: 'HOST_COMMAND', payload: { action: 'SKIP' } });
      if (refundedSessionId) {
        this.broadcastLedgerUpdated(refundedSessionId);
        this.sendSnapshotToSession(refundedSessionId);
        this.broadcastSnapshotsToAdmins();
      }
      this.broadcastQueueUpdated();
    }
    return result;
  }

  public adminSkipCurrent(refundIfPaid = false, nowMs = Date.now()): RoomActionResult<void> {
    let refundedSessionId: string | null = null;

    const tx = this.db.transaction((): RoomActionResult<void> => {
      const nowPlaying = this.getNowPlaying();
      if (!nowPlaying) {
        return { ok: false, code: ERROR_CODES.NOT_FOUND, message: 'No track is currently playing.' };
      }
      this.db.prepare("UPDATE queue_items SET status = 'SKIPPED' WHERE id = ?").run(nowPlaying.id);
      if (refundIfPaid) {
        refundedSessionId = this.refundPaidItemIfApplicable(nowPlaying.id);
      }
      this.promoteNextTrackIfIdle(nowMs, this.hasConnectedHost());
      return { ok: true, data: undefined };
    });

    const result = tx();
    if (result.ok) {
      this.broadcastToTag('role:host', { type: 'HOST_COMMAND', payload: { action: 'SKIP' } });
      if (refundedSessionId) {
        this.broadcastLedgerUpdated(refundedSessionId);
        this.sendSnapshotToSession(refundedSessionId);
        this.broadcastSnapshotsToAdmins();
      }
      this.broadcastQueueUpdated();
    }
    return result;
  }

  public adminToggleFreeze(frozen: boolean): RoomActionResult<RoomConfig> {
    this.db.prepare('UPDATE room_config SET queue_frozen = ? WHERE id = 1').run(frozen ? 1 : 0);
    const updated = this.getConfig();
    this.broadcastFullSnapshots();
    return { ok: true, data: updated };
  }

  public adminSetPlaylist(playlistId: string): RoomActionResult<RoomConfig> {
    this.db.prepare('UPDATE room_config SET active_playlist_id = ? WHERE id = 1').run(playlistId);
    const updated = this.getConfig();
    this.broadcastFullSnapshots();
    return { ok: true, data: updated };
  }

  // --- Tonight's Vibe Card Snapshot & Rush Hour Demo Bot Engine ---

  public getVibeCardSnapshot(sessionId?: string | null): {
    historyItems: QueueItem[];
    totalSpentPaise: number;
    peakTickerPaise: number;
    tableCode: string | null;
  } {
    let tableCode: string | null = null;
    let totalSpentPaise = 0;

    if (sessionId) {
      const sessionRow = this.db
        .prepare('SELECT * FROM table_sessions WHERE id = ?')
        .get(sessionId) as Record<string, unknown> | undefined;
      if (sessionRow) {
        const s = rowToTableSession(sessionRow);
        tableCode = s.tableCode;
        totalSpentPaise = s.totalSpentPaise;
      }
    }

    const itemRows = this.db
      .prepare(
        `SELECT * FROM queue_items
         WHERE status != 'NUKED'
         ORDER BY created_at DESC
         LIMIT 40`
      )
      .all() as Array<Record<string, unknown>>;

    const peakRow = this.db
      .prepare('SELECT MAX(price_paise) as peak FROM price_ticks')
      .get() as { peak: number | null } | undefined;

    const config = this.getConfig();
    const peakTickerPaise = Math.max(
      config.floorPaise,
      config.currentPricePaise,
      Number(peakRow?.peak ?? config.floorPaise)
    );

    return {
      historyItems: itemRows.map(rowToQueueItem),
      totalSpentPaise,
      peakTickerPaise,
      tableCode,
    };
  }

  private syncDemoBotInterval(enabled: boolean): void {
    if (this.demoBotTimer) {
      clearInterval(this.demoBotTimer);
      this.demoBotTimer = null;
    }
    if (!enabled) {
      return;
    }
    this.demoBotTimer = setInterval(() => {
      if (!this.db.open) {
        this.syncDemoBotInterval(false);
        return;
      }
      // Pause ticks automatically if no browser is watching the sandbox
      if (this.connections.size === 0) {
        return;
      }
      this.runDemoBotTick(Date.now());
    }, 2800);
    if (typeof this.demoBotTimer.unref === 'function') {
      this.demoBotTimer.unref();
    }
  }

  public adminToggleDemoBots(enabled: boolean): RoomActionResult<RoomConfig> {
    this.db.prepare('UPDATE room_config SET demo_bots_enabled = ? WHERE id = 1').run(enabled ? 1 : 0);
    this.syncDemoBotInterval(enabled);
    const updated = this.getConfig();
    this.broadcastFullSnapshots();
    return { ok: true, data: updated };
  }

  public runDemoBotTick(
    nowMs = Date.now(),
    forcedAction?: DemoBotActionKind
  ): { action: DemoBotActionKind; ok: boolean; detail: string } {
    if (!this.db.open) {
      return { action: 'REACTION', ok: false, detail: 'Room closed' };
    }

    const config = this.getConfig();
    const openRows = this.db
      .prepare("SELECT * FROM table_sessions WHERE status = 'OPEN' ORDER BY table_code ASC")
      .all() as Array<Record<string, unknown>>;
    const openSessions = openRows.map(rowToTableSession);

    const queue = this.getSortedQueue();
    const nowPlaying = this.getNowPlaying();
    const standardItems = queue.filter((q) => q.tier === 'STANDARD');
    const priorityLeader = queue.find((q) => q.tier === 'PRIORITY') ?? null;
    const pendingDedications = this.getPendingDedications();

    const tickIndex = this.demoBotTickSeq++;
    const action =
      forcedAction ??
      pickNextBotAction({
        tickIndex,
        queueLength: queue.length,
        standardItemsCount: standardItems.length,
        hasPriorityLeader: Boolean(priorityLeader),
        pendingDedicationsCount: pendingDedications.length,
        openBotTableCount: openSessions.filter((s) => s.tableCode !== 'T1').length,
      });

    const catalog = this.catalogProvider
      ? this.catalogProvider.getActiveTracks(this.venueSlug, config.activePlaylistId)
      : [];

    if (action === 'REACTION' || config.queueFrozen) {
      const bot = pickBotSession(openSessions, tickIndex);
      const emoji = DEMO_BOT_REACTIONS[tickIndex % DEMO_BOT_REACTIONS.length];
      const tableCode = bot?.tableCode ?? 'T4';
      const id = `rx_bot_${crypto.randomBytes(4).toString('hex')}`;
      this.broadcast({
        type: 'REACTION_BURST',
        payload: { id, emoji, tableCode },
      });
      return { action: 'REACTION', ok: true, detail: `${tableCode} sent ${emoji}` };
    }

    if (action === 'UPVOTE' && standardItems.length > 0) {
      const bot = pickBotSession(openSessions, tickIndex);
      const target = standardItems[tickIndex % standardItems.length];
      if (bot && target) {
        const res = this.toggleUpvote(bot.id, target.id, nowMs);
        return {
          action: 'UPVOTE',
          ok: res.ok,
          detail: `${bot.tableCode} upvoted ${target.title}`,
        };
      }
    }

    if (action === 'DEDICATION') {
      const bot = pickBotSession(openSessions, tickIndex);
      if (bot) {
        const quote = this.requestPriceQuote(bot.id, 'DEDICATION', undefined, nowMs);
        if (quote.ok) {
          const msg = DEMO_DEDICATION_TEMPLATES[tickIndex % DEMO_DEDICATION_TEMPLATES.length];
          const res = this.submitDedication(
            bot.id,
            quote.data.quoteId,
            msg,
            nowPlaying?.id,
            true,
            nowMs
          );
          if (res.ok) {
            return { action: 'DEDICATION', ok: true, detail: `${bot.tableCode} submitted dedication` };
          }
        }
      }
    }

    if (action === 'AUX_OUTBID' && queue.length > 0) {
      const targetItem = queue[queue.length > 1 ? 1 : 0];
      const bot = pickBotSession(openSessions, tickIndex, priorityLeader?.addedBySessionId);
      if (bot && targetItem) {
        // Keep demo bot spend cap fluid so continuous showcases never stall
        if (bot.totalSpentPaise + 10000 > config.tableSpendCapPaise) {
          this.db
            .prepare('UPDATE room_config SET table_spend_cap_paise = table_spend_cap_paise + 100000 WHERE id = 1')
            .run();
        }
        const quote = this.requestPriceQuote(bot.id, 'AUX_OUTBID', targetItem.id, nowMs);
        if (quote.ok) {
          const res = this.auxOutbid(bot.id, quote.data.quoteId, targetItem.id, true, nowMs);
          if (res.ok) {
            return {
              action: 'AUX_OUTBID',
              ok: true,
              detail: `${bot.tableCode} outbid #1 with ${targetItem.title}`,
            };
          }
        }
      }
    }

    if (action === 'PRIORITY_BID') {
      const bot = pickBotSession(openSessions, tickIndex);
      const track = pickBotTrack(catalog, nowPlaying, queue, tickIndex);
      if (bot && track) {
        if (bot.totalSpentPaise + 10000 > config.tableSpendCapPaise) {
          this.db
            .prepare('UPDATE room_config SET table_spend_cap_paise = table_spend_cap_paise + 100000 WHERE id = 1')
            .run();
        }
        const quote = this.requestPriceQuote(bot.id, 'PRIORITY_SKIP', undefined, nowMs);
        if (quote.ok) {
          const res = this.queueAddPriority(
            bot.id,
            quote.data.quoteId,
            track.spotifyTrackId,
            true,
            nowMs
          );
          if (res.ok) {
            return {
              action: 'PRIORITY_BID',
              ok: true,
              detail: `${bot.tableCode} dropped Priority on ${track.title}`,
            };
          }
        }
      }
    }

    // Default / QUEUE_STANDARD fallback
    const bot = pickBotSession(openSessions, tickIndex);
    const track = pickBotTrack(catalog, nowPlaying, queue, tickIndex + 3);
    if (bot && track) {
      // Relax cooldown on demo bot sessions only so Rush Hour keeps populating the Standard lane
      this.db
        .prepare('UPDATE table_sessions SET free_adds_used = 0, last_free_add_at = NULL WHERE id = ?')
        .run(bot.id);
      const res = this.queueAddFree(bot.id, track.spotifyTrackId, nowMs);
      if (res.ok) {
        return {
          action: 'QUEUE_STANDARD',
          ok: true,
          detail: `${bot.tableCode} queued ${track.title}`,
        };
      }
    }

    // Final guaranteed reaction fallback
    const emoji = DEMO_BOT_REACTIONS[tickIndex % DEMO_BOT_REACTIONS.length];
    this.broadcast({
      type: 'REACTION_BURST',
      payload: { id: `rx_bot_${crypto.randomBytes(4).toString('hex')}`, emoji, tableCode: 'T4' },
    });
    return { action: 'REACTION', ok: true, detail: `Fallback reaction ${emoji}` };
  }

  public ensureDemoSandboxReady(nowMs = Date.now()): {
    guestSession: TableSession;
    tables: Array<{ session: TableSession; pin: string }>;
  } {
    const existingOpen = this.getOpenTablesWithPins();
    const existingT1 = existingOpen.find((t) => t.tableCode === 'T1');
    const nowPlaying = this.getNowPlaying();

    if (existingOpen.length >= DEMO_SANDBOX_TABLES.length && existingT1 && nowPlaying) {
      return {
        guestSession: existingT1,
        tables: existingOpen.map((t) => ({
          session: t,
          pin: t.pin ?? DEMO_SANDBOX_TABLES.find((d) => d.tableCode === t.tableCode)?.pin ?? '1111',
        })),
      };
    }

    return this.resetDemoSandboxRoom(nowMs);
  }

  public resetDemoSandboxRoom(nowMs = Date.now()): {
    guestSession: TableSession;
    tables: Array<{ session: TableSession; pin: string }>;
  } {
    this.syncDemoBotInterval(false);
    this.demoBotTickSeq = 0;
    this.activeTablePins.clear();

    const resetTx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM queue_votes').run();
      this.db.prepare('DELETE FROM dedications').run();
      this.db.prepare('DELETE FROM ledger_entries').run();
      this.db.prepare('DELETE FROM price_locks').run();
      this.db.prepare('DELETE FROM queue_items').run();
      this.db.prepare('DELETE FROM price_ticks').run();
      this.db.prepare('DELETE FROM table_sessions').run();
      this.db.prepare('DELETE FROM blocklist').run();

      this.db
        .prepare(
          `UPDATE room_config
           SET floor_paise = ?,
               ceiling_paise = ?,
               crash_paise = ?,
               table_spend_cap_paise = 500000,
               free_quota_per_hour = 6,
               free_cooldown_sec = 0,
               queue_frozen = 0,
               active_playlist_id = ?,
               crash_until = NULL,
               current_price_paise = ?,
               last_paid_at = NULL,
               demo_bots_enabled = 0
           WHERE id = 1`
        )
        .run(
          PRICING_DEFAULTS.FLOOR_PAISE,
          PRICING_DEFAULTS.CEILING_PAISE,
          PRICING_DEFAULTS.CRASH_PAISE,
          SANDBOX_PLAYLIST_ID,
          PRICING_DEFAULTS.FLOOR_PAISE
        );

      // Seed initial baseline sparkline ticks so the Music Stock Exchange chart is rich on boot
      const baseTicks = [1900, 2400, 2900, 2700, 3200, 2800, 2400];
      const tickStmt = this.db.prepare(
        'INSERT INTO price_ticks (price_paise, reason, created_at) VALUES (?, ?, ?)'
      );
      baseTicks.forEach((p, idx) => {
        tickStmt.run(p, idx % 3 === 0 ? 'DECAY' : 'PAID_SKIP', nowMs - (baseTicks.length - idx) * 60_000);
      });
    });

    resetTx();

    const opened: Array<{ session: TableSession; pin: string }> = [];
    for (const def of DEMO_SANDBOX_TABLES) {
      const res = this.openTable(def.tableCode, def.pin);
      if (res.ok) {
        opened.push(res.data);
      }
    }

    const t1 = opened.find((t) => t.session.tableCode === 'T1')?.session ?? opened[0].session;
    const t2 = opened.find((t) => t.session.tableCode === 'T2')?.session ?? t1;
    const t4 = opened.find((t) => t.session.tableCode === 'T4')?.session ?? t1;
    const t7 = opened.find((t) => t.session.tableCode === 'T7')?.session ?? t1;

    // Seed lively initial room: 1 Now Playing + 1 Priority #1 + 2 Standard tracks + 1 Pending Dedication
    const catalog = this.catalogProvider
      ? this.catalogProvider.getActiveTracks(this.venueSlug, SANDBOX_PLAYLIST_ID)
      : [];

    if (catalog.length >= 4) {
      this.queueAddFree(t2.id, catalog[0].spotifyTrackId, nowMs - 45_000);
      // Priority #1 from Table 4
      const q1 = this.requestPriceQuote(t4.id, 'PRIORITY_SKIP', undefined, nowMs - 20_000);
      if (q1.ok) {
        this.queueAddPriority(t4.id, q1.data.quoteId, catalog[1].spotifyTrackId, true, nowMs - 18_000);
      }
      // Standard tracks from Table 7 & Table 2
      this.queueAddFree(t7.id, catalog[2].spotifyTrackId, nowMs - 12_000);
      this.queueAddFree(t2.id, catalog[3].spotifyTrackId, nowMs - 8_000);

      // Pending dedication from Table 4 ready for 1-tap Admin Approve -> TV Spotlight
      const qDed = this.requestPriceQuote(t4.id, 'DEDICATION', undefined, nowMs - 5_000);
      if (qDed.ok) {
        this.submitDedication(
          t4.id,
          qDed.data.quoteId,
          DEMO_DEDICATION_TEMPLATES[0],
          this.getNowPlaying()?.id,
          true,
          nowMs - 4_000
        );
      }
    }

    this.broadcastFullSnapshots();
    return { guestSession: t1, tables: opened };
  }

  // --- Snapshot Construction & WebSocket Connection Lifecycle ---

  public buildSnapshotFor(meta: Pick<RoomConnectionMeta, 'role' | 'sessionId'>): RoomSnapshot {
    const config = this.getConfig();
    const nowPlaying = this.getNowPlaying();
    const queue = this.getSortedQueue();
    const skipStatus = this.getSkipVoteStatus(nowPlaying);
    const promos = this.catalogProvider ? this.catalogProvider.getActivePromos(this.venueSlug) : [];

    const snapshot: RoomSnapshot = {
      venueSlug: this.venueSlug,
      nowPlaying,
      queue,
      skipVoteCount: skipStatus.count,
      skipVoteThreshold: skipStatus.threshold,
      ticker: {
        currentPricePaise: config.currentPricePaise,
        floorPaise: config.floorPaise,
        ceilingPaise: config.ceilingPaise,
        crashPaise: config.crashPaise,
        crashUntil: config.crashUntil,
        ticks: this.getRecentPriceTicks(60),
      },
      config,
      promos,
      hostPlayback: this.getHostPlaybackStatus(),
      approvedDedications: this.getRecentApprovedDedications(10),
    };

    if (meta.role === 'guest' && meta.sessionId) {
      const session = this.getOpenTableSessionById(meta.sessionId);
      if (session) {
        snapshot.sessionState = session;
      }
      snapshot.tableLedger = this.getSessionLedger(meta.sessionId);
    }

    if (meta.role === 'admin' || this.venueSlug === SANDBOX_VENUE_SLUG) {
      const openRows = this.db
        .prepare("SELECT * FROM table_sessions WHERE status = 'OPEN' ORDER BY table_code ASC")
        .all() as Array<Record<string, unknown>>;
      snapshot.allOpenTables = openRows.map(rowToTableSession);
      snapshot.pendingDedications = this.getPendingDedications();
    }

    return snapshot;
  }

  public attachConnection(
    socket: WebSocket,
    opts: { role: ConnectionRole; sessionId?: string; tableCode?: string }
  ): RoomConnectionMeta {
    const id = `conn_${crypto.randomBytes(6).toString('hex')}`;
    const tags = new Set<string>([`role:${opts.role}`]);
    if (opts.sessionId) {
      tags.add(`session:${opts.sessionId}`);
    }
    if (opts.tableCode) {
      tags.add(`table:${opts.tableCode}`);
    }

    const meta: RoomConnectionMeta = {
      id,
      socket,
      role: opts.role,
      tags,
      sessionId: opts.sessionId,
      tableCode: opts.tableCode,
      reactionTimestamps: [],
    };

    this.connections.set(id, meta);

    if (opts.role === 'host') {
      this.hostPlaybackState = {
        ...this.hostPlaybackState,
        connected: true,
        updatedAt: Date.now(),
      };
    }

    this.sendToConnection(meta, {
      type: 'ROOM_SNAPSHOT',
      payload: this.buildSnapshotFor(meta),
    });

    if (opts.role === 'host') {
      const current = this.getNowPlaying();
      if (current) {
        const elapsed = current.startedAt ? Math.max(0, Date.now() - current.startedAt) : 0;
        this.sendToConnection(meta, {
          type: 'HOST_COMMAND',
          payload: {
            action: 'PLAY_URI',
            spotifyUri: `spotify:track:${current.spotifyTrackId}`,
            positionMs: Math.min(elapsed, Math.max(0, current.durationMs - 1000)),
          },
        });
      }
      this.broadcastSnapshotsToAdmins();
    }

    socket.on('message', (raw) => {
      this.handleIncomingMessage(meta, raw.toString('utf8'));
    });

    socket.on('close', () => {
      this.connections.delete(id);
      if (opts.role === 'host') {
        this.hostPlaybackState = {
          ...this.hostPlaybackState,
          connected: this.hasConnectedHost(),
          updatedAt: Date.now(),
        };
        this.broadcastSnapshotsToAdmins();
      }
    });

    socket.on('error', () => {
      this.connections.delete(id);
    });

    return meta;
  }

  private sendToConnection(meta: RoomConnectionMeta, event: ServerEvent): void {
    if (meta.socket.readyState === 1) {
      meta.socket.send(JSON.stringify(event));
    }
  }

  public broadcast(event: ServerEvent): void {
    const serialized = JSON.stringify(event);
    for (const conn of this.connections.values()) {
      if (conn.socket.readyState === 1) {
        conn.socket.send(serialized);
      }
    }
  }

  public broadcastToTag(tag: string, event: ServerEvent): void {
    const serialized = JSON.stringify(event);
    for (const conn of this.connections.values()) {
      if (conn.tags.has(tag) && conn.socket.readyState === 1) {
        conn.socket.send(serialized);
      }
    }
  }

  private broadcastLedgerUpdated(sessionId: string): void {
    const row = this.db.prepare('SELECT * FROM table_sessions WHERE id = ?').get(sessionId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return;
    const session = rowToTableSession(row);
    const entries = this.getSessionLedger(sessionId);

    const evt: ServerEvent = {
      type: 'LEDGER_UPDATED',
      payload: {
        sessionId: session.id,
        tableCode: session.tableCode,
        totalSpentPaise: session.totalSpentPaise,
        entries,
      },
    };
    this.broadcastToTag(`session:${sessionId}`, evt);
    this.broadcastToTag('role:admin', evt);
    if (this.venueSlug === SANDBOX_VENUE_SLUG) {
      this.broadcast(evt);
    }
  }

  private sendSnapshotToSession(sessionId: string): void {
    for (const conn of this.connections.values()) {
      if (conn.sessionId === sessionId) {
        this.sendToConnection(conn, {
          type: 'ROOM_SNAPSHOT',
          payload: this.buildSnapshotFor(conn),
        });
      }
    }
  }

  private broadcastSnapshotsToAdmins(): void {
    if (this.venueSlug === SANDBOX_VENUE_SLUG) {
      this.broadcastFullSnapshots();
      return;
    }
    for (const conn of this.connections.values()) {
      if (conn.role === 'admin') {
        this.sendToConnection(conn, {
          type: 'ROOM_SNAPSHOT',
          payload: this.buildSnapshotFor(conn),
        });
      }
    }
  }

  private broadcastFullSnapshots(): void {
    for (const conn of this.connections.values()) {
      this.sendToConnection(conn, {
        type: 'ROOM_SNAPSHOT',
        payload: this.buildSnapshotFor(conn),
      });
    }
  }

  private broadcastQueueUpdated(): void {
    const nowPlaying = this.getNowPlaying();
    const queue = this.getSortedQueue();
    const skip = this.getSkipVoteStatus(nowPlaying);

    this.broadcast({
      type: 'QUEUE_UPDATED',
      payload: {
        nowPlaying,
        queue,
        skipVoteCount: skip.count,
        skipVoteThreshold: skip.threshold,
      },
    });
  }

  private sendError(meta: RoomConnectionMeta, code: ErrorCode, message: string): void {
    this.sendToConnection(meta, {
      type: 'ERROR_TOAST',
      payload: { code, message },
    });
  }

  private handleIncomingMessage(meta: RoomConnectionMeta, rawText: string): void {
    if (!this.db.open) {
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      this.sendError(meta, ERROR_CODES.VALIDATION_ERROR, 'Malformed JSON message.');
      return;
    }

    const parsed = ClientEventSchema.safeParse(json);
    if (!parsed.success) {
      this.sendError(
        meta,
        ERROR_CODES.VALIDATION_ERROR,
        parsed.error.issues[0]?.message ?? 'Invalid WebSocket event payload.'
      );
      return;
    }

    const event: ClientEvent = parsed.data;

    switch (event.type) {
      case 'QUEUE_ADD_FREE': {
        if (meta.role !== 'guest' || !meta.sessionId) {
          this.sendError(meta, ERROR_CODES.UNAUTHORIZED, 'Only seated table guests can queue tracks.');
          return;
        }
        const res = this.queueAddFree(meta.sessionId, event.payload.spotifyTrackId);
        if (!res.ok) this.sendError(meta, res.code, res.message);
        return;
      }

      case 'PRICE_QUOTE_REQUEST': {
        if (meta.role !== 'guest' || !meta.sessionId) {
          this.sendError(meta, ERROR_CODES.UNAUTHORIZED, 'Only seated table guests can request price quotes.');
          return;
        }
        const res = this.requestPriceQuote(
          meta.sessionId,
          event.payload.actionType,
          event.payload.targetQueueItemId
        );
        if (!res.ok) {
          this.sendError(meta, res.code, res.message);
          return;
        }
        this.sendToConnection(meta, {
          type: 'PRICE_QUOTE_ISSUED',
          payload: {
            quoteId: res.data.quoteId,
            pricePaise: res.data.pricePaise,
            actionType: res.data.actionType,
            expiresAt: res.data.expiresAt,
          },
        });
        return;
      }

      case 'QUEUE_ADD_PRIORITY': {
        if (meta.role !== 'guest' || !meta.sessionId) {
          this.sendError(meta, ERROR_CODES.UNAUTHORIZED, 'Only seated table guests can add priority tracks.');
          return;
        }
        const res = this.queueAddPriority(
          meta.sessionId,
          event.payload.quoteId,
          event.payload.spotifyTrackId,
          Boolean(event.payload.acceptTerms)
        );
        if (!res.ok) this.sendError(meta, res.code, res.message);
        return;
      }

      case 'AUX_OUTBID': {
        if (meta.role !== 'guest' || !meta.sessionId) {
          this.sendError(meta, ERROR_CODES.UNAUTHORIZED, 'Only seated table guests can bid in Aux Wars.');
          return;
        }
        const res = this.auxOutbid(
          meta.sessionId,
          event.payload.quoteId,
          event.payload.queueItemId,
          Boolean(event.payload.acceptTerms)
        );
        if (!res.ok) this.sendError(meta, res.code, res.message);
        return;
      }

      case 'QUEUE_UPVOTE': {
        if (meta.role !== 'guest' || !meta.sessionId) {
          this.sendError(meta, ERROR_CODES.UNAUTHORIZED, 'Only seated table guests can upvote tracks.');
          return;
        }
        const res = this.toggleUpvote(meta.sessionId, event.payload.queueItemId);
        if (!res.ok) this.sendError(meta, res.code, res.message);
        return;
      }

      case 'VOTE_SKIP_CURRENT': {
        if (meta.role !== 'guest' || !meta.sessionId) {
          this.sendError(meta, ERROR_CODES.UNAUTHORIZED, 'Only seated table guests can vote to skip.');
          return;
        }
        const res = this.voteSkipCurrent(meta.sessionId, event.payload.queueItemId);
        if (!res.ok) this.sendError(meta, res.code, res.message);
        return;
      }

      case 'REACTION_SEND': {
        if (meta.role !== 'guest' || !meta.tableCode) {
          this.sendError(meta, ERROR_CODES.UNAUTHORIZED, 'Only seated table guests can send reactions.');
          return;
        }
        const now = Date.now();
        meta.reactionTimestamps = meta.reactionTimestamps.filter((ts) => now - ts < 1000);
        if (meta.reactionTimestamps.length >= QUOTA_DEFAULTS.REACTION_MAX_PER_SEC) {
          this.sendError(meta, ERROR_CODES.RATE_LIMITED, 'Easy on the reactions! Try again in a second.');
          return;
        }
        meta.reactionTimestamps.push(now);

        const burst: ServerEvent = {
          type: 'REACTION_BURST',
          payload: {
            id: `rx_${crypto.randomBytes(6).toString('hex')}`,
            emoji: event.payload.emoji,
            tableCode: meta.tableCode,
          },
        };
        this.broadcastToTag('role:screen', burst);
        this.broadcastToTag('role:guest', burst);
        return;
      }

      case 'DEDICATION_SUBMIT': {
        if (meta.role !== 'guest' || !meta.sessionId) {
          this.sendError(meta, ERROR_CODES.UNAUTHORIZED, 'Only seated table guests can send TV shoutouts.');
          return;
        }
        const res = this.submitDedication(
          meta.sessionId,
          event.payload.quoteId,
          event.payload.message,
          event.payload.queueItemId,
          Boolean(event.payload.acceptTerms)
        );
        if (!res.ok) this.sendError(meta, res.code, res.message);
        return;
      }

      case 'ADMIN_COMMAND': {
        if (meta.role !== 'admin') {
          this.sendError(meta, ERROR_CODES.UNAUTHORIZED, 'Admin privileges required.');
          return;
        }
        const cmd = event.payload;
        if (cmd.command === 'NUKE_TRACK') {
          const res = this.adminNukeTrack(cmd.payload.queueItemId, Boolean(cmd.payload.banTrack));
          if (!res.ok) this.sendError(meta, res.code, res.message);
          return;
        }
        if (cmd.command === 'SKIP_TRACK') {
          const res = this.adminSkipCurrent(Boolean(cmd.payload?.refundIfPaid));
          if (!res.ok) this.sendError(meta, res.code, res.message);
          return;
        }
        if (cmd.command === 'TOGGLE_FREEZE') {
          this.adminToggleFreeze(cmd.payload.frozen);
          return;
        }
        if (cmd.command === 'TRIGGER_CRASH') {
          this.adminTriggerCrash(cmd.payload?.durationMs);
          return;
        }
        if (cmd.command === 'UPDATE_CONFIG') {
          this.adminUpdateConfig(cmd.payload);
          return;
        }
        if (cmd.command === 'OPEN_TABLE') {
          const res = this.openTable(cmd.payload.tableCode);
          if (!res.ok) this.sendError(meta, res.code, res.message);
          return;
        }
        if (cmd.command === 'SETTLE_TABLE') {
          const res = this.settleTable(cmd.payload.tableCode);
          if (!res.ok) this.sendError(meta, res.code, res.message);
          return;
        }
        if (cmd.command === 'SET_PLAYLIST') {
          this.adminSetPlaylist(cmd.payload.playlistId);
          return;
        }
        if (cmd.command === 'MODERATE_DEDICATION') {
          const res = this.adminModerateDedication(cmd.payload.dedicationId, cmd.payload.decision);
          if (!res.ok) this.sendError(meta, res.code, res.message);
          return;
        }
        if (cmd.command === 'HOST_PAUSE') {
          this.adminHostPause();
          return;
        }
        if (cmd.command === 'HOST_RESUME') {
          this.adminHostResume();
          return;
        }
        if (cmd.command === 'START_FALLBACK') {
          const res = this.startFallbackIfIdle();
          if (!res.ok) this.sendError(meta, res.code, res.message);
          return;
        }
        if (cmd.command === 'TOGGLE_DEMO_BOTS') {
          this.adminToggleDemoBots(Boolean(cmd.payload.enabled));
          return;
        }
        const _exhaustiveCmd: never = cmd;
        void _exhaustiveCmd;
        this.sendError(meta, ERROR_CODES.VALIDATION_ERROR, 'Unsupported admin command.');
        return;
      }

      case 'HOST_PLAYER_STATE': {
        if (meta.role !== 'host') {
          this.sendError(meta, ERROR_CODES.UNAUTHORIZED, 'Only the authenticated venue Host Player can report playback state.');
          return;
        }
        this.handleHostPlayerState(event.payload);
        return;
      }

      default: {
        const _exhaustive: never = event;
        void _exhaustive;
        this.sendError(meta, ERROR_CODES.VALIDATION_ERROR, 'Unsupported client event.');
      }
    }
  }

  public close(): void {
    if (this.alarmTimer) {
      clearTimeout(this.alarmTimer);
      this.alarmTimer = null;
    }
    if (this.demoBotTimer) {
      clearInterval(this.demoBotTimer);
      this.demoBotTimer = null;
    }
    for (const conn of this.connections.values()) {
      try {
        conn.socket.close();
      } catch {
        // ignore close errors during teardown
      }
    }
    this.connections.clear();
    this.db.close();
  }
}

export class VenueRoomManager {
  private readonly rooms = new Map<string, VenueRoom>();
  private readonly baseDir: string | ':memory:';
  private catalogProvider: VenueCatalogProvider | null = null;

  constructor(baseDir?: string | ':memory:', catalogProvider: VenueCatalogProvider | null = null) {
    this.baseDir = baseDir ?? path.resolve(process.cwd(), 'data', 'rooms');
    this.catalogProvider = catalogProvider;
  }

  public setCatalogProvider(provider: VenueCatalogProvider): void {
    this.catalogProvider = provider;
    for (const room of this.rooms.values()) {
      room.setCatalogProvider(provider);
    }
  }

  public getOrCreate(venueSlug: string, defaultPlaylistId: string | null = DEMO_PLAYLIST_CHILL_ID): VenueRoom {
    if (!SAFE_SLUG_PATTERN.test(venueSlug)) {
      throw new Error(`Invalid venue slug: ${venueSlug}`);
    }
    const existing = this.rooms.get(venueSlug);
    if (existing) {
      return existing;
    }

    let dbPath = ':memory:';
    if (this.baseDir !== ':memory:') {
      const normalizedBase = path.resolve(this.baseDir);
      const candidate = path.resolve(normalizedBase, `${venueSlug}.sqlite`);
      if (!candidate.startsWith(normalizedBase + path.sep)) {
        throw new Error('Resolved room database path escapes base directory.');
      }
      dbPath = candidate;
    }

    const room = new VenueRoom(venueSlug, dbPath, defaultPlaylistId, this.catalogProvider);
    this.rooms.set(venueSlug, room);
    return room;
  }

  public closeAll(): void {
    for (const room of this.rooms.values()) {
      room.close();
    }
    this.rooms.clear();
  }
}
