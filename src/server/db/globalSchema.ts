import type Database from 'better-sqlite3';

export interface SqlMigration {
  version: number;
  name: string;
  sql: string;
}

export const GLOBAL_MIGRATIONS: readonly SqlMigration[] = [
  {
    version: 1,
    name: '0001_initial_global_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS venues (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        city TEXT NOT NULL,
        timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admins (
        id TEXT PRIMARY KEY,
        venue_id TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT,
        role TEXT NOT NULL CHECK (role IN ('OWNER', 'STAFF')),
        created_at INTEGER NOT NULL,
        FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS spotify_credentials (
        venue_id TEXT PRIMARY KEY,
        access_token_enc TEXT NOT NULL,
        refresh_token_enc TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        spotify_user_id TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS curated_playlists (
        id TEXT PRIMARY KEY,
        venue_id TEXT NOT NULL,
        spotify_playlist_id TEXT NOT NULL,
        name TEXT NOT NULL,
        track_count INTEGER NOT NULL DEFAULT 0,
        tracks_json TEXT NOT NULL,
        synced_at INTEGER NOT NULL,
        FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS playlist_schedules (
        id TEXT PRIMARY KEY,
        venue_id TEXT NOT NULL,
        playlist_id TEXT NOT NULL,
        day_mask INTEGER NOT NULL DEFAULT 127,
        start_minute INTEGER NOT NULL,
        end_minute INTEGER NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE CASCADE,
        FOREIGN KEY (playlist_id) REFERENCES curated_playlists(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS promo_banners (
        id TEXT PRIMARY KEY,
        venue_id TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT NOT NULL DEFAULT '',
        badge_text TEXT NOT NULL DEFAULT '',
        expires_at INTEGER,
        is_active INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS archived_sessions (
        id TEXT PRIMARY KEY,
        venue_id TEXT NOT NULL,
        table_code TEXT NOT NULL,
        total_paise INTEGER NOT NULL DEFAULT 0,
        item_count INTEGER NOT NULL DEFAULT 0,
        opened_at INTEGER NOT NULL,
        settled_at INTEGER NOT NULL,
        payment_mode TEXT NOT NULL DEFAULT 'TABLE_BILL' CHECK (payment_mode IN ('TABLE_BILL', 'UPI_WALLET')),
        FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS archived_ledger_entries (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        venue_id TEXT NOT NULL,
        action_type TEXT NOT NULL CHECK (action_type IN ('PRIORITY_SKIP', 'AUX_OUTBID', 'DEDICATION')),
        track_title TEXT NOT NULL,
        amount_paise INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('CHARGED', 'REFUNDED')),
        created_at INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES archived_sessions(id) ON DELETE CASCADE,
        FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_admins_venue_id ON admins(venue_id);
      CREATE INDEX IF NOT EXISTS idx_curated_playlists_venue_id ON curated_playlists(venue_id);
      CREATE INDEX IF NOT EXISTS idx_playlist_schedules_venue_id ON playlist_schedules(venue_id);
      CREATE INDEX IF NOT EXISTS idx_promo_banners_venue_id ON promo_banners(venue_id);
      CREATE INDEX IF NOT EXISTS idx_archived_sessions_venue_settled ON archived_sessions(venue_id, settled_at);
      CREATE INDEX IF NOT EXISTS idx_archived_ledger_session ON archived_ledger_entries(session_id);
    `,
  },
  {
    version: 2,
    name: '0002_curated_playlist_tracks',
    sql: `
      CREATE TABLE IF NOT EXISTS curated_playlist_tracks (
        playlist_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        spotify_track_id TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        artist_id TEXT NOT NULL,
        album TEXT NOT NULL DEFAULT '',
        album_art_url TEXT NOT NULL DEFAULT '',
        accent_hue TEXT NOT NULL DEFAULT '#E94F37',
        duration_ms INTEGER NOT NULL,
        explicit INTEGER NOT NULL DEFAULT 0,
        vibe_tag TEXT NOT NULL DEFAULT 'Curated',
        PRIMARY KEY (playlist_id, spotify_track_id),
        FOREIGN KEY (playlist_id) REFERENCES curated_playlists(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_curated_playlist_tracks_order
        ON curated_playlist_tracks(playlist_id, position);
    `,
  },
];

export function runGlobalMigrations(db: Database.Database): number[] {
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM _migrations').all() as Array<{ version: number }>;
  const appliedSet = new Set(appliedRows.map((row) => row.version));
  const newlyApplied: number[] = [];

  const applyOne = db.transaction((migration: SqlMigration) => {
    db.exec(migration.sql);
    db.prepare('INSERT INTO _migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      migration.version,
      migration.name,
      Date.now()
    );
  });

  for (const migration of GLOBAL_MIGRATIONS) {
    if (!appliedSet.has(migration.version)) {
      applyOne(migration);
      newlyApplied.push(migration.version);
    }
  }

  return newlyApplied;
}
