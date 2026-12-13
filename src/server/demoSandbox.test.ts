import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import type { ServerEvent } from '../shared/events';
import type { QueueItem, TableSession, Track } from '../shared/types';
import { buildVibeCardSummary, formatVibeDateLabel, type VibeCardData } from '../shared/vibeCard';
import {
  DEMO_SANDBOX_TABLES,
  pickBotSession,
  pickBotTrack,
  pickNextBotAction,
} from './durable/DemoBotEngine';
import { openGlobalDatabase } from './db/globalDb';
import { DEMO_VENUE_SLUG, SANDBOX_VENUE_SLUG } from './db/seed';
import { VenueRoomManager } from './durable/VenueRoom';
import { createApiApp } from './createApp';
import { attachVenueWebSocketServer } from './wsServer';

class TestWsClient {
  public readonly ws: WebSocket;
  private readonly buffer: ServerEvent[] = [];
  private readonly waiters: Array<{
    predicate: (evt: ServerEvent) => boolean;
    resolve: (evt: ServerEvent) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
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

  public close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function startDemoSandboxServer() {
  const globalDb = openGlobalDatabase(':memory:');
  const roomManager = new VenueRoomManager(':memory:');
  const app = createApiApp({ globalDb, roomManager });
  const server = http.createServer(app);
  const wss = attachVenueWebSocketServer(server, { globalDb, roomManager });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBaseUrl = `ws://127.0.0.1:${port}`;

  const closeAll = async () => {
    roomManager.closeAll();
    wss.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalDb.close();
  };

  return { baseUrl, wsBaseUrl, globalDb, roomManager, closeAll };
}

function makeTrack(overrides: Partial<Track> & { spotifyTrackId: string; title: string }): Track {
  return {
    spotifyTrackId: overrides.spotifyTrackId,
    title: overrides.title,
    artist: overrides.artist ?? 'Test Artist',
    artistId: overrides.artistId ?? 'artist_test',
    album: overrides.album ?? 'Test Album',
    albumArtUrl: overrides.albumArtUrl ?? '',
    durationMs: overrides.durationMs ?? 210_000,
    explicit: overrides.explicit ?? false,
    vibeTag: overrides.vibeTag ?? 'Indie Pop',
    accentHue: overrides.accentHue ?? '#068D9D',
  };
}

function makeQueueItem(
  overrides: Partial<QueueItem> & { id: string; spotifyTrackId: string; title: string }
): QueueItem {
  return {
    id: overrides.id,
    spotifyTrackId: overrides.spotifyTrackId,
    title: overrides.title,
    artist: overrides.artist ?? 'Test Artist',
    albumArtUrl: overrides.albumArtUrl ?? '',
    durationMs: overrides.durationMs ?? 200_000,
    addedBySessionId: overrides.addedBySessionId ?? 'sess_t1',
    tableCode: overrides.tableCode ?? 'T1',
    tier: overrides.tier ?? 'STANDARD',
    bidPaise: overrides.bidPaise ?? 0,
    upvotes: overrides.upvotes ?? 0,
    status: overrides.status ?? 'PLAYED',
    createdAt: overrides.createdAt ?? 1_700_000_000_000,
    startedAt: overrides.startedAt ?? null,
  };
}

// --- Pure Unit Tests: Vibe Card Summary Builder ---

test('buildVibeCardSummary deduplicates tracks, excludes NUKED, ranks priority/upvotes, and pads from clean catalog', () => {
  const catalog: Track[] = [
    makeTrack({ spotifyTrackId: 'trk_1', title: 'Track One', vibeTag: 'Bollywood', accentHue: '#E94F37' }),
    makeTrack({ spotifyTrackId: 'trk_2', title: 'Track Two', vibeTag: 'Bollywood', accentHue: '#068D9D' }),
    makeTrack({ spotifyTrackId: 'trk_3', title: 'Explicit Cut', vibeTag: 'Hip-Hop', explicit: true }),
    makeTrack({ spotifyTrackId: 'trk_4', title: 'Clean House Cut', vibeTag: 'Deep House', accentHue: '#87C38F' }),
    makeTrack({ spotifyTrackId: 'trk_5', title: 'Indie Sunset', vibeTag: 'Indie', accentHue: '#6D9DC5' }),
    makeTrack({ spotifyTrackId: 'trk_6', title: 'Late Night Groove', vibeTag: 'Bollywood', accentHue: '#B26E63' }),
  ];

  const history: QueueItem[] = [
    makeQueueItem({ id: 'q1', spotifyTrackId: 'trk_1', title: 'Track One', tier: 'STANDARD', upvotes: 1, createdAt: 100 }),
    // Duplicate of trk_1 with higher PRIORITY bid should win dedup
    makeQueueItem({ id: 'q2', spotifyTrackId: 'trk_1', title: 'Track One', tier: 'PRIORITY', bidPaise: 4900, tableCode: 'T4', createdAt: 200 }),
    // NUKED item must be completely excluded
    makeQueueItem({ id: 'q3', spotifyTrackId: 'trk_2', title: 'Track Two', tier: 'PRIORITY', bidPaise: 9900, status: 'NUKED', createdAt: 300 }),
    makeQueueItem({ id: 'q4', spotifyTrackId: 'trk_4', title: 'Clean House Cut', tier: 'STANDARD', upvotes: 5, tableCode: 'T2', createdAt: 150 }),
  ];

  const summary = buildVibeCardSummary({
    venueSlug: 'demo-lounge',
    venueName: 'WePlay Rush Lounge',
    venueCity: 'Indiranagar, Bengaluru',
    tableCode: 'T1',
    historyItems: history,
    catalogTracks: catalog,
    totalSpentPaise: 14700,
    peakTickerPaise: 5900,
    nowMs: Date.UTC(2026, 11, 12, 18, 0, 0),
  });

  assert.equal(summary.headline, 'Table T1 Owned the Aux');
  assert.equal(summary.totalTracksPlayed, 3); // 4 minus 1 NUKED
  assert.equal(summary.totalSpentPaise, 14700);
  assert.equal(summary.peakTickerPaise, 5900);
  assert.equal(summary.topTracks.length, 5);
  assert.equal(summary.topTracks[0].spotifyTrackId, 'trk_1');
  assert.equal(summary.topTracks[0].tier, 'PRIORITY');
  assert.equal(summary.topTracks[0].bidPaise, 4900);
  assert.equal(summary.topTracks[1].spotifyTrackId, 'trk_4');
  // Explicit track trk_3 must not be picked as fallback
  assert.equal(
    summary.topTracks.some((t) => t.spotifyTrackId === 'trk_3'),
    false
  );
  // Dominant vibe across top 5 should be Bollywood (trk_1, trk_2 fallback, trk_6 fallback)
  assert.equal(summary.dominantVibe, 'Bollywood');
  assert.ok(formatVibeDateLabel(Date.UTC(2026, 11, 12)).length > 4);
});

// --- Pure Unit Tests: DemoBotEngine ---

test('DemoBotEngine selects balanced actions, skips explicit/active tracks, and prefers rival tables over T1', () => {
  // Low queue forces growth
  assert.equal(
    pickNextBotAction({
      tickIndex: 0,
      queueLength: 1,
      standardItemsCount: 0,
      hasPriorityLeader: false,
      pendingDedicationsCount: 0,
      openBotTableCount: 3,
    }),
    'PRIORITY_BID'
  );
  assert.equal(
    pickNextBotAction({
      tickIndex: 1,
      queueLength: 2,
      standardItemsCount: 1,
      hasPriorityLeader: true,
      pendingDedicationsCount: 0,
      openBotTableCount: 3,
    }),
    'QUEUE_STANDARD'
  );
  // Normal rush hour rotation triggers AUX_OUTBID on slot 2 and DEDICATION on slot 5
  assert.equal(
    pickNextBotAction({
      tickIndex: 2,
      queueLength: 5,
      standardItemsCount: 3,
      hasPriorityLeader: true,
      pendingDedicationsCount: 0,
      openBotTableCount: 3,
    }),
    'AUX_OUTBID'
  );
  assert.equal(
    pickNextBotAction({
      tickIndex: 5,
      queueLength: 5,
      standardItemsCount: 3,
      hasPriorityLeader: true,
      pendingDedicationsCount: 0,
      openBotTableCount: 3,
    }),
    'DEDICATION'
  );
  // Caps pending dedications at 2
  assert.equal(
    pickNextBotAction({
      tickIndex: 5,
      queueLength: 5,
      standardItemsCount: 3,
      hasPriorityLeader: true,
      pendingDedicationsCount: 2,
      openBotTableCount: 3,
    }),
    'REACTION'
  );

  // Track picker excludes explicit and currently playing/queued tracks
  const catalog: Track[] = [
    makeTrack({ spotifyTrackId: 'now', title: 'Now' }),
    makeTrack({ spotifyTrackId: 'queued', title: 'Queued' }),
    makeTrack({ spotifyTrackId: 'exp', title: 'Explicit', explicit: true }),
    makeTrack({ spotifyTrackId: 'clean', title: 'Clean Pick' }),
  ];
  const picked = pickBotTrack(
    catalog,
    makeQueueItem({ id: 'np', spotifyTrackId: 'now', title: 'Now', status: 'PLAYING' }),
    [makeQueueItem({ id: 'q1', spotifyTrackId: 'queued', title: 'Queued', status: 'QUEUED' })],
    7
  );
  assert.equal(picked?.spotifyTrackId, 'clean');

  // Session picker prefers rival bot tables over T1
  const sessions: TableSession[] = DEMO_SANDBOX_TABLES.map((t, i) => ({
    id: `sess_${t.tableCode}`,
    tableCode: t.tableCode,
    status: 'OPEN',
    termsAcceptedAt: 1000,
    freeAddsUsed: 0,
    lastFreeAddAt: null,
    windowResetAt: 1000 + 3600_000,
    totalSpentPaise: i * 1900,
    openedAt: 1000 + i,
  }));
  for (let seed = 0; seed < 12; seed += 1) {
    const bot = pickBotSession(sessions, seed);
    assert.ok(bot);
    assert.notEqual(bot.tableCode, 'T1');
  }
});

// --- Full Integration Tests: Isolated Demo Sandbox, Bots, Admin Commands, Reset & Vibe Card APIs ---

test('Demo Sandbox bootstrap, live WS sync, Rush Hour bot actions, Admin commands, Vibe Card & Reset stay isolated from the-brew-room', async () => {
  const { baseUrl, wsBaseUrl, roomManager, closeAll } = await startDemoSandboxServer();

  try {
    // 1. Bootstrap isolated demo-lounge sandbox
    const bootRes = await fetch(`${baseUrl}/api/demo/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(bootRes.status, 200);
    const boot = (await bootRes.json()) as {
      venueSlug: string;
      guestSession: { id: string; tableCode: string };
      guestToken: string;
      tables: Array<{ id: string; tableCode: string; pin: string }>;
      tracks: Track[];
    };

    assert.equal(boot.venueSlug, SANDBOX_VENUE_SLUG);
    assert.equal(boot.guestSession.tableCode, 'T1');
    assert.ok(boot.guestToken.length > 20);
    assert.equal(boot.tables.length, 4);
    assert.deepEqual(
      boot.tables.map((t) => t.tableCode).sort(),
      ['T1', 'T2', 'T4', 'T7']
    );
    assert.ok(boot.tracks.length >= 20);

    // Verify the-brew-room remains untouched (zero open tables seeded by demo bootstrap)
    const prodTablesRes = await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/tables`);
    assert.equal(prodTablesRes.status, 200);
    const prodTablesBody = (await prodTablesRes.json()) as { tables: unknown[] };
    assert.equal(prodTablesBody.tables.length, 0);

    // 2. Connect single sandbox WebSocket as T1 guest — verify it receives full 3-pane state (tables + pending dedications)
    const ws = new TestWsClient(
      `${wsBaseUrl}/parties/venue-room/${SANDBOX_VENUE_SLUG}?role=guest&token=${encodeURIComponent(boot.guestToken)}`
    );
    await ws.waitForOpen();
    const snapshotEvt = await ws.waitForEvent('ROOM_SNAPSHOT');
    const snapshot = snapshotEvt.payload;

    assert.ok(snapshot.nowPlaying, 'Sandbox should boot with a live Now Playing track');
    assert.ok(snapshot.queue.length >= 3, 'Sandbox should boot with populated queue');
    assert.equal(snapshot.allOpenTables?.length, 4, 'Sandbox snapshot includes all 4 open tables for Admin pane');
    assert.ok(
      (snapshot.pendingDedications?.length ?? 0) >= 1,
      'Sandbox boots with a pending dedication ready for 1-tap moderation'
    );

    const firstPendingId = snapshot.pendingDedications![0].id;

    // 3. Approve pending dedication via /api/demo/command -> verify live DEDICATION_APPROVED broadcast
    const modRes = await fetch(`${baseUrl}/api/demo/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        command: 'MODERATE_DEDICATION',
        payload: { dedicationId: firstPendingId, decision: 'APPROVED' },
      }),
    });
    assert.equal(modRes.status, 200);
    const dedEvt = await ws.waitForEvent('DEDICATION_APPROVED');
    assert.equal(dedEvt.payload.id, firstPendingId);
    assert.ok(dedEvt.payload.message.length > 0);

    // 4. Trigger forced AUX_OUTBID bot action -> verify AUX_WAR_ALERT & ticker bump
    const auxRes = await fetch(`${baseUrl}/api/demo/bots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ triggerAction: 'AUX_OUTBID' }),
    });
    assert.equal(auxRes.status, 200);
    const auxBody = (await auxRes.json()) as { ok: boolean; tick: { action: string; ok: boolean } };
    assert.equal(auxBody.ok, true);
    assert.equal(auxBody.tick.ok, true);
    const auxEvt = await ws.waitForEvent('AUX_WAR_ALERT');
    assert.ok(auxEvt.payload.bidPaise >= 2900);
    const outbidTick = await ws.waitForEvent('TICKER_UPDATED');
    assert.equal(outbidTick.payload.reason, 'OUTBID');

    // 5. Trigger Market Crash via /api/demo/command -> verify TICKER_UPDATED with ₹15 crash
    const crashRes = await fetch(`${baseUrl}/api/demo/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'TRIGGER_CRASH', payload: { durationMs: 60_000 } }),
    });
    assert.equal(crashRes.status, 200);
    const crashEvt = await ws.waitForEvent('TICKER_UPDATED');
    assert.equal(crashEvt.payload.reason, 'CRASH');
    assert.ok(crashEvt.payload.crashUntil && crashEvt.payload.crashUntil > Date.now());
    assert.equal(crashEvt.payload.pricePaise, 1500);

    // 6. Toggle Rush Hour bots on & off cleanly
    const botsOnRes = await fetch(`${baseUrl}/api/demo/bots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(botsOnRes.status, 200);
    const botsOn = (await botsOnRes.json()) as { demoBotsEnabled: boolean };
    assert.equal(botsOn.demoBotsEnabled, true);

    const botsOffRes = await fetch(`${baseUrl}/api/demo/bots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(botsOffRes.status, 200);
    const botsOff = (await botsOffRes.json()) as { demoBotsEnabled: boolean };
    assert.equal(botsOff.demoBotsEnabled, false);

    // 7. Fetch Vibe Card summary for both session-scoped demo-lounge and venue-wide the-brew-room
    const sessionCardRes = await fetch(
      `${baseUrl}/api/venues/${SANDBOX_VENUE_SLUG}/sessions/${boot.guestSession.id}/vibe-card`
    );
    assert.equal(sessionCardRes.status, 200);
    const sessionCardBody = (await sessionCardRes.json()) as { card: VibeCardData };
    assert.equal(sessionCardBody.card.venueSlug, SANDBOX_VENUE_SLUG);
    assert.equal(sessionCardBody.card.tableCode, 'T1');
    assert.equal(sessionCardBody.card.topTracks.length, 5);

    const venueCardRes = await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/vibe-card`);
    assert.equal(venueCardRes.status, 200);
    const venueCardBody = (await venueCardRes.json()) as { card: VibeCardData };
    assert.equal(venueCardBody.card.venueSlug, DEMO_VENUE_SLUG);
    assert.equal(venueCardBody.card.tableCode, null);
    assert.equal(venueCardBody.card.topTracks.length, 5);

    // 8. Reset Demo Sandbox -> verify clean floor recovery
    const resetRes = await fetch(`${baseUrl}/api/demo/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(resetRes.status, 200);
    const resetBody = (await resetRes.json()) as {
      ok: boolean;
      tables: Array<{ tableCode: string }>;
      config: { demoBotsEnabled: boolean; queueFrozen: boolean };
    };
    assert.equal(resetBody.ok, true);
    assert.equal(resetBody.tables.length, 4);
    assert.equal(resetBody.config.demoBotsEnabled, false);
    assert.equal(resetBody.config.queueFrozen, false);

    // Sanity check room manager ticker returned cleanly after reset
    const sandboxRoom = roomManager.getOrCreate(SANDBOX_VENUE_SLUG);
    assert.equal(sandboxRoom.getHealth().crashUntil, null);

    ws.close();
  } finally {
    await closeAll();
  }
});
