import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { Track } from '../../shared/types';
import { decryptSecretToken, encryptSecretToken } from './tokenCrypto';

export const SPOTIFY_STATE_COOKIE = 'weplay_spotify_oauth_nonce';
export const SPOTIFY_CALLBACK_PATH = '/api/spotify/callback';
export const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
export const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
export const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

export const SPOTIFY_SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'playlist-read-private',
  'user-modify-playback-state',
  'user-read-playback-state',
].join(' ');

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 500;
const TOKEN_REFRESH_BUFFER_MS = 60_000;

const ACCENT_PALETTE = ['#E94F37', '#6D9DC5', '#87C38F', '#068D9D', '#B26E63'];

export interface PendingSpotifyState {
  nonceHash: string;
  codeVerifier: string;
  venueId: string;
  venueSlug: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __weplaySpotifyStates?: Map<string, PendingSpotifyState>;
};

const pendingStates = (globalStore.__weplaySpotifyStates ??= new Map());

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getSpotifyRedirectUri(): string {
  return `${getAppUrl()}${SPOTIFY_CALLBACK_PATH}`;
}

export function isSpotifyConfigured(): boolean {
  return Boolean(process.env['SPOTIFY_CLIENT_ID']?.trim() && process.env['SPOTIFY_CLIENT_SECRET']?.trim());
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sha256Base64Url(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('base64url');
}

export function createSpotifyOAuthState(opts: {
  venueId: string;
  venueSlug: string;
  nowMs?: number;
}): { state: string; nonce: string; codeChallenge: string } {
  const now = opts.nowMs ?? Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) {
      pendingStates.delete(key);
    }
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(24).toString('hex');
  const nonce = crypto.randomBytes(24).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = sha256Base64Url(codeVerifier);

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    venueId: opts.venueId,
    venueSlug: opts.venueSlug,
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, nonce, codeChallenge };
}

export function consumeSpotifyOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
  nowMs = Date.now()
): PendingSpotifyState | null {
  if (!incomingState || !cookieNonce) {
    return null;
  }
  const entry = pendingStates.get(incomingState);
  if (!entry) {
    return null;
  }
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= nowMs) {
    return null;
  }

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }
  return entry;
}

export function buildSpotifyAuthorizeUrl(opts: { state: string; codeChallenge: string }): string {
  const clientId = process.env['SPOTIFY_CLIENT_ID']?.trim() ?? '';
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: getSpotifyRedirectUri(),
    scope: SPOTIFY_SCOPES,
    state: opts.state,
    code_challenge_method: 'S256',
    code_challenge: opts.codeChallenge,
    show_dialog: 'true',
  });
  return `${SPOTIFY_AUTHORIZE_URL}?${params.toString()}`;
}

export function renderSpotifyCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider: 'spotify' }
    : { type: 'OAUTH_AUTH_ERROR', provider: 'spotify', error: errorMessage || 'Spotify authorization failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Spotify connected to WePlay. This window will close automatically.'
    : 'Spotify authorization could not be completed. You can close this window and retry.';

  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>WePlay Spotify Callback</title></head>
  <body style="font-family:system-ui,sans-serif;padding:24px;background:#F6F7EB;color:#393E41;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

export interface StoredSpotifyCredentials {
  venueId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  spotifyUserId: string;
  updatedAt: number;
}

export function saveSpotifyCredentials(
  db: Database.Database,
  creds: {
    venueId: string;
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
    spotifyUserId: string;
  },
  nowMs = Date.now()
): void {
  const accessTokenEnc = encryptSecretToken(creds.accessToken);
  const refreshTokenEnc = encryptSecretToken(creds.refreshToken);

  db.prepare(
    `INSERT INTO spotify_credentials (
      venue_id, access_token_enc, refresh_token_enc, expires_at, spotify_user_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(venue_id) DO UPDATE SET
      access_token_enc = excluded.access_token_enc,
      refresh_token_enc = excluded.refresh_token_enc,
      expires_at = excluded.expires_at,
      spotify_user_id = excluded.spotify_user_id,
      updated_at = excluded.updated_at`
  ).run(creds.venueId, accessTokenEnc, refreshTokenEnc, creds.expiresAt, creds.spotifyUserId, nowMs);
}

export function getSpotifyCredentials(db: Database.Database, venueId: string): StoredSpotifyCredentials | null {
  const row = db
    .prepare(
      `SELECT venue_id, access_token_enc, refresh_token_enc, expires_at, spotify_user_id, updated_at
       FROM spotify_credentials WHERE venue_id = ?`
    )
    .get(venueId) as
    | {
        venue_id: string;
        access_token_enc: string;
        refresh_token_enc: string;
        expires_at: number;
        spotify_user_id: string;
        updated_at: number;
      }
    | undefined;

  if (!row) {
    return null;
  }

  return {
    venueId: row.venue_id,
    accessToken: decryptSecretToken(row.access_token_enc),
    refreshToken: decryptSecretToken(row.refresh_token_enc),
    expiresAt: row.expires_at,
    spotifyUserId: row.spotify_user_id,
    updatedAt: row.updated_at,
  };
}

export function deleteSpotifyCredentials(db: Database.Database, venueId: string): void {
  db.prepare('DELETE FROM spotify_credentials WHERE venue_id = ?').run(venueId);
}

function buildBasicAuthHeader(): string {
  const clientId = process.env['SPOTIFY_CLIENT_ID']?.trim() ?? '';
  const clientSecret = process.env['SPOTIFY_CLIENT_SECRET']?.trim() ?? '';
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')}`;
}

export type FetchLike = typeof fetch;

export async function exchangeSpotifyCode(
  opts: { code: string; codeVerifier: string; redirectUri?: string },
  fetchImpl: FetchLike = fetch
): Promise<{ accessToken: string; refreshToken: string; expiresInSec: number; spotifyUserId: string }> {
  const tokenResp = await fetchImpl(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: buildBasicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: opts.code,
      redirect_uri: opts.redirectUri ?? getSpotifyRedirectUri(),
      code_verifier: opts.codeVerifier,
    }),
  });

  const tokenData = (await tokenResp.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };

  if (!tokenResp.ok || !tokenData.access_token || !tokenData.refresh_token) {
    throw new Error(tokenData.error_description || tokenData.error || 'Spotify token exchange failed.');
  }

  let spotifyUserId = 'spotify_host';
  try {
    const profileResp = await fetchImpl(`${SPOTIFY_API_BASE}/me`, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (profileResp.ok) {
      const profile = (await profileResp.json()) as { id?: string; display_name?: string };
      spotifyUserId = profile.id || profile.display_name || spotifyUserId;
    }
  } catch {
    // Non-fatal fallback
  }

  return {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresInSec: Number(tokenData.expires_in ?? 3600),
    spotifyUserId,
  };
}

export async function getFreshSpotifyAccessToken(
  db: Database.Database,
  venueId: string,
  opts: { nowMs?: number; fetchImpl?: FetchLike } = {}
): Promise<{ accessToken: string; expiresAt: number; spotifyUserId: string } | null> {
  const nowMs = opts.nowMs ?? Date.now();
  const fetchImpl = opts.fetchImpl ?? fetch;

  let creds: StoredSpotifyCredentials | null = null;
  try {
    creds = getSpotifyCredentials(db, venueId);
  } catch {
    return null;
  }
  if (!creds) {
    return null;
  }

  if (creds.expiresAt > nowMs + TOKEN_REFRESH_BUFFER_MS) {
    return {
      accessToken: creds.accessToken,
      expiresAt: creds.expiresAt,
      spotifyUserId: creds.spotifyUserId,
    };
  }

  // Refresh token via Spotify API
  const refreshResp = await fetchImpl(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: buildBasicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: creds.refreshToken,
    }),
  });

  const refreshData = (await refreshResp.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };

  if (!refreshResp.ok || !refreshData.access_token) {
    throw new Error(refreshData.error_description || refreshData.error || 'Failed to refresh Spotify token.');
  }

  const nextExpiresAt = nowMs + Number(refreshData.expires_in ?? 3600) * 1000;
  const nextRefreshToken = refreshData.refresh_token || creds.refreshToken;

  saveSpotifyCredentials(
    db,
    {
      venueId,
      accessToken: refreshData.access_token,
      refreshToken: nextRefreshToken,
      expiresAt: nextExpiresAt,
      spotifyUserId: creds.spotifyUserId,
    },
    nowMs
  );

  return {
    accessToken: refreshData.access_token,
    expiresAt: nextExpiresAt,
    spotifyUserId: creds.spotifyUserId,
  };
}

export interface SpotifyRemotePlaylistSummary {
  spotifyPlaylistId: string;
  name: string;
  trackCount: number;
  ownerName: string;
}

export async function fetchSpotifyUserPlaylists(
  accessToken: string,
  fetchImpl: FetchLike = fetch
): Promise<SpotifyRemotePlaylistSummary[]> {
  const resp = await fetchImpl(`${SPOTIFY_API_BASE}/me/playlists?limit=25`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!resp.ok) {
    throw new Error(`Spotify playlists fetch failed (${resp.status}).`);
  }
  const data = (await resp.json()) as {
    items?: Array<{
      id?: string;
      name?: string;
      tracks?: { total?: number };
      owner?: { display_name?: string };
    }>;
  };

  return (data.items ?? [])
    .filter((item): item is Required<Pick<typeof item, 'id' | 'name'>> & typeof item => Boolean(item?.id && item?.name))
    .map((item) => ({
      spotifyPlaylistId: item.id,
      name: item.name,
      trackCount: Number(item.tracks?.total ?? 0),
      ownerName: item.owner?.display_name ?? 'Venue',
    }));
}

export async function fetchSpotifyPlaylistTracks(
  accessToken: string,
  spotifyPlaylistId: string,
  vibeTag = 'Spotify Curated',
  fetchImpl: FetchLike = fetch
): Promise<{ name: string; tracks: Track[] }> {
  const safeId = encodeURIComponent(spotifyPlaylistId.replace(/^spotify:playlist:/, ''));
  const metaResp = await fetchImpl(`${SPOTIFY_API_BASE}/playlists/${safeId}?fields=name`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!metaResp.ok) {
    throw new Error(`Spotify playlist metadata fetch failed (${metaResp.status}).`);
  }
  const meta = (await metaResp.json()) as { name?: string };

  const tracksResp = await fetchImpl(
    `${SPOTIFY_API_BASE}/playlists/${safeId}/tracks?limit=100&fields=items(track(id,name,duration_ms,explicit,album(name,images),artists(id,name)))`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!tracksResp.ok) {
    throw new Error(`Spotify playlist tracks fetch failed (${tracksResp.status}).`);
  }
  const tracksPayload = (await tracksResp.json()) as {
    items?: Array<{
      track?: {
        id?: string | null;
        name?: string;
        duration_ms?: number;
        explicit?: boolean;
        album?: { name?: string; images?: Array<{ url?: string }> };
        artists?: Array<{ id?: string; name?: string }>;
      } | null;
    }>;
  };

  const tracks: Track[] = [];
  let idx = 0;
  for (const entry of tracksPayload.items ?? []) {
    const t = entry.track;
    if (!t || !t.id || !t.name) continue;
    const primaryArtist = t.artists?.[0];
    const artistNames = (t.artists ?? [])
      .map((a) => a.name)
      .filter(Boolean)
      .join(', ');
    tracks.push({
      spotifyTrackId: t.id,
      title: t.name,
      artist: artistNames || 'Unknown Artist',
      artistId: primaryArtist?.id || `art_${idx}`,
      album: t.album?.name || 'Single',
      albumArtUrl: t.album?.images?.[0]?.url || '',
      accentHue: ACCENT_PALETTE[idx % ACCENT_PALETTE.length],
      durationMs: Math.max(30_000, Number(t.duration_ms ?? 180_000)),
      explicit: Boolean(t.explicit),
      vibeTag,
    });
    idx += 1;
  }

  return {
    name: meta.name || 'Synced Spotify Playlist',
    tracks,
  };
}
