import type Database from 'better-sqlite3';
import { PRICING_DEFAULTS, QUOTA_DEFAULTS } from '../../shared/constants';
import type { SqlMigration } from './globalSchema';

export const ROOM_MIGRATIONS: readonly SqlMigration[] = [
  {
    version: 1,
    name: '0001_initial_venue_room_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS room_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        floor_paise INTEGER NOT NULL,
        ceiling_paise INTEGER NOT NULL,
        crash_paise INTEGER NOT NULL,
        base_spike_paise INTEGER NOT NULL,
        surge_spike_paise INTEGER NOT NULL,
        surge_queue_threshold INTEGER NOT NULL,
        decay_paise_per_min INTEGER NOT NULL,
        free_quota_per_hour INTEGER NOT NULL,
        free_cooldown_sec INTEGER NOT NULL,
        table_spend_cap_paise INTEGER NOT NULL,
        allow_explicit INTEGER NOT NULL DEFAULT 0,
        queue_frozen INTEGER NOT NULL DEFAULT 0,
        active_playlist_id TEXT,
        crash_until INTEGER,
        current_price_paise INTEGER NOT NULL,
        last_paid_at INTEGER,
        demo_bots_enabled INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS table_sessions (
        id TEXT PRIMARY KEY,
        table_code TEXT NOT NULL,
        pin_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('OPEN', 'SETTLED')),
        terms_accepted_at INTEGER,
        free_adds_used INTEGER NOT NULL DEFAULT 0,
        last_free_add_at INTEGER,
        window_reset_at INTEGER NOT NULL,
        total_spent_paise INTEGER NOT NULL DEFAULT 0,
        opened_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS queue_items (
        id TEXT PRIMARY KEY,
        spotify_track_id TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album_art_url TEXT NOT NULL DEFAULT '',
        duration_ms INTEGER NOT NULL,
        added_by_session_id TEXT,
        table_code TEXT NOT NULL,
        tier TEXT NOT NULL CHECK (tier IN ('PRIORITY', 'STANDARD', 'FALLBACK')),
        bid_paise INTEGER NOT NULL DEFAULT 0,
        upvotes INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK (status IN ('QUEUED', 'PLAYING', 'PLAYED', 'SKIPPED', 'NUKED')),
        started_at INTEGER,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS queue_votes (
        queue_item_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        vote_type TEXT NOT NULL CHECK (vote_type IN ('UPVOTE', 'SKIP')),
        created_at INTEGER NOT NULL,
        PRIMARY KEY (queue_item_id, session_id, vote_type)
      );

      CREATE TABLE IF NOT EXISTS price_ticks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        price_paise INTEGER NOT NULL,
        reason TEXT NOT NULL CHECK (reason IN ('INITIAL', 'PAID_SKIP', 'OUTBID', 'DECAY', 'CRASH', 'RECOVERY')),
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS price_locks (
        quote_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        price_paise INTEGER NOT NULL,
        action_type TEXT NOT NULL CHECK (action_type IN ('PRIORITY_SKIP', 'AUX_OUTBID', 'DEDICATION')),
        expires_at INTEGER NOT NULL,
        consumed INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS ledger_entries (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        table_code TEXT NOT NULL,
        action_type TEXT NOT NULL CHECK (action_type IN ('PRIORITY_SKIP', 'AUX_OUTBID', 'DEDICATION')),
        ref_item_id TEXT,
        description TEXT NOT NULL,
        amount_paise INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('CHARGED', 'REFUNDED')),
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dedications (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        table_code TEXT NOT NULL,
        queue_item_id TEXT,
        message TEXT NOT NULL,
        amount_paise INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SHOWN')),
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS blocklist (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL CHECK (entity_type IN ('TRACK', 'ARTIST')),
        spotify_id TEXT NOT NULL,
        label TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_table_sessions_code_status ON table_sessions(table_code, status);
      CREATE INDEX IF NOT EXISTS idx_queue_items_status_tier ON queue_items(status, tier, bid_paise DESC, upvotes DESC, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_price_ticks_created ON price_ticks(created_at);
      CREATE INDEX IF NOT EXISTS idx_ledger_entries_session ON ledger_entries(session_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_dedications_status ON dedications(status, created_at);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_blocklist_entity ON blocklist(entity_type, spotify_id);
    `,
  },
];

export function runRoomMigrations(db: Database.Database, defaultActivePlaylistId: string | null = null): number[] {
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS _room_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM _room_migrations').all() as Array<{ version: number }>;
  const appliedSet = new Set(appliedRows.map((row) => row.version));
  const newlyApplied: number[] = [];

  const applyOne = db.transaction((migration: SqlMigration) => {
    db.exec(migration.sql);
    db.prepare('INSERT INTO _room_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      migration.version,
      migration.name,
      Date.now()
    );
  });

  for (const migration of ROOM_MIGRATIONS) {
    if (!appliedSet.has(migration.version)) {
      applyOne(migration);
      newlyApplied.push(migration.version);
    }
  }

  // Ensure singleton room_config row (id = 1) and baseline price_tick exist
  const existingConfig = db.prepare('SELECT id FROM room_config WHERE id = 1').get();
  if (!existingConfig) {
    const now = Date.now();
    db.prepare(
      `INSERT INTO room_config (
        id, floor_paise, ceiling_paise, crash_paise, base_spike_paise,
        surge_spike_paise, surge_queue_threshold, decay_paise_per_min,
        free_quota_per_hour, free_cooldown_sec, table_spend_cap_paise,
        allow_explicit, queue_frozen, active_playlist_id, crash_until,
        current_price_paise, last_paid_at, demo_bots_enabled
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, NULL, ?, NULL, 0)`
    ).run(
      PRICING_DEFAULTS.FLOOR_PAISE,
      PRICING_DEFAULTS.CEILING_PAISE,
      PRICING_DEFAULTS.CRASH_PAISE,
      PRICING_DEFAULTS.BASE_SPIKE_PAISE,
      PRICING_DEFAULTS.SURGE_SPIKE_PAISE,
      PRICING_DEFAULTS.SURGE_QUEUE_THRESHOLD,
      PRICING_DEFAULTS.DECAY_PAISE_PER_MIN,
      QUOTA_DEFAULTS.FREE_QUOTA_PER_HOUR,
      QUOTA_DEFAULTS.FREE_COOLDOWN_SEC,
      QUOTA_DEFAULTS.TABLE_SPEND_CAP_PAISE,
      defaultActivePlaylistId,
      PRICING_DEFAULTS.FLOOR_PAISE
    );

    db.prepare('INSERT INTO price_ticks (price_paise, reason, created_at) VALUES (?, ?, ?)').run(
      PRICING_DEFAULTS.FLOOR_PAISE,
      'INITIAL',
      now
    );
  }

  return newlyApplied;
}
