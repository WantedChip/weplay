import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import { z } from 'zod';
import { ERROR_CODES } from '../shared/constants';
import { AdminCommandSchema } from '../shared/events';
import { resolveTrackLyrics } from '../shared/lyrics';
import { buildVibeCardSummary } from '../shared/vibeCard';
import type { AdminUser, PlaylistSchedule, PromoBanner, Track, VenueSummary } from '../shared/types';
import type { GlobalDbHandle } from './db/globalDb';
import { chunkedBatchInsert } from './db/batch';
import { DEMO_ADMIN_EMAIL, DEMO_VENUE_SLUG, SANDBOX_PLAYLIST_ID, SANDBOX_VENUE_SLUG } from './db/seed';
import type { SettledSessionArchivePayload, VenueRoomManager } from './durable/VenueRoom';
import { formatArchivedLedgerCsv, type ArchivedLedgerCsvRow } from './reports/csv';
import {
  SPOTIFY_CALLBACK_PATH,
  SPOTIFY_STATE_COOKIE,
  buildSpotifyAuthorizeUrl,
  consumeSpotifyOAuthState,
  createSpotifyOAuthState,
  deleteSpotifyCredentials,
  exchangeSpotifyCode,
  fetchSpotifyPlaylistTracks,
  fetchSpotifyUserPlaylists,
  getFreshSpotifyAccessToken,
  getSpotifyCredentials,
  getSpotifyRedirectUri,
  isSpotifyConfigured,
  renderSpotifyCallbackHtml,
  saveSpotifyCredentials,
  type FetchLike,
} from './services/spotifyService';
import {
  ADMIN_COOKIE_NAME,
  clearAdminSessionCookie,
  hashPassword,
  setAdminSessionCookie,
  signAdminJwt,
  signGuestJwt,
  verifyAdminJwt,
  verifyPassword,
} from './auth/crypto';
import { createRequireAdminAuth, type AuthenticatedRequest } from './auth/middleware';

const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
});

const SetupAdminSchema = z.object({
  email: z.string().trim().email().optional(),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
});

const JoinTableSchema = z.object({
  pin: z.string().trim().regex(/^\d{4}$/, 'Enter a 4-digit Table PIN.'),
});

const OpenTableSchema = z.object({
  tableCode: z.string().trim().min(1).max(24),
});

const BlocklistCreateSchema = z.object({
  entityType: z.enum(['TRACK', 'ARTIST']),
  spotifyId: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(160),
});

const SyncTrackSchema = z.object({
  spotifyTrackId: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().min(1).max(200),
  artistId: z.string().trim().min(1).max(120),
  album: z.string().trim().max(200).optional().default(''),
  albumArtUrl: z.string().max(500).optional().default(''),
  accentHue: z.string().max(32).optional().default('#E94F37'),
  durationMs: z.number().int().positive().max(3_600_000),
  explicit: z.boolean().optional().default(false),
  bpm: z.number().int().positive().max(300).optional(),
  vibeTag: z.string().trim().min(1).max(60).optional().default('Curated'),
});

const PlaylistSyncSchema = z.object({
  playlistId: z.string().trim().min(1).max(80).optional(),
  spotifyPlaylistId: z.string().trim().min(1).max(160),
  name: z.string().trim().min(1).max(140).optional(),
  vibeTag: z.string().trim().min(1).max(60).optional(),
  setActive: z.boolean().optional().default(false),
  tracks: z.array(SyncTrackSchema).max(250).optional(),
});

const ScheduleCreateSchema = z.object({
  playlistId: z.string().trim().min(1).max(80),
  dayMask: z.number().int().min(1).max(127).default(127),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(0).max(1439),
  isActive: z.boolean().optional().default(true),
});

const SchedulePatchSchema = z.object({
  playlistId: z.string().trim().min(1).max(80).optional(),
  dayMask: z.number().int().min(1).max(127).optional(),
  startMinute: z.number().int().min(0).max(1439).optional(),
  endMinute: z.number().int().min(0).max(1439).optional(),
  isActive: z.boolean().optional(),
});

const PromoCreateSchema = z.object({
  title: z.string().trim().min(2, 'Enter a short promo headline.').max(90),
  subtitle: z.string().trim().max(160).optional().default(''),
  badgeText: z.string().trim().max(32).optional().default('Venue Special'),
  expiresAt: z.number().int().positive().nullable().optional().default(null),
  isActive: z.boolean().optional().default(true),
});

const PromoPatchSchema = z.object({
  title: z.string().trim().min(2).max(90).optional(),
  subtitle: z.string().trim().max(160).optional(),
  badgeText: z.string().trim().max(32).optional(),
  expiresAt: z.number().int().positive().nullable().optional(),
  isActive: z.boolean().optional(),
});

const SAFE_SLUG_PARAM = /^[a-z0-9][a-z0-9-]{0,62}$/;

export interface ApiAppDependencies {
  globalDb: GlobalDbHandle;
  roomManager: VenueRoomManager;
  fetchImpl?: FetchLike;
}

export function createApiApp({ globalDb, roomManager, fetchImpl = fetch }: ApiAppDependencies): express.Express {
  const app = express();
  const { db } = globalDb;
  const requireAdminAuth = createRequireAdminAuth(db);

  const getCatalogTracksForVenue = (venueSlug: string, activePlaylistId: string | null): Track[] => {
    const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(venueSlug) as
      | { id: string }
      | undefined;
    if (!venueRow) return [];
    const playlistRow = db
      .prepare(
        `SELECT tracks_json FROM curated_playlists
         WHERE venue_id = ? AND (? IS NULL OR id = ?)
         ORDER BY synced_at DESC LIMIT 1`
      )
      .get(venueRow.id, activePlaylistId, activePlaylistId) as { tracks_json: string } | undefined;
    if (!playlistRow) return [];
    return JSON.parse(playlistRow.tracks_json) as Track[];
  };

  // Connect Global DB playlists & promos to every VenueRoom instance
  roomManager.setCatalogProvider({
    getActiveTracks: getCatalogTracksForVenue,
    getActivePromos: (venueSlug) => {
      const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(venueSlug) as
        | { id: string }
        | undefined;
      if (!venueRow) return [];
      const rows = db
        .prepare(
          `SELECT id, venue_id, title, subtitle, badge_text, expires_at, is_active
           FROM promo_banners WHERE venue_id = ? AND is_active = 1`
        )
        .all(venueRow.id) as Array<{
        id: string;
        venue_id: string;
        title: string;
        subtitle: string;
        badge_text: string;
        expires_at: number | null;
        is_active: number;
      }>;
      return rows.map((p) => ({
        id: p.id,
        venueId: p.venue_id,
        title: p.title,
        subtitle: p.subtitle,
        badgeText: p.badge_text,
        expiresAt: p.expires_at,
        isActive: Boolean(p.is_active),
      }));
    },
    getPlaylistSchedules: (venueSlug) => {
      const venueRow = db.prepare('SELECT id, timezone FROM venues WHERE slug = ?').get(venueSlug) as
        | { id: string; timezone: string }
        | undefined;
      if (!venueRow) return { timezone: 'Asia/Kolkata', schedules: [] };
      const rows = db
        .prepare(
          `SELECT id, venue_id, playlist_id, day_mask, start_minute, end_minute, is_active
           FROM playlist_schedules WHERE venue_id = ? ORDER BY start_minute ASC`
        )
        .all(venueRow.id) as Array<{
        id: string;
        venue_id: string;
        playlist_id: string;
        day_mask: number;
        start_minute: number;
        end_minute: number;
        is_active: number;
      }>;
      const schedules: PlaylistSchedule[] = rows.map((r) => ({
        id: r.id,
        venueId: r.venue_id,
        playlistId: r.playlist_id,
        dayMask: r.day_mask,
        startMinute: r.start_minute,
        endMinute: r.end_minute,
        isActive: Boolean(r.is_active),
      }));
      return { timezone: venueRow.timezone, schedules };
    },
    archiveSettledSession: (payload: SettledSessionArchivePayload) => {
      const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(payload.venueSlug) as
        | { id: string }
        | undefined;
      if (!venueRow) return;

      const chargedCount = payload.entries.filter((e) => e.status === 'CHARGED').length;

      const archiveTx = db.transaction(() => {
        db.prepare(
          `INSERT OR REPLACE INTO archived_sessions (
            id, venue_id, table_code, total_paise, item_count, opened_at, settled_at, payment_mode
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'TABLE_BILL')`
        ).run(
          payload.session.id,
          venueRow.id,
          payload.session.tableCode,
          payload.session.totalSpentPaise,
          chargedCount,
          payload.session.openedAt,
          payload.settledAt
        );

        if (payload.entries.length > 0) {
          chunkedBatchInsert(db, {
            table: 'archived_ledger_entries',
            columns: [
              'id',
              'session_id',
              'venue_id',
              'action_type',
              'track_title',
              'amount_paise',
              'status',
              'created_at',
            ],
            rows: payload.entries.map((entry) => [
              entry.id,
              entry.sessionId,
              venueRow.id,
              entry.actionType,
              entry.description,
              entry.amountPaise,
              entry.status,
              entry.createdAt,
            ]),
            conflictAction: 'REPLACE',
          });
        }
      });

      archiveTx();
    },
  });

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  // Health Check
  app.get('/api/health', (_req, res) => {
    const venueCount = (db.prepare('SELECT COUNT(*) as cnt FROM venues').get() as { cnt: number }).cnt;
    const playlistCount = (db.prepare('SELECT COUNT(*) as cnt FROM curated_playlists').get() as { cnt: number }).cnt;
    const demoRoom = roomManager.getOrCreate(DEMO_VENUE_SLUG);

    res.json({
      ok: true,
      service: 'weplay',
      timestamp: Date.now(),
      globalDb: {
        ok: true,
        venueCount,
        playlistCount,
      },
      demoRoom: demoRoom.getHealth(),
    });
  });

  // Check whether first-run admin setup/claim is needed (never exposes secrets)
  app.get('/api/auth/status', (req, res) => {
    const envManaged = Boolean(process.env.WEPLAY_ADMIN_PASSWORD?.trim());
    const adminRow = db
      .prepare('SELECT email, password_hash FROM admins WHERE email = ?')
      .get(DEMO_ADMIN_EMAIL) as { email: string; password_hash: string | null } | undefined;

    const cookieToken =
      req.cookies && typeof req.cookies[ADMIN_COOKIE_NAME] === 'string'
        ? req.cookies[ADMIN_COOKIE_NAME]
        : null;
    const authenticated = Boolean(cookieToken && verifyAdminJwt(cookieToken));

    res.json({
      venueSlug: DEMO_VENUE_SLUG,
      adminEmail: adminRow?.email ?? DEMO_ADMIN_EMAIL,
      needsSetup: !envManaged && !adminRow?.password_hash,
      envManaged,
      authenticated,
    });
  });

  // One-time admin password claim route when WEPLAY_ADMIN_PASSWORD is unset and no hash exists yet
  app.post('/api/auth/setup', (req, res) => {
    if (process.env.WEPLAY_ADMIN_PASSWORD?.trim()) {
      res.status(409).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'Admin credentials are managed via environment configuration.',
        },
      });
      return;
    }

    const parsed = SetupAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Invalid setup payload.',
        },
      });
      return;
    }

    const targetEmail = (parsed.data.email ?? DEMO_ADMIN_EMAIL).toLowerCase();
    const row = db
      .prepare(
        `SELECT a.id, a.venue_id, v.slug as venue_slug, a.email, a.password_hash, a.role, a.created_at
         FROM admins a
         JOIN venues v ON v.id = a.venue_id
         WHERE LOWER(a.email) = ?`
      )
      .get(targetEmail) as
      | {
          id: string;
          venue_id: string;
          venue_slug: string;
          email: string;
          password_hash: string | null;
          role: AdminUser['role'];
          created_at: number;
        }
      | undefined;

    if (!row) {
      res.status(404).json({
        error: {
          code: ERROR_CODES.NOT_FOUND,
          message: 'Admin account not found for setup.',
        },
      });
      return;
    }

    const passwordHash = hashPassword(parsed.data.password);
    // Atomic claim: only succeeds if password_hash is still NULL
    const updateResult = db
      .prepare('UPDATE admins SET password_hash = ? WHERE id = ? AND password_hash IS NULL')
      .run(passwordHash, row.id);

    if (updateResult.changes === 0) {
      res.status(409).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'Admin password has already been claimed. Please sign in.',
        },
      });
      return;
    }

    const token = signAdminJwt({
      sub: row.id,
      email: row.email,
      venueId: row.venue_id,
      venueSlug: row.venue_slug,
      role: row.role,
    });
    setAdminSessionCookie(res, token);

    res.status(201).json({
      admin: {
        id: row.id,
        venueId: row.venue_id,
        venueSlug: row.venue_slug,
        email: row.email,
        role: row.role,
        createdAt: row.created_at,
      } satisfies AdminUser,
      token,
    });
  });

  // Admin Login
  app.post('/api/auth/login', (req, res) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'Please provide a valid email and password.',
        },
      });
      return;
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const row = db
      .prepare(
        `SELECT a.id, a.venue_id, v.slug as venue_slug, a.email, a.password_hash, a.role, a.created_at
         FROM admins a
         JOIN venues v ON v.id = a.venue_id
         WHERE LOWER(a.email) = ?`
      )
      .get(normalizedEmail) as
      | {
          id: string;
          venue_id: string;
          venue_slug: string;
          email: string;
          password_hash: string | null;
          role: AdminUser['role'];
          created_at: number;
        }
      | undefined;

    if (!row) {
      res.status(401).json({
        error: {
          code: ERROR_CODES.UNAUTHORIZED,
          message: 'Invalid email or password.',
        },
      });
      return;
    }

    const envPassword = process.env.WEPLAY_ADMIN_PASSWORD?.trim();
    let passwordMatches = false;
    if (envPassword) {
      const a = Buffer.from(parsed.data.password, 'utf8');
      const b = Buffer.from(envPassword, 'utf8');
      passwordMatches = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else {
      passwordMatches = verifyPassword(parsed.data.password, row.password_hash);
    }

    if (!passwordMatches) {
      res.status(401).json({
        error: {
          code: ERROR_CODES.UNAUTHORIZED,
          message: 'Invalid email or password.',
        },
      });
      return;
    }

    const token = signAdminJwt({
      sub: row.id,
      email: row.email,
      venueId: row.venue_id,
      venueSlug: row.venue_slug,
      role: row.role,
    });
    setAdminSessionCookie(res, token);

    res.json({
      admin: {
        id: row.id,
        venueId: row.venue_id,
        venueSlug: row.venue_slug,
        email: row.email,
        role: row.role,
        createdAt: row.created_at,
      } satisfies AdminUser,
      token,
    });
  });

  app.post('/api/auth/logout', (_req, res) => {
    clearAdminSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    res.json({ admin: req.admin });
  });

  // Public Venue Bootstrap
  app.get('/api/venues/:slug/bootstrap', (req, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug)) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid venue slug.' } });
      return;
    }

    const venueRow = db
      .prepare('SELECT id, slug, name, city, timezone, is_demo, created_at FROM venues WHERE slug = ?')
      .get(slug) as
      | { id: string; slug: string; name: string; city: string; timezone: string; is_demo: number; created_at: number }
      | undefined;

    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    const room = roomManager.getOrCreate(venueRow.slug);
    const roomConfig = room.getConfig();

    const playlistRow = db
      .prepare(
        `SELECT id, name, track_count, synced_at
         FROM curated_playlists
         WHERE venue_id = ? AND (? IS NULL OR id = ?)
         ORDER BY synced_at DESC LIMIT 1`
      )
      .get(venueRow.id, roomConfig.activePlaylistId, roomConfig.activePlaylistId) as
      | { id: string; name: string; track_count: number; synced_at: number }
      | undefined;

    const promoRows = db
      .prepare(
        `SELECT id, venue_id, title, subtitle, badge_text, expires_at, is_active
         FROM promo_banners
         WHERE venue_id = ? AND is_active = 1`
      )
      .all(venueRow.id) as Array<{
      id: string;
      venue_id: string;
      title: string;
      subtitle: string;
      badge_text: string;
      expires_at: number | null;
      is_active: number;
    }>;

    const venue: VenueSummary = {
      id: venueRow.id,
      slug: venueRow.slug,
      name: venueRow.name,
      city: venueRow.city,
      timezone: venueRow.timezone,
      isDemo: Boolean(venueRow.is_demo),
      createdAt: venueRow.created_at,
    };

    const promos: PromoBanner[] = promoRows.map((p) => ({
      id: p.id,
      venueId: p.venue_id,
      title: p.title,
      subtitle: p.subtitle,
      badgeText: p.badge_text,
      expiresAt: p.expires_at,
      isActive: Boolean(p.is_active),
    }));

    const playlistVersion = playlistRow
      ? `${playlistRow.id}:${playlistRow.synced_at}:${playlistRow.track_count}`
      : 'empty';

    res.json({
      venue,
      activePlaylist: playlistRow
        ? {
            id: playlistRow.id,
            name: playlistRow.name,
            trackCount: playlistRow.track_count,
            syncedAt: playlistRow.synced_at,
            version: playlistVersion,
          }
        : null,
      promos,
      ticker: {
        currentPricePaise: roomConfig.currentPricePaise,
        floorPaise: roomConfig.floorPaise,
        ceilingPaise: roomConfig.ceilingPaise,
        crashUntil: roomConfig.crashUntil,
      },
    });
  });

  // Public Curated Catalog
  app.get('/api/venues/:slug/catalog', (req, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug)) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid venue slug.' } });
      return;
    }

    const venueRow = db.prepare('SELECT id, slug FROM venues WHERE slug = ?').get(slug) as
      | { id: string; slug: string }
      | undefined;

    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    const room = roomManager.getOrCreate(venueRow.slug);
    const activeId = typeof req.query.playlistId === 'string' ? req.query.playlistId : room.getConfig().activePlaylistId;

    const playlistRow = db
      .prepare(
        `SELECT id, name, track_count, tracks_json, synced_at
         FROM curated_playlists
         WHERE venue_id = ? AND (? IS NULL OR id = ?)
         ORDER BY synced_at DESC LIMIT 1`
      )
      .get(venueRow.id, activeId, activeId) as
      | { id: string; name: string; track_count: number; tracks_json: string; synced_at: number }
      | undefined;

    if (!playlistRow) {
      res.json({ playlistId: null, name: null, version: 'empty', tracks: [] });
      return;
    }

    const version = `${playlistRow.id}:${playlistRow.synced_at}:${playlistRow.track_count}`;
    res.setHeader('ETag', `"${version}"`);

    const tracks = JSON.parse(playlistRow.tracks_json) as Track[];
    res.json({
      playlistId: playlistRow.id,
      name: playlistRow.name,
      version,
      trackCount: tracks.length,
      tracks,
    });
  });

  // Public Synced Lyrics for Now Playing sing-along drawer
  app.get('/api/venues/:slug/tracks/:trackId/lyrics', (req, res) => {
    const slug = req.params.slug;
    const trackId = req.params.trackId;
    if (!SAFE_SLUG_PARAM.test(slug) || !trackId || trackId.length > 120) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid venue or track.' } });
      return;
    }

    const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug) as { id: string } | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    const playlistRows = db
      .prepare('SELECT tracks_json FROM curated_playlists WHERE venue_id = ?')
      .all(venueRow.id) as Array<{ tracks_json: string }>;

    let matched: Track | null = null;
    for (const row of playlistRows) {
      const list = JSON.parse(row.tracks_json) as Track[];
      const found = list.find((t) => t.spotifyTrackId === trackId);
      if (found) {
        matched = found;
        break;
      }
    }

    const room = roomManager.getOrCreate(slug);
    const nowPlaying = room.getNowPlaying();
    const title = matched?.title ?? (nowPlaying?.spotifyTrackId === trackId ? nowPlaying.title : 'Live Track');
    const artist = matched?.artist ?? (nowPlaying?.spotifyTrackId === trackId ? nowPlaying.artist : 'Venue Artist');
    const durationMs =
      matched?.durationMs ?? (nowPlaying?.spotifyTrackId === trackId ? nowPlaying.durationMs : 210_000);

    res.json(
      resolveTrackLyrics({
        spotifyTrackId: trackId,
        title,
        artist,
        durationMs,
      })
    );
  });

  // Public List of Active Open Table Codes (never exposes PINs)
  app.get('/api/venues/:slug/tables', (req, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug)) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid venue slug.' } });
      return;
    }
    const venueRow = db.prepare('SELECT id, slug FROM venues WHERE slug = ?').get(slug) as
      | { id: string; slug: string }
      | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    const room = roomManager.getOrCreate(venueRow.slug);
    const tables = room.getOpenTablesWithPins().map((t) => ({
      tableCode: t.tableCode,
      openedAt: t.openedAt,
    }));
    res.json({ tables });
  });

  // Guest Table Session Join — verifies 4-digit Table PIN against VenueRoom and mints Guest JWT
  app.post('/api/venues/:slug/tables/:tableCode/join', (req, res) => {
    const slug = req.params.slug;
    const tableCode = req.params.tableCode;
    if (!SAFE_SLUG_PARAM.test(slug)) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid venue slug.' } });
      return;
    }

    const venueRow = db.prepare('SELECT id, slug FROM venues WHERE slug = ?').get(slug) as
      | { id: string; slug: string }
      | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    const parsed = JoinTableSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: ERROR_CODES.INVALID_PIN,
          message: parsed.error.issues[0]?.message ?? 'Enter a valid 4-digit Table PIN.',
        },
      });
      return;
    }

    const room = roomManager.getOrCreate(venueRow.slug);
    const verification = room.verifyTablePin(tableCode, parsed.data.pin);
    if (!verification.ok) {
      res.status(401).json({
        error: {
          code: verification.code,
          message: verification.message,
        },
      });
      return;
    }

    const session = verification.data;
    const guestToken = signGuestJwt({
      sub: session.id,
      venueSlug: venueRow.slug,
      tableCode: session.tableCode,
    });

    res.json({
      session,
      guestToken,
    });
  });

  // "Tonight's Vibe" 9:16 Share Card Summary (session-specific or venue-wide)
  app.get(['/api/venues/:slug/sessions/:sessionId/vibe-card', '/api/venues/:slug/vibe-card'], (req, res) => {
    const slug = req.params.slug;
    const sessionId = typeof req.params.sessionId === 'string' ? req.params.sessionId : null;
    if (!SAFE_SLUG_PARAM.test(slug)) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid venue slug.' } });
      return;
    }

    const venueRow = db
      .prepare('SELECT id, slug, name, city FROM venues WHERE slug = ?')
      .get(slug) as { id: string; slug: string; name: string; city: string } | undefined;

    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    const room = roomManager.getOrCreate(slug);
    const config = room.getConfig();
    const snap = room.getVibeCardSnapshot(sessionId);
    const catalogTracks = getCatalogTracksForVenue(slug, config.activePlaylistId);

    const card = buildVibeCardSummary({
      venueSlug: venueRow.slug,
      venueName: venueRow.name,
      venueCity: venueRow.city,
      tableCode: snap.tableCode,
      historyItems: snap.historyItems,
      catalogTracks,
      totalSpentPaise: snap.totalSpentPaise,
      peakTickerPaise: snap.peakTickerPaise,
    });

    res.json({ card });
  });

  // --- Isolated Portfolio Demo Sandbox APIs (strictly scoped to demo-lounge) ---

  const DemoBotsSchema = z.object({
    enabled: z.boolean().optional(),
    triggerAction: z
      .enum(['REACTION', 'UPVOTE', 'QUEUE_STANDARD', 'PRIORITY_BID', 'AUX_OUTBID', 'DEDICATION'])
      .optional(),
  });

  app.post('/api/demo/bootstrap', (_req, res) => {
    const room = roomManager.getOrCreate(SANDBOX_VENUE_SLUG, SANDBOX_PLAYLIST_ID);
    const ready = room.ensureDemoSandboxReady();
    const guestToken = signGuestJwt({
      sub: ready.guestSession.id,
      venueSlug: SANDBOX_VENUE_SLUG,
      tableCode: ready.guestSession.tableCode,
    });
    const config = room.getConfig();
    const tracks = getCatalogTracksForVenue(SANDBOX_VENUE_SLUG, config.activePlaylistId);

    res.json({
      venueSlug: SANDBOX_VENUE_SLUG,
      guestSession: ready.guestSession,
      guestToken,
      tables: ready.tables.map((t) => ({
        id: t.session.id,
        tableCode: t.session.tableCode,
        pin: t.pin,
        totalSpentPaise: t.session.totalSpentPaise,
      })),
      tracks,
      config,
    });
  });

  app.post('/api/demo/bots', (req, res) => {
    const parsed = DemoBotsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid demo bot payload.' },
      });
      return;
    }

    const room = roomManager.getOrCreate(SANDBOX_VENUE_SLUG, SANDBOX_PLAYLIST_ID);
    room.ensureDemoSandboxReady();

    if (typeof parsed.data.enabled === 'boolean') {
      room.adminToggleDemoBots(parsed.data.enabled);
    }

    let tickResult: { action: string; ok: boolean; detail: string } | null = null;
    if (parsed.data.triggerAction) {
      tickResult = room.runDemoBotTick(Date.now(), parsed.data.triggerAction);
    } else if (parsed.data.enabled === true) {
      // Fire an immediate action so the reviewer sees Rush Hour come alive right away
      tickResult = room.runDemoBotTick(Date.now());
    }

    res.json({
      ok: true,
      demoBotsEnabled: room.getConfig().demoBotsEnabled,
      tick: tickResult,
    });
  });

  app.post('/api/demo/command', (req, res) => {
    const parsed = AdminCommandSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Invalid demo command.',
        },
      });
      return;
    }

    const room = roomManager.getOrCreate(SANDBOX_VENUE_SLUG, SANDBOX_PLAYLIST_ID);
    room.ensureDemoSandboxReady();
    const cmd = parsed.data;

    if (cmd.command === 'NUKE_TRACK') {
      const r = room.adminNukeTrack(cmd.payload.queueItemId, Boolean(cmd.payload.banTrack));
      res.status(r.ok ? 200 : 404).json(r.ok ? { ok: true } : { error: { code: r.code, message: r.message } });
      return;
    }
    if (cmd.command === 'SKIP_TRACK') {
      const r = room.adminSkipCurrent(Boolean(cmd.payload?.refundIfPaid));
      res.status(r.ok ? 200 : 404).json(r.ok ? { ok: true } : { error: { code: r.code, message: r.message } });
      return;
    }
    if (cmd.command === 'TOGGLE_FREEZE') {
      const r = room.adminToggleFreeze(cmd.payload.frozen);
      res.json({ ok: true, config: r.ok ? r.data : undefined });
      return;
    }
    if (cmd.command === 'TRIGGER_CRASH') {
      const r = room.adminTriggerCrash(cmd.payload?.durationMs);
      res.json({ ok: true, crash: r.ok ? r.data : undefined });
      return;
    }
    if (cmd.command === 'MODERATE_DEDICATION') {
      const r = room.adminModerateDedication(cmd.payload.dedicationId, cmd.payload.decision);
      res.status(r.ok ? 200 : 404).json(
        r.ok ? { ok: true, dedication: r.data.dedication } : { error: { code: r.code, message: r.message } }
      );
      return;
    }
    if (cmd.command === 'TOGGLE_DEMO_BOTS') {
      const r = room.adminToggleDemoBots(Boolean(cmd.payload.enabled));
      res.json({ ok: true, config: r.ok ? r.data : undefined });
      return;
    }
    if (cmd.command === 'START_FALLBACK') {
      const r = room.startFallbackIfIdle();
      res.status(r.ok ? 200 : 404).json(r.ok ? { ok: true, item: r.data } : { error: { code: r.code, message: r.message } });
      return;
    }

    res.status(400).json({
      error: { code: ERROR_CODES.VALIDATION_ERROR, message: `Unsupported sandbox command: ${cmd.command}` },
    });
  });

  app.post('/api/demo/reset', (_req, res) => {
    const room = roomManager.getOrCreate(SANDBOX_VENUE_SLUG, SANDBOX_PLAYLIST_ID);
    const reset = room.resetDemoSandboxRoom();
    const guestToken = signGuestJwt({
      sub: reset.guestSession.id,
      venueSlug: SANDBOX_VENUE_SLUG,
      tableCode: reset.guestSession.tableCode,
    });
    const config = room.getConfig();
    const tracks = getCatalogTracksForVenue(SANDBOX_VENUE_SLUG, config.activePlaylistId);

    res.json({
      ok: true,
      venueSlug: SANDBOX_VENUE_SLUG,
      guestSession: reset.guestSession,
      guestToken,
      tables: reset.tables.map((t) => ({
        id: t.session.id,
        tableCode: t.session.tableCode,
        pin: t.pin,
        totalSpentPaise: t.session.totalSpentPaise,
      })),
      tracks,
      config,
    });
  });

  // Protected Table Settlement — marks session SETTLED, archives to Global DB, closes active guest sockets
  app.post('/api/venues/:slug/tables/:tableCode/settle', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    const tableCode = req.params.tableCode;
    if (!SAFE_SLUG_PARAM.test(slug)) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid venue slug.' } });
      return;
    }
    if (req.admin?.venueSlug !== slug) {
      res.status(403).json({
        error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' },
      });
      return;
    }

    const room = roomManager.getOrCreate(slug);
    const result = room.settleTable(tableCode);
    if (!result.ok) {
      res.status(404).json({ error: { code: result.code, message: result.message } });
      return;
    }

    res.json({
      ok: true,
      archived: result.data,
    });
  });

  // Protected Ledger CSV Export (supports optional ?from=<unixMs>&to=<unixMs>)
  app.get('/api/venues/:slug/reports/ledger.csv', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug)) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid venue slug.' } });
      return;
    }
    if (req.admin?.venueSlug !== slug) {
      res.status(403).json({
        error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' },
      });
      return;
    }

    const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug) as { id: string } | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    const fromRaw = typeof req.query.from === 'string' ? Number(req.query.from) : null;
    const toRaw = typeof req.query.to === 'string' ? Number(req.query.to) : null;
    const fromMs = fromRaw !== null && Number.isFinite(fromRaw) ? Math.floor(fromRaw) : null;
    const toMs = toRaw !== null && Number.isFinite(toRaw) ? Math.floor(toRaw) : null;

    const conditions = ['l.venue_id = ?'];
    const params: Array<string | number> = [venueRow.id];
    if (fromMs !== null) {
      conditions.push('l.created_at >= ?');
      params.push(fromMs);
    }
    if (toMs !== null) {
      conditions.push('l.created_at <= ?');
      params.push(toMs);
    }

    const rows = db
      .prepare(
        `SELECT
           l.id as entry_id,
           l.session_id,
           s.table_code,
           l.action_type,
           l.track_title as description,
           l.amount_paise,
           l.status,
           s.payment_mode,
           l.created_at,
           s.settled_at
         FROM archived_ledger_entries l
         JOIN archived_sessions s ON s.id = l.session_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY l.created_at ASC`
      )
      .all(...params) as Array<{
      entry_id: string;
      session_id: string;
      table_code: string;
      action_type: string;
      description: string;
      amount_paise: number;
      status: string;
      payment_mode: string;
      created_at: number;
      settled_at: number;
    }>;

    const csvRows: ArchivedLedgerCsvRow[] = rows.map((r) => ({
      entryId: r.entry_id,
      sessionId: r.session_id,
      tableCode: r.table_code,
      actionType: r.action_type,
      description: r.description,
      amountPaise: r.amount_paise,
      status: r.status,
      paymentMode: r.payment_mode,
      createdAt: r.created_at,
      settledAt: r.settled_at,
    }));

    const csv = formatArchivedLedgerCsv(csvRows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}-ledger.csv"`);
    res.send(csv);
  });

  // --- Spotify Host OAuth, Token Refresh & Chunked Playlist Sync ---

  const SPOTIFY_STATE_COOKIE_OPTS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: SPOTIFY_CALLBACK_PATH,
  };

  app.get('/api/spotify/status', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const venueId = req.admin!.venueId;
    let connected = false;
    let spotifyUserId: string | null = null;
    let expiresAt: number | null = null;
    try {
      const creds = getSpotifyCredentials(db, venueId);
      if (creds) {
        connected = true;
        spotifyUserId = creds.spotifyUserId;
        expiresAt = creds.expiresAt;
      }
    } catch {
      connected = false;
    }

    res.json({
      configured: isSpotifyConfigured(),
      connected,
      spotifyUserId,
      expiresAt,
      redirectUri: getSpotifyRedirectUri(),
    });
  });

  // Returns Spotify's authorization URL so the client opens Spotify directly in a popup (never a container route)
  app.get('/api/spotify/connect', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const redirectUri = getSpotifyRedirectUri();
    if (!isSpotifyConfigured()) {
      res.status(400).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'Spotify OAuth is not configured yet. Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in Settings > Secrets.',
        },
        redirectUri,
      });
      return;
    }

    const { state, nonce, codeChallenge } = createSpotifyOAuthState({
      venueId: req.admin!.venueId,
      venueSlug: req.admin!.venueSlug,
    });

    res.cookie(SPOTIFY_STATE_COOKIE, nonce, {
      ...SPOTIFY_STATE_COOKIE_OPTS,
      maxAge: 10 * 60 * 1000,
    });

    const url = buildSpotifyAuthorizeUrl({ state, codeChallenge });
    res.json({ url, redirectUri });
  });

  // Register callback with and without trailing slash to handle varying OAuth redirect configurations
  app.get([SPOTIFY_CALLBACK_PATH, `${SPOTIFY_CALLBACK_PATH}/`], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[SPOTIFY_STATE_COOKIE] as string | undefined;

    res.clearCookie(SPOTIFY_STATE_COOKIE, SPOTIFY_STATE_COOKIE_OPTS);

    const pending = consumeSpotifyOAuthState(state, stateNonce);
    if (error || !code || !pending) {
      res
        .status(400)
        .type('html')
        .send(renderSpotifyCallbackHtml(false, error || 'Invalid or expired Spotify OAuth state.'));
      return;
    }

    try {
      const exchanged = await exchangeSpotifyCode(
        { code, codeVerifier: pending.codeVerifier },
        fetchImpl
      );
      const nowMs = Date.now();
      saveSpotifyCredentials(
        db,
        {
          venueId: pending.venueId,
          accessToken: exchanged.accessToken,
          refreshToken: exchanged.refreshToken,
          expiresAt: nowMs + exchanged.expiresInSec * 1000,
          spotifyUserId: exchanged.spotifyUserId,
        },
        nowMs
      );
      res.status(200).type('html').send(renderSpotifyCallbackHtml(true));
    } catch (err) {
      console.error('Spotify OAuth callback error:', err);
      // Avoid 502/503/504 so reverse proxy never intercepts with warmup.html
      res
        .status(500)
        .type('html')
        .send(renderSpotifyCallbackHtml(false, err instanceof Error ? err.message : 'Spotify token exchange failed.'));
    }
  });

  app.post('/api/spotify/disconnect', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    deleteSpotifyCredentials(db, req.admin!.venueId);
    res.json({ ok: true });
  });

  app.get('/api/spotify/token', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const fresh = await getFreshSpotifyAccessToken(db, req.admin!.venueId, { fetchImpl });
      if (!fresh) {
        res.status(404).json({
          error: {
            code: ERROR_CODES.NOT_FOUND,
            message: 'Spotify is not connected for this venue. Connect Spotify in the Admin Console or use Simulated Host Mode.',
          },
        });
        return;
      }
      res.json(fresh);
    } catch (err) {
      res.status(500).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: err instanceof Error ? err.message : 'Failed to refresh Spotify access token.',
        },
      });
    }
  });

  app.get('/api/spotify/playlists', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const fresh = await getFreshSpotifyAccessToken(db, req.admin!.venueId, { fetchImpl });
      if (!fresh) {
        res.status(404).json({
          error: {
            code: ERROR_CODES.NOT_FOUND,
            message: 'Connect a Spotify account first to browse venue playlists.',
          },
        });
        return;
      }
      const playlists = await fetchSpotifyUserPlaylists(fresh.accessToken, fetchImpl);
      res.json({ playlists });
    } catch (err) {
      res.status(500).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: err instanceof Error ? err.message : 'Unable to fetch Spotify playlists.',
        },
      });
    }
  });

  // Sync a Spotify or curated playlist with chunked SQLite storage (respecting 100-param limit)
  app.post('/api/venues/:slug/playlists/sync', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug)) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid venue slug.' } });
      return;
    }
    if (req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }

    const parsed = PlaylistSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Invalid playlist sync payload.',
        },
      });
      return;
    }

    const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug) as { id: string } | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    let playlistName = parsed.data.name ?? 'Synced Playlist';
    let tracks: Track[] = [];

    if (parsed.data.tracks && parsed.data.tracks.length > 0) {
      tracks = parsed.data.tracks.map((t) => ({
        spotifyTrackId: t.spotifyTrackId,
        title: t.title,
        artist: t.artist,
        artistId: t.artistId,
        album: t.album,
        albumArtUrl: t.albumArtUrl,
        accentHue: t.accentHue,
        durationMs: t.durationMs,
        explicit: t.explicit,
        bpm: t.bpm,
        vibeTag: t.vibeTag,
      }));
    } else {
      try {
        const fresh = await getFreshSpotifyAccessToken(db, venueRow.id, { fetchImpl });
        if (!fresh) {
          res.status(400).json({
            error: {
              code: ERROR_CODES.VALIDATION_ERROR,
              message: 'Connect Spotify first or provide tracks to sync a curated playlist.',
            },
          });
          return;
        }
        const fetched = await fetchSpotifyPlaylistTracks(
          fresh.accessToken,
          parsed.data.spotifyPlaylistId,
          parsed.data.vibeTag ?? 'Spotify Curated',
          fetchImpl
        );
        playlistName = parsed.data.name ?? fetched.name;
        tracks = fetched.tracks;
      } catch (err) {
        res.status(500).json({
          error: {
            code: ERROR_CODES.VALIDATION_ERROR,
            message: err instanceof Error ? err.message : 'Failed to sync tracks from Spotify.',
          },
        });
        return;
      }
    }

    const existing = db
      .prepare('SELECT id FROM curated_playlists WHERE venue_id = ? AND (id = ? OR spotify_playlist_id = ?) LIMIT 1')
      .get(venueRow.id, parsed.data.playlistId ?? '', parsed.data.spotifyPlaylistId) as { id: string } | undefined;

    const playlistId = existing?.id ?? parsed.data.playlistId ?? `pl_${crypto.randomBytes(6).toString('hex')}`;
    const nowMs = Date.now();

    let batchResult = { totalRows: 0, batchCount: 0, maxParamsUsedInBatch: 0 };

    const syncTx = db.transaction(() => {
      db.prepare(
        `INSERT INTO curated_playlists (
          id, venue_id, spotify_playlist_id, name, track_count, tracks_json, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          spotify_playlist_id = excluded.spotify_playlist_id,
          name = excluded.name,
          track_count = excluded.track_count,
          tracks_json = excluded.tracks_json,
          synced_at = excluded.synced_at`
      ).run(
        playlistId,
        venueRow.id,
        parsed.data.spotifyPlaylistId,
        playlistName,
        tracks.length,
        JSON.stringify(tracks),
        nowMs
      );

      db.prepare('DELETE FROM curated_playlist_tracks WHERE playlist_id = ?').run(playlistId);

      if (tracks.length > 0) {
        batchResult = chunkedBatchInsert(db, {
          table: 'curated_playlist_tracks',
          columns: [
            'playlist_id',
            'position',
            'spotify_track_id',
            'title',
            'artist',
            'artist_id',
            'album',
            'album_art_url',
            'accent_hue',
            'duration_ms',
            'explicit',
            'vibe_tag',
          ],
          rows: tracks.map((t, position) => [
            playlistId,
            position,
            t.spotifyTrackId,
            t.title,
            t.artist,
            t.artistId,
            t.album,
            t.albumArtUrl,
            t.accentHue,
            t.durationMs,
            t.explicit ? 1 : 0,
            t.vibeTag,
          ]),
          conflictAction: 'REPLACE',
        });
      }
    });

    syncTx();

    const room = roomManager.getOrCreate(slug);
    if (parsed.data.setActive) {
      room.adminSetPlaylist(playlistId);
    } else {
      room.notifyCatalogChanged();
    }

    res.status(201).json({
      ok: true,
      playlist: {
        id: playlistId,
        spotifyPlaylistId: parsed.data.spotifyPlaylistId,
        name: playlistName,
        trackCount: tracks.length,
        syncedAt: nowMs,
      },
      chunkedStorage: batchResult,
    });
  });

  // Protected Admin Routes (/api/admin/*) — all require verified JWT cookie or Bearer token
  app.use('/api/admin', requireAdminAuth);

  app.get('/api/admin/venues/:slug/overview', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug)) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid venue slug.' } });
      return;
    }

    if (req.admin?.venueSlug !== slug) {
      res.status(403).json({
        error: {
          code: ERROR_CODES.UNAUTHORIZED,
          message: 'You do not have access to this venue.',
        },
      });
      return;
    }

    const venueRow = db
      .prepare('SELECT id, slug, name, city, timezone, is_demo, created_at FROM venues WHERE slug = ?')
      .get(slug) as
      | { id: string; slug: string; name: string; city: string; timezone: string; is_demo: number; created_at: number }
      | undefined;

    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    const playlists = db
      .prepare(
        `SELECT id, spotify_playlist_id, name, track_count, synced_at
         FROM curated_playlists WHERE venue_id = ? ORDER BY synced_at DESC`
      )
      .all(venueRow.id);

    const schedules = db
      .prepare(
        `SELECT id, playlist_id, day_mask, start_minute, end_minute, is_active
         FROM playlist_schedules WHERE venue_id = ? ORDER BY start_minute ASC`
      )
      .all(venueRow.id);

    const room = roomManager.getOrCreate(venueRow.slug);

    const archivedStats = db
      .prepare(
        `SELECT COUNT(*) as settled_count, COALESCE(SUM(total_paise), 0) as total_revenue_paise
         FROM archived_sessions WHERE venue_id = ?`
      )
      .get(venueRow.id) as { settled_count: number; total_revenue_paise: number };

    const recentSettled = db
      .prepare(
        `SELECT id, table_code, total_paise, item_count, opened_at, settled_at, payment_mode
         FROM archived_sessions WHERE venue_id = ?
         ORDER BY settled_at DESC LIMIT 10`
      )
      .all(venueRow.id) as Array<{
      id: string;
      table_code: string;
      total_paise: number;
      item_count: number;
      opened_at: number;
      settled_at: number;
      payment_mode: string;
    }>;

    let spotifyStatus = {
      configured: isSpotifyConfigured(),
      connected: false,
      spotifyUserId: null as string | null,
      expiresAt: null as number | null,
      redirectUri: getSpotifyRedirectUri(),
    };
    try {
      const creds = getSpotifyCredentials(db, venueRow.id);
      if (creds) {
        spotifyStatus = {
          ...spotifyStatus,
          connected: true,
          spotifyUserId: creds.spotifyUserId,
          expiresAt: creds.expiresAt,
        };
      }
    } catch {
      // ignore decryption mismatch if ephemeral key rotated
    }

    const promoRows = db
      .prepare(
        `SELECT id, venue_id, title, subtitle, badge_text, expires_at, is_active
         FROM promo_banners WHERE venue_id = ? ORDER BY is_active DESC, id DESC`
      )
      .all(venueRow.id) as Array<{
      id: string;
      venue_id: string;
      title: string;
      subtitle: string;
      badge_text: string;
      expires_at: number | null;
      is_active: number;
    }>;

    const promos: PromoBanner[] = promoRows.map((p) => ({
      id: p.id,
      venueId: p.venue_id,
      title: p.title,
      subtitle: p.subtitle,
      badgeText: p.badge_text,
      expiresAt: p.expires_at,
      isActive: Boolean(p.is_active),
    }));

    res.json({
      venue: {
        id: venueRow.id,
        slug: venueRow.slug,
        name: venueRow.name,
        city: venueRow.city,
        timezone: venueRow.timezone,
        isDemo: Boolean(venueRow.is_demo),
        createdAt: venueRow.created_at,
      },
      admin: req.admin,
      roomHealth: room.getHealth(),
      roomConfig: room.getConfig(),
      hostPlayback: room.getHostPlaybackStatus(),
      spotify: spotifyStatus,
      recentTicks: room.getRecentPriceTicks(30),
      playlists,
      schedules,
      promos,
      pendingDedications: room.getPendingDedications(),
      approvedDedications: room.getRecentApprovedDedications(10),
      openTables: room.getOpenTablesWithPins(),
      blocklist: room.getBlocklist(),
      archivedSummary: {
        settledCount: archivedStats.settled_count,
        totalRevenuePaise: archivedStats.total_revenue_paise,
        recentSessions: recentSettled.map((s) => ({
          id: s.id,
          tableCode: s.table_code,
          totalPaise: s.total_paise,
          itemCount: s.item_count,
          openedAt: s.opened_at,
          settledAt: s.settled_at,
          paymentMode: s.payment_mode,
        })),
      },
    });
  });

  // Admin Promo Banner CRUD (Digital Table Tent & TV Screen promos)
  app.get('/api/admin/venues/:slug/promos', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug) as { id: string } | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }
    const rows = db
      .prepare(
        `SELECT id, venue_id, title, subtitle, badge_text, expires_at, is_active
         FROM promo_banners WHERE venue_id = ? ORDER BY is_active DESC, id DESC`
      )
      .all(venueRow.id) as Array<{
      id: string;
      venue_id: string;
      title: string;
      subtitle: string;
      badge_text: string;
      expires_at: number | null;
      is_active: number;
    }>;
    res.json({
      promos: rows.map((p) => ({
        id: p.id,
        venueId: p.venue_id,
        title: p.title,
        subtitle: p.subtitle,
        badgeText: p.badge_text,
        expiresAt: p.expires_at,
        isActive: Boolean(p.is_active),
      })),
    });
  });

  app.post('/api/admin/venues/:slug/promos', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const parsed = PromoCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Invalid promo banner payload.',
        },
      });
      return;
    }
    const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug) as { id: string } | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }
    const id = `promo_${crypto.randomBytes(6).toString('hex')}`;
    db.prepare(
      `INSERT INTO promo_banners (id, venue_id, title, subtitle, badge_text, expires_at, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      venueRow.id,
      parsed.data.title,
      parsed.data.subtitle,
      parsed.data.badgeText,
      parsed.data.expiresAt,
      parsed.data.isActive ? 1 : 0
    );

    const room = roomManager.getOrCreate(slug);
    room.notifyPromosChanged();

    const promo: PromoBanner = {
      id,
      venueId: venueRow.id,
      title: parsed.data.title,
      subtitle: parsed.data.subtitle,
      badgeText: parsed.data.badgeText,
      expiresAt: parsed.data.expiresAt,
      isActive: parsed.data.isActive,
    };
    res.status(201).json({ promo });
  });

  app.patch('/api/admin/venues/:slug/promos/:promoId', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const parsed = PromoPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid promo banner update.' } });
      return;
    }
    const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug) as { id: string } | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }
    const existing = db
      .prepare('SELECT * FROM promo_banners WHERE id = ? AND venue_id = ?')
      .get(req.params.promoId, venueRow.id) as
      | {
          id: string;
          venue_id: string;
          title: string;
          subtitle: string;
          badge_text: string;
          expires_at: number | null;
          is_active: number;
        }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Promo banner not found.' } });
      return;
    }

    const nextTitle = parsed.data.title ?? existing.title;
    const nextSubtitle = parsed.data.subtitle ?? existing.subtitle;
    const nextBadge = parsed.data.badgeText ?? existing.badge_text;
    const nextExpires = parsed.data.expiresAt !== undefined ? parsed.data.expiresAt : existing.expires_at;
    const nextActive = parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : existing.is_active;

    db.prepare(
      `UPDATE promo_banners
       SET title = ?, subtitle = ?, badge_text = ?, expires_at = ?, is_active = ?
       WHERE id = ? AND venue_id = ?`
    ).run(nextTitle, nextSubtitle, nextBadge, nextExpires, nextActive, existing.id, venueRow.id);

    const room = roomManager.getOrCreate(slug);
    room.notifyPromosChanged();

    res.json({
      promo: {
        id: existing.id,
        venueId: existing.venue_id,
        title: nextTitle,
        subtitle: nextSubtitle,
        badgeText: nextBadge,
        expiresAt: nextExpires,
        isActive: Boolean(nextActive),
      },
    });
  });

  app.delete('/api/admin/venues/:slug/promos/:promoId', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug) as { id: string } | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }
    db.prepare('DELETE FROM promo_banners WHERE id = ? AND venue_id = ?').run(req.params.promoId, venueRow.id);
    const room = roomManager.getOrCreate(slug);
    room.notifyPromosChanged();
    res.json({ ok: true });
  });

  // Time-Based Vibe Autopilot Schedule CRUD
  app.get('/api/admin/venues/:slug/schedules', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const venueRow = db.prepare('SELECT id, timezone FROM venues WHERE slug = ?').get(slug) as
      | { id: string; timezone: string }
      | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }
    const schedules = db
      .prepare(
        `SELECT id, playlist_id, day_mask, start_minute, end_minute, is_active
         FROM playlist_schedules WHERE venue_id = ? ORDER BY start_minute ASC`
      )
      .all(venueRow.id);
    res.json({ timezone: venueRow.timezone, schedules });
  });

  app.post('/api/admin/venues/:slug/schedules', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const parsed = ScheduleCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: { code: ERROR_CODES.VALIDATION_ERROR, message: parsed.error.issues[0]?.message ?? 'Invalid schedule.' },
      });
      return;
    }

    const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug) as { id: string } | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    const playlistExists = db
      .prepare('SELECT id FROM curated_playlists WHERE id = ? AND venue_id = ?')
      .get(parsed.data.playlistId, venueRow.id);
    if (!playlistExists) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Selected curated playlist not found.' } });
      return;
    }

    const id = `sched_${crypto.randomBytes(6).toString('hex')}`;
    db.prepare(
      `INSERT INTO playlist_schedules (id, venue_id, playlist_id, day_mask, start_minute, end_minute, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      venueRow.id,
      parsed.data.playlistId,
      parsed.data.dayMask,
      parsed.data.startMinute,
      parsed.data.endMinute,
      parsed.data.isActive ? 1 : 0
    );

    const room = roomManager.getOrCreate(slug);
    room.scheduleNextAlarm();

    const schedules = db
      .prepare(
        `SELECT id, playlist_id, day_mask, start_minute, end_minute, is_active
         FROM playlist_schedules WHERE venue_id = ? ORDER BY start_minute ASC`
      )
      .all(venueRow.id);

    res.status(201).json({ id, schedules });
  });

  app.patch('/api/admin/venues/:slug/schedules/:scheduleId', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const parsed = SchedulePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid schedule update.' } });
      return;
    }

    const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug) as { id: string } | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM playlist_schedules WHERE id = ? AND venue_id = ?')
      .get(req.params.scheduleId, venueRow.id) as
      | {
          id: string;
          playlist_id: string;
          day_mask: number;
          start_minute: number;
          end_minute: number;
          is_active: number;
        }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Schedule not found.' } });
      return;
    }

    const nextPlaylistId = parsed.data.playlistId ?? existing.playlist_id;
    const nextDayMask = parsed.data.dayMask ?? existing.day_mask;
    const nextStart = parsed.data.startMinute ?? existing.start_minute;
    const nextEnd = parsed.data.endMinute ?? existing.end_minute;
    const nextActive = parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : existing.is_active;

    db.prepare(
      `UPDATE playlist_schedules
       SET playlist_id = ?, day_mask = ?, start_minute = ?, end_minute = ?, is_active = ?
       WHERE id = ? AND venue_id = ?`
    ).run(nextPlaylistId, nextDayMask, nextStart, nextEnd, nextActive, existing.id, venueRow.id);

    const room = roomManager.getOrCreate(slug);
    room.scheduleNextAlarm();

    const schedules = db
      .prepare(
        `SELECT id, playlist_id, day_mask, start_minute, end_minute, is_active
         FROM playlist_schedules WHERE venue_id = ? ORDER BY start_minute ASC`
      )
      .all(venueRow.id);
    res.json({ schedules });
  });

  app.delete('/api/admin/venues/:slug/schedules/:scheduleId', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const venueRow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug) as { id: string } | undefined;
    if (!venueRow) {
      res.status(404).json({ error: { code: ERROR_CODES.NOT_FOUND, message: 'Venue not found.' } });
      return;
    }

    db.prepare('DELETE FROM playlist_schedules WHERE id = ? AND venue_id = ?').run(req.params.scheduleId, venueRow.id);
    const room = roomManager.getOrCreate(slug);
    room.scheduleNextAlarm();

    const schedules = db
      .prepare(
        `SELECT id, playlist_id, day_mask, start_minute, end_minute, is_active
         FROM playlist_schedules WHERE venue_id = ? ORDER BY start_minute ASC`
      )
      .all(venueRow.id);
    res.json({ schedules });
  });

  app.post('/api/admin/venues/:slug/schedules/evaluate', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const room = roomManager.getOrCreate(slug);
    const result = room.evaluateVibeSchedule(Date.now(), true);
    res.json({ ok: true, ...result });
  });

  app.get('/api/admin/venues/:slug/tables', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const room = roomManager.getOrCreate(slug);
    res.json({ tables: room.getOpenTablesWithPins() });
  });

  app.post('/api/admin/venues/:slug/tables/open', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const parsed = OpenTableSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Provide a valid table code (e.g. T1, T4).' },
      });
      return;
    }
    const room = roomManager.getOrCreate(slug);
    const result = room.openTable(parsed.data.tableCode);
    if (!result.ok) {
      res.status(400).json({ error: { code: result.code, message: result.message } });
      return;
    }
    res.status(201).json(result.data);
  });

  app.get('/api/admin/venues/:slug/blocklist', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const room = roomManager.getOrCreate(slug);
    res.json({ blocklist: room.getBlocklist() });
  });

  app.post('/api/admin/venues/:slug/blocklist', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const parsed = BlocklistCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'Invalid blocklist payload.' } });
      return;
    }
    const room = roomManager.getOrCreate(slug);
    room.addToBlocklist(parsed.data.entityType, parsed.data.spotifyId, parsed.data.label);
    res.status(201).json({ blocklist: room.getBlocklist() });
  });

  app.delete('/api/admin/venues/:slug/blocklist/:id', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const room = roomManager.getOrCreate(slug);
    room.removeFromBlocklist(req.params.id);
    res.json({ blocklist: room.getBlocklist() });
  });

  app.post('/api/admin/venues/:slug/command', (req: AuthenticatedRequest, res) => {
    const slug = req.params.slug;
    if (!SAFE_SLUG_PARAM.test(slug) || req.admin?.venueSlug !== slug) {
      res.status(403).json({ error: { code: ERROR_CODES.UNAUTHORIZED, message: 'Forbidden venue access.' } });
      return;
    }
    const parsed = AdminCommandSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Invalid admin command.',
        },
      });
      return;
    }

    const room = roomManager.getOrCreate(slug);
    const cmd = parsed.data;
    if (cmd.command === 'NUKE_TRACK') {
      const result = room.adminNukeTrack(cmd.payload.queueItemId, Boolean(cmd.payload.banTrack));
      if (!result.ok) {
        res.status(404).json({ error: { code: result.code, message: result.message } });
        return;
      }
      res.json({ ok: true });
      return;
    }
    if (cmd.command === 'SKIP_TRACK') {
      const result = room.adminSkipCurrent(Boolean(cmd.payload?.refundIfPaid));
      if (!result.ok) {
        res.status(404).json({ error: { code: result.code, message: result.message } });
        return;
      }
      res.json({ ok: true });
      return;
    }
    if (cmd.command === 'TOGGLE_FREEZE') {
      const result = room.adminToggleFreeze(cmd.payload.frozen);
      res.json({ ok: true, config: result.ok ? result.data : undefined });
      return;
    }
    if (cmd.command === 'TRIGGER_CRASH') {
      const result = room.adminTriggerCrash(cmd.payload?.durationMs);
      res.json({ ok: true, crash: result.ok ? result.data : undefined });
      return;
    }
    if (cmd.command === 'UPDATE_CONFIG') {
      const result = room.adminUpdateConfig(cmd.payload);
      res.json({ ok: true, config: result.ok ? result.data : undefined });
      return;
    }
    if (cmd.command === 'OPEN_TABLE') {
      const result = room.openTable(cmd.payload.tableCode);
      if (!result.ok) {
        res.status(400).json({ error: { code: result.code, message: result.message } });
        return;
      }
      res.status(201).json(result.data);
      return;
    }
    if (cmd.command === 'SETTLE_TABLE') {
      const result = room.settleTable(cmd.payload.tableCode);
      if (!result.ok) {
        res.status(404).json({ error: { code: result.code, message: result.message } });
        return;
      }
      res.json({ ok: true, archived: result.data });
      return;
    }
    if (cmd.command === 'SET_PLAYLIST') {
      const result = room.adminSetPlaylist(cmd.payload.playlistId);
      res.json({ ok: true, config: result.ok ? result.data : undefined });
      return;
    }
    if (cmd.command === 'MODERATE_DEDICATION') {
      const result = room.adminModerateDedication(cmd.payload.dedicationId, cmd.payload.decision);
      if (!result.ok) {
        res.status(404).json({ error: { code: result.code, message: result.message } });
        return;
      }
      res.json({ ok: true, dedication: result.data.dedication });
      return;
    }
    if (cmd.command === 'HOST_PAUSE') {
      room.adminHostPause();
      res.json({ ok: true });
      return;
    }
    if (cmd.command === 'HOST_RESUME') {
      room.adminHostResume();
      res.json({ ok: true });
      return;
    }
    if (cmd.command === 'START_FALLBACK') {
      const result = room.startFallbackIfIdle();
      if (!result.ok) {
        res.status(404).json({ error: { code: result.code, message: result.message } });
        return;
      }
      res.json({ ok: true, item: result.data });
      return;
    }

    if (cmd.command === 'TOGGLE_DEMO_BOTS') {
      const result = room.adminToggleDemoBots(Boolean(cmd.payload.enabled));
      res.json({ ok: true, config: result.ok ? result.data : undefined });
      return;
    }

    res.status(400).json({
      error: {
        code: ERROR_CODES.VALIDATION_ERROR,
        message: 'Unsupported admin command.',
      },
    });
  });

  return app;
}
