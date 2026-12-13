import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import type { ServerEvent } from '../shared/events';
import type { PlaylistSchedule } from '../shared/types';
import { openGlobalDatabase } from './db/globalDb';
import { DEMO_ADMIN_EMAIL, DEMO_PLAYLIST_NIGHT_ID, DEMO_VENUE_SLUG } from './db/seed';
import { VenueRoomManager } from './durable/VenueRoom';
import { createApiApp } from './createApp';
import { attachVenueWebSocketServer } from './wsServer';
import { encryptSecretToken, decryptSecretToken } from './services/tokenCrypto';
import {
  getLocalTimeParts,
  isScheduleMatchingTime,
  resolveScheduledPlaylist,
} from './services/vibeScheduler';
import {
  createSpotifyOAuthState,
  consumeSpotifyOAuthState,
  saveSpotifyCredentials,
  getFreshSpotifyAccessToken,
  SPOTIFY_CALLBACK_PATH,
} from './services/spotifyService';
import { ALL_SOUNDSCAPE_IDS, resolveTrackAudioProfile } from '../lib/simAudioProfiles';

class TestWsClient {
  public readonly ws: WebSocket;
  private readonly buffer: ServerEvent[] = [];
  private readonly waiters: Array<{
    predicate: (evt: ServerEvent) => boolean;
    resolve: (evt: ServerEvent) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(url: string, headers?: Record<string, string>) {
    this.ws = new WebSocket(url, { headers });
    this.ws.on('message', (raw) => {
      const evt = JSON.parse(raw.toString('utf8')) as ServerEvent;
      for (let i = 0; i < this.waiters.length; i += 1) {
        const w = this.waiters[i];
        if (w.predicate(evt)) {
          clearTimeout(w.timer);
          this.waiters.splice(i, 1);
          w.resolve(evt);
          return;
        }
      }
      this.buffer.push(evt);
    });
  }

  public waitForOpen(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  public waitForEvent<T extends ServerEvent['type']>(
    type: T,
    timeoutMs = 3000
  ): Promise<Extract<ServerEvent, { type: T }>> {
    const idx = this.buffer.findIndex((e) => e.type === type);
    if (idx !== -1) {
      const [found] = this.buffer.splice(idx, 1);
      return Promise.resolve(found as Extract<ServerEvent, { type: T }>);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for WS event ${type}`));
      }, timeoutMs);
      this.waiters.push({
        predicate: (evt) => evt.type === type,
        resolve: (evt) => resolve(evt as Extract<ServerEvent, { type: T }>),
        reject,
        timer,
      });
    });
  }

  public send(payload: unknown): void {
    this.ws.send(JSON.stringify(payload));
  }

  public close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function createHostTestServer(fetchImpl?: typeof fetch) {
  const globalDb = openGlobalDatabase(':memory:');
  const roomManager = new VenueRoomManager(':memory:');
  const app = createApiApp({ globalDb, roomManager, fetchImpl });
  const server = http.createServer(app);
  const wss = attachVenueWebSocketServer(server, { globalDb, roomManager });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${addr.port}`;

  const close = async () => {
    roomManager.closeAll();
    wss.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalDb.close();
  };

  let adminCookie = '';
  try {
    // Claim admin password & get cookie
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
      },
      body: JSON.stringify({
        email: DEMO_ADMIN_EMAIL,
        password: 'HostPlayer-Strong-Password!',
      }),
    });
    assert.equal(setupRes.status, 201);
    const setCookieHeader = setupRes.headers.get('set-cookie') ?? '';
    adminCookie = setCookieHeader.split(';')[0] ?? '';
    assert.ok(adminCookie.startsWith('weplay_admin_session='));
  } catch (err) {
    await close();
    throw err;
  }

  return { globalDb, db: globalDb.db, roomManager, baseUrl, wsBaseUrl, adminCookie, close };
}

test('AES-256-GCM tokenCrypto roundtrip, unique IVs, and tamper rejection', () => {
  const secret = 'BQD_spotify_super_secret_access_token_12345';
  const enc1 = encryptSecretToken(secret);
  const enc2 = encryptSecretToken(secret);

  assert.notEqual(enc1, enc2, 'Random 12-byte IV must produce unique ciphertexts');
  assert.ok(enc1.startsWith('v1:'));
  assert.ok(!enc1.includes(secret), 'Ciphertext must never expose plaintext');
  assert.equal(decryptSecretToken(enc1), secret);
  assert.equal(decryptSecretToken(enc2), secret);

  // Tampering with ciphertext must throw
  const parts = enc1.split(':');
  parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('aa') ? 'bb' : 'aa');
  assert.throws(() => decryptSecretToken(parts.join(':')));
});

test('Time-Based Vibe Autopilot handles daytime and overnight wrap windows in venue timezone', () => {
  const rules: PlaylistSchedule[] = [
    {
      id: 'sched_afternoon',
      venueId: 'v_demo',
      playlistId: 'pl_brew_afternoon',
      dayMask: 127,
      startMinute: 12 * 60, // 12:00
      endMinute: 18 * 60 - 1, // 17:59
      isActive: true,
    },
    {
      id: 'sched_late_night',
      venueId: 'v_demo',
      playlistId: 'pl_brew_friday_night',
      dayMask: 127,
      startMinute: 22 * 60, // 22:00
      endMinute: 2 * 60, // 02:00 next day
      isActive: true,
    },
  ];

  // Daytime window
  assert.equal(isScheduleMatchingTime(rules[0], { dayOfWeek: 3, minuteOfDay: 14 * 60 }), true);
  assert.equal(isScheduleMatchingTime(rules[0], { dayOfWeek: 3, minuteOfDay: 18 * 60 }), false);

  // Overnight wrap window: 23:30 matches same day; 01:15 matches via previous day's bit
  assert.equal(isScheduleMatchingTime(rules[1], { dayOfWeek: 5, minuteOfDay: 23 * 60 + 30 }), true);
  assert.equal(isScheduleMatchingTime(rules[1], { dayOfWeek: 6, minuteOfDay: 1 * 60 + 15 }), true);
  assert.equal(isScheduleMatchingTime(rules[1], { dayOfWeek: 6, minuteOfDay: 3 * 60 }), false);

  // Resolve in Asia/Kolkata (UTC+5:30): 09:00 UTC == 14:30 IST -> Afternoon playlist
  const afternoonUtc = Date.UTC(2026, 6, 15, 9, 0, 0);
  const parts = getLocalTimeParts(afternoonUtc, 'Asia/Kolkata');
  assert.equal(parts.minuteOfDay, 14 * 60 + 30);
  assert.equal(
    resolveScheduledPlaylist(rules, 'Asia/Kolkata', afternoonUtc).matchedSchedule?.playlistId,
    'pl_brew_afternoon'
  );

  // 18:00 UTC == 23:30 IST -> Late night playlist
  const nightUtc = Date.UTC(2026, 6, 15, 18, 0, 0);
  assert.equal(
    resolveScheduledPlaylist(rules, 'Asia/Kolkata', nightUtc).matchedSchedule?.playlistId,
    'pl_brew_friday_night'
  );
});

test('Spotify OAuth state is single-use, browser-bound, stores encrypted tokens, and auto-refreshes', async () => {
  const prevClientId = process.env['SPOTIFY_CLIENT_ID'];
  const prevClientSecret = process.env['SPOTIFY_CLIENT_SECRET'];
  const prevAppUrl = process.env['APP_URL'];
  process.env['SPOTIFY_CLIENT_ID'] = 'test_spotify_client_id';
  process.env['SPOTIFY_CLIENT_SECRET'] = 'test_spotify_client_secret';
  process.env['APP_URL'] = 'https://weplay.example.test';

  let refreshCallCount = 0;
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('accounts.spotify.com/api/token')) {
      refreshCallCount += 1;
      if (refreshCallCount === 1) {
        return new Response(
          JSON.stringify({
            access_token: 'sp_access_initial_secret',
            refresh_token: 'sp_refresh_initial_secret',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          access_token: 'sp_access_refreshed_secret',
          expires_in: 3600,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('api.spotify.com/v1/me')) {
      return new Response(JSON.stringify({ id: 'brewroom_dj' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('Not found', { status: 404 });
  };

  const srv = await createHostTestServer(mockFetch);
  try {
    // 1. State verification rejects wrong nonce (and burns state) and prevents replay
    const stBad = createSpotifyOAuthState({ venueId: 'v1', venueSlug: DEMO_VENUE_SLUG });
    assert.equal(consumeSpotifyOAuthState(stBad.state, 'wrong_nonce'), null);
    assert.equal(consumeSpotifyOAuthState(stBad.state, stBad.nonce), null, 'Failed attempt must burn state');

    const stGood = createSpotifyOAuthState({ venueId: 'v1', venueSlug: DEMO_VENUE_SLUG });
    assert.ok(consumeSpotifyOAuthState(stGood.state, stGood.nonce));
    assert.equal(consumeSpotifyOAuthState(stGood.state, stGood.nonce), null, 'State must be single-use');

    // 2. /api/spotify/connect issues authorize URL + sets SameSite=None nonce cookie
    const connectRes = await fetch(`${srv.baseUrl}/api/spotify/connect`, {
      headers: { Cookie: srv.adminCookie },
    });
    assert.equal(connectRes.status, 200);
    const connectBody = (await connectRes.json()) as { url: string; redirectUri: string };
    assert.ok(connectBody.url.startsWith('https://accounts.spotify.com/authorize?'));
    assert.equal(connectBody.redirectUri, `https://weplay.example.test${SPOTIFY_CALLBACK_PATH}`);

    const oauthCookie = (connectRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    assert.ok(oauthCookie.startsWith('weplay_spotify_oauth_nonce='));
    const parsedUrl = new URL(connectBody.url);
    const stateParam = parsedUrl.searchParams.get('state');
    assert.ok(stateParam);

    // 3. Callback exchanges code, encrypts tokens in SQLite, returns postMessage HTML
    const cbRes = await fetch(
      `${srv.baseUrl}${SPOTIFY_CALLBACK_PATH}?code=auth_code_123&state=${encodeURIComponent(stateParam)}`,
      { headers: { Cookie: oauthCookie } }
    );
    assert.equal(cbRes.status, 200);
    const cbHtml = await cbRes.text();
    assert.ok(cbHtml.includes('OAUTH_AUTH_SUCCESS'));

    // 4. Verify raw DB columns are encrypted (never plaintext!)
    const rawRow = srv.db
      .prepare('SELECT access_token_enc, refresh_token_enc, spotify_user_id FROM spotify_credentials LIMIT 1')
      .get() as { access_token_enc: string; refresh_token_enc: string; spotify_user_id: string };
    assert.ok(rawRow);
    assert.equal(rawRow.spotify_user_id, 'brewroom_dj');
    assert.ok(!rawRow.access_token_enc.includes('sp_access_initial_secret'));
    assert.ok(!rawRow.refresh_token_enc.includes('sp_refresh_initial_secret'));

    // 5. Unauthenticated /api/spotify/token is rejected with 401
    const unauthTokenRes = await fetch(`${srv.baseUrl}/api/spotify/token`);
    assert.equal(unauthTokenRes.status, 401);

    // 6. Force expiry and verify automatic refresh via getFreshSpotifyAccessToken
    const venueRow = srv.db.prepare('SELECT id FROM venues WHERE slug = ?').get(DEMO_VENUE_SLUG) as { id: string };
    saveSpotifyCredentials(srv.db, {
      venueId: venueRow.id,
      accessToken: 'expired_token',
      refreshToken: 'sp_refresh_initial_secret',
      expiresAt: Date.now() - 5000,
      spotifyUserId: 'brewroom_dj',
    });

    const refreshed = await getFreshSpotifyAccessToken(srv.db, venueRow.id, { fetchImpl: mockFetch });
    assert.ok(refreshed);
    assert.equal(refreshed.accessToken, 'sp_access_refreshed_secret');
    assert.ok(refreshed.expiresAt > Date.now());
  } finally {
    await srv.close();
    if (prevClientId === undefined) delete process.env['SPOTIFY_CLIENT_ID'];
    else process.env['SPOTIFY_CLIENT_ID'] = prevClientId;
    if (prevClientSecret === undefined) delete process.env['SPOTIFY_CLIENT_SECRET'];
    else process.env['SPOTIFY_CLIENT_SECRET'] = prevClientSecret;
    if (prevAppUrl === undefined) delete process.env['APP_URL'];
    else process.env['APP_URL'] = prevAppUrl;
  }
});

test('POST /api/venues/:slug/playlists/sync uses chunkedBatchInsert (<=100 params/batch) and updates catalog', async () => {
  const srv = await createHostTestServer();
  try {
    // Build 26 tracks (12 columns each -> 12 * 8 = 96 params per batch, so 4 batches all <= 100 params)
    const tracks = Array.from({ length: 26 }, (_, idx) => ({
      spotifyTrackId: `sp_sync_track_${idx + 1}`,
      title: `Sync Vibe Track ${idx + 1}`,
      artist: `Artist ${idx + 1}`,
      artistId: `art_sync_${idx + 1}`,
      album: 'Synced Vinyl',
      albumArtUrl: '',
      accentHue: '#E94F37',
      durationMs: 185_000,
      explicit: idx === 0,
      bpm: 112,
      vibeTag: 'Synced Curated',
    }));

    const syncRes = await fetch(`${srv.baseUrl}/api/venues/${DEMO_VENUE_SLUG}/playlists/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
        Cookie: srv.adminCookie,
      },
      body: JSON.stringify({
        spotifyPlaylistId: 'sp_pl_mumbai_sundowner',
        name: 'Mumbai Sundowner Set',
        tracks,
        setActive: true,
      }),
    });

    assert.equal(syncRes.status, 201);
    const syncBody = (await syncRes.json()) as {
      ok: boolean;
      playlist: { id: string; trackCount: number };
      chunkedStorage: { totalRows: number; batchCount: number; maxParamsUsedInBatch: number };
    };
    assert.equal(syncBody.ok, true);
    assert.equal(syncBody.playlist.trackCount, 26);
    assert.equal(syncBody.chunkedStorage.totalRows, 26);
    assert.ok(syncBody.chunkedStorage.batchCount >= 4);
    assert.ok(syncBody.chunkedStorage.maxParamsUsedInBatch <= 100);

    // Verify normalized table rows
    const rowCount = (
      srv.db
        .prepare('SELECT COUNT(*) as c FROM curated_playlist_tracks WHERE playlist_id = ?')
        .get(syncBody.playlist.id) as { c: number }
    ).c;
    assert.equal(rowCount, 26);

    // Verify catalog endpoint now serves the newly active synced playlist
    const catRes = await fetch(`${srv.baseUrl}/api/venues/${DEMO_VENUE_SLUG}/catalog`);
    assert.equal(catRes.status, 200);
    const catBody = (await catRes.json()) as { name: string; tracks: Array<{ spotifyTrackId: string }> };
    assert.equal(catBody.name, 'Mumbai Sundowner Set');
    assert.equal(catBody.tracks.length, 26);
  } finally {
    await srv.close();
  }
});

test('Host WS auth, House Auto-Fallback explicit/blocklist enforcement, Watchdog, and Vibe Autopilot alarm', async () => {
  const srv = await createHostTestServer();
  try {
    const room = srv.roomManager.getOrCreate(DEMO_VENUE_SLUG);

    // 1. Unauthenticated role=host WebSocket must be rejected with HTTP 401
    await assert.rejects(async () => {
      const badWs = new WebSocket(`${srv.wsBaseUrl}/parties/venue-room/${DEMO_VENUE_SLUG}?role=host`);
      await new Promise<void>((resolve, reject) => {
        badWs.once('open', () => resolve());
        badWs.once('error', reject);
        badWs.once('unexpected-response', (_req, res) => {
          reject(new Error(`HTTP ${res.statusCode}`));
        });
      });
    }, /401/);

    // 2. Authenticated Admin connects as role=host
    const hostWs = new TestWsClient(`${srv.wsBaseUrl}/parties/venue-room/${DEMO_VENUE_SLUG}?role=host`, {
      Cookie: srv.adminCookie,
    });
    await hostWs.waitForOpen();
    const initialSnap = await hostWs.waitForEvent('ROOM_SNAPSHOT');
    assert.equal(initialSnap.payload.hostPlayback?.connected, true);

    // 3. Sync a small 3-track playlist: #1 explicit, #2 blocklisted artist, #3 clean safe track
    const syncRes = await fetch(`${srv.baseUrl}/api/venues/${DEMO_VENUE_SLUG}/playlists/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
        Cookie: srv.adminCookie,
      },
      body: JSON.stringify({
        spotifyPlaylistId: 'sp_pl_guardrail_test',
        name: 'Guardrail Filter Test',
        setActive: true,
        tracks: [
          {
            spotifyTrackId: 'trk_explicit_1',
            title: 'Explicit Track',
            artist: 'Explicit Artist',
            artistId: 'art_explicit',
            album: 'Test',
            albumArtUrl: '',
            accentHue: '#E94F37',
            durationMs: 120_000,
            explicit: true,
            bpm: 110,
            vibeTag: 'Test',
          },
          {
            spotifyTrackId: 'trk_banned_artist_2',
            title: 'Banned Artist Track',
            artist: 'Blocked Artist',
            artistId: 'art_banned_99',
            album: 'Test',
            albumArtUrl: '',
            accentHue: '#6D9DC5',
            durationMs: 120_000,
            explicit: false,
            bpm: 110,
            vibeTag: 'Test',
          },
          {
            spotifyTrackId: 'trk_clean_safe_3',
            title: 'Clean Safe Track',
            artist: 'Safe Artist',
            artistId: 'art_safe_1',
            album: 'Test',
            albumArtUrl: '',
            accentHue: '#87C38F',
            durationMs: 30_000,
            explicit: false,
            bpm: 100,
            vibeTag: 'Test',
          },
        ],
      }),
    });
    assert.equal(syncRes.status, 201);

    // Disable explicit tracks & ban art_banned_99
    room.adminUpdateConfig({ allowExplicit: false });
    room.addToBlocklist('ARTIST', 'art_banned_99', 'Blocked Artist');

    // 4. Start House Auto-Fallback -> MUST pick trk_clean_safe_3 (skipping explicit & blocked artist)
    const fbResult = room.startFallbackIfIdle();
    assert.equal(fbResult.ok, true);
    if (fbResult.ok) {
      assert.equal(fbResult.data.tier, 'FALLBACK');
      assert.equal(fbResult.data.spotifyTrackId, 'trk_clean_safe_3');
      assert.equal(fbResult.data.tableCode, 'HOUSE');
    }

    const playCmd = await hostWs.waitForEvent('HOST_COMMAND');
    assert.equal(playCmd.payload.action, 'PLAY_URI');
    assert.equal(playCmd.payload.spotifyUri, 'spotify:track:trk_clean_safe_3');

    // 5. Playback Watchdog: simulate time passing past durationMs + 5000ms -> alarm auto-advances!
    const firstNowPlaying = room.buildSnapshotFor({ role: 'screen', sessionId: undefined }).nowPlaying;
    assert.ok(firstNowPlaying?.startedAt);
    const watchdogFuture = firstNowPlaying.startedAt + firstNowPlaying.durationMs + 6000;
    room.runAlarmCheck(watchdogFuture);

    const afterWatchdog = room.buildSnapshotFor({ role: 'screen', sessionId: undefined }).nowPlaying;
    assert.ok(afterWatchdog);
    assert.notEqual(afterWatchdog.id, firstNowPlaying.id, 'Watchdog must auto-advance stalled track');

    // 6. Time-Based Vibe Autopilot alarm: clear default schedules, start on Chill playlist, add 24h schedule for Night playlist and evaluate
    srv.db.prepare('DELETE FROM playlist_schedules').run();
    room.adminSetPlaylist('pl_brew_indie_chill');
    const schedRes = await fetch(`${srv.baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/schedules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
        Cookie: srv.adminCookie,
      },
      body: JSON.stringify({
        playlistId: DEMO_PLAYLIST_NIGHT_ID,
        dayMask: 127,
        startMinute: 0,
        endMinute: 1439,
        isActive: true,
      }),
    });
    assert.equal(schedRes.status, 201);

    const evalRes = await fetch(`${srv.baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/schedules/evaluate`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'WePlay',
        Cookie: srv.adminCookie,
      },
    });
    assert.equal(evalRes.status, 200);
    const evalBody = (await evalRes.json()) as { swapped: boolean; activePlaylistId: string | null };
    assert.equal(evalBody.swapped, true);
    assert.equal(evalBody.activePlaylistId, DEMO_PLAYLIST_NIGHT_ID);
    assert.equal(room.getConfig().activePlaylistId, DEMO_PLAYLIST_NIGHT_ID);

    hostWs.close();
  } finally {
    await srv.close();
  }
});

test('Simulated Venue Audio resolves distinct multi-genre soundscapes, BPMs, motifs, and manual overrides', () => {
  assert.equal(ALL_SOUNDSCAPE_IDS.length, 6);

  const acoustic = resolveTrackAudioProfile({
    spotifyTrackId: 'trk_kasoor',
    title: 'Kasoor',
    artist: 'Prateek Kuhad',
    vibeTag: 'Indie Acoustic',
    bpm: 96,
  });
  assert.equal(acoustic.preset.id, 'indie_acoustic');
  assert.equal(acoustic.bpm, 96);
  assert.equal(acoustic.melodyMotif.length, 16);

  const bollywood = resolveTrackAudioProfile({
    spotifyTrackId: 'trk_kesariya',
    title: 'Kesariya',
    artist: 'Pritam, Arijit Singh',
    vibeTag: 'Bollywood Groove',
    bpm: 112,
  });
  assert.equal(bollywood.preset.id, 'bollywood_groove');

  const house = resolveTrackAudioProfile({
    spotifyTrackId: 'trk_sundowner',
    title: 'Sunset Terrace',
    artist: 'DJ Horizon',
    vibeTag: 'Deep House',
    bpm: 124,
  });
  assert.equal(house.preset.id, 'deep_house');

  // Manual override forces chosen soundscape and clamps BPM cleanly within preset bounds
  const forcedJazz = resolveTrackAudioProfile(
    { spotifyTrackId: 'trk_sundowner', title: 'Sunset Terrace', bpm: 145 },
    'jazz_velvet'
  );
  assert.equal(forcedJazz.preset.id, 'jazz_velvet');
  assert.ok(forcedJazz.bpm <= forcedJazz.preset.maxBpm && forcedJazz.bpm >= forcedJazz.preset.minBpm);

  // Two distinct tracks in the same vibe produce different deterministic motifs
  const acoustic2 = resolveTrackAudioProfile({
    spotifyTrackId: 'trk_baarishein',
    title: 'Baarishein',
    artist: 'Anuv Jain',
    vibeTag: 'Indie Acoustic',
    bpm: 92,
  });
  assert.notDeepEqual(acoustic.melodyMotif, acoustic2.melodyMotif);

  // Regression: high-bit unsigned FNV hashes must always yield valid non-negative chordStartOffset and transposeSemitones
  for (let i = 1; i <= 60; i += 1) {
    const p = resolveTrackAudioProfile({
      spotifyTrackId: `trk_${String(i).padStart(2, '0')}`,
      title: `Track ${i}`,
      artist: `Artist ${i}`,
    });
    assert.ok(
      p.chordStartOffset >= 0 && p.chordStartOffset < p.preset.chords.length,
      `chordStartOffset out of bounds for trk_${i}: ${p.chordStartOffset}`
    );
    assert.ok(
      p.transposeSemitones >= -3 && p.transposeSemitones <= 4,
      `transposeSemitones out of bounds for trk_${i}: ${p.transposeSemitones}`
    );
  }
});

