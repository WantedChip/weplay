import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { openGlobalDatabase } from './db/globalDb';
import { VenueRoomManager } from './durable/VenueRoom';
import { createApiApp } from './createApp';
import { attachVenueWebSocketServer } from './wsServer';
import { DEMO_ADMIN_EMAIL, DEMO_VENUE_SLUG } from './db/seed';
import type { ServerEvent } from '../shared/events';
import { computeSkipVoteThreshold, sortQueueItems, wouldExceedConsecutiveLimit } from './durable/queueRules';

class TestWsClient {
  public readonly ws: WebSocket;
  private readonly queue: ServerEvent[] = [];
  private readonly waiters: Array<(evt: ServerEvent) => void> = [];

  constructor(url: string, headers?: Record<string, string>) {
    this.ws = new WebSocket(url, { headers });
    this.ws.on('message', (data) => {
      const evt = JSON.parse(data.toString('utf8')) as ServerEvent;
      const waiter = this.waiters.shift();
      if (waiter) {
        waiter(evt);
      } else {
        this.queue.push(evt);
      }
    });
  }

  public async waitOpen(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', (err) => reject(err));
    });
  }

  public send(payload: unknown): void {
    this.ws.send(JSON.stringify(payload));
  }

  public async nextEvent<T extends ServerEvent['type']>(
    expectedType?: T,
    timeoutMs = 2000
  ): Promise<Extract<ServerEvent, { type: T }>> {
    const deadline = Date.now() + timeoutMs;

    while (true) {
      const idx = expectedType
        ? this.queue.findIndex((e) => e.type === expectedType)
        : this.queue.length > 0
          ? 0
          : -1;

      if (idx !== -1) {
        const [evt] = this.queue.splice(idx, 1);
        return evt as Extract<ServerEvent, { type: T }>;
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timed out waiting for WebSocket event ${expectedType ?? 'ANY'}`);
      }

      const evt = await new Promise<ServerEvent>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${expectedType ?? 'ANY'}`)), remaining);
        this.waiters.push((incoming) => {
          clearTimeout(timer);
          resolve(incoming);
        });
      });

      if (!expectedType || evt.type === expectedType) {
        return evt as Extract<ServerEvent, { type: T }>;
      }
      // Keep non-matching events in queue if needed later
      this.queue.push(evt);
    }
  }

  public drain(): void {
    this.queue.length = 0;
  }

  public close(): void {
    this.ws.close();
  }
}

async function startRealtimeTestServer() {
  const prevEnv = process.env.WEPLAY_ADMIN_PASSWORD;
  process.env.WEPLAY_ADMIN_PASSWORD = 'realtime-test-password';

  const globalDb = openGlobalDatabase(':memory:');
  const roomManager = new VenueRoomManager(':memory:');
  const app = createApiApp({ globalDb, roomManager });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  const wss = attachVenueWebSocketServer(server, { globalDb, roomManager });
  const port = (server.address() as AddressInfo).port;
  const httpBase = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}/parties/venue-room/${DEMO_VENUE_SLUG}`;

  const loginRes = await fetch(`${httpBase}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: DEMO_ADMIN_EMAIL, password: 'realtime-test-password' }),
  });
  const loginJson = (await loginRes.json()) as { token: string };

  return {
    httpBase,
    wsBase,
    adminToken: loginJson.token,
    roomManager,
    close: async () => {
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      roomManager.closeAll();
      globalDb.close();
      if (prevEnv === undefined) {
        delete process.env.WEPLAY_ADMIN_PASSWORD;
      } else {
        process.env.WEPLAY_ADMIN_PASSWORD = prevEnv;
      }
    },
  };
}

test('Pure queue rules: sorting, skip threshold, and consecutive table limit', () => {
  assert.equal(computeSkipVoteThreshold(1), 3);
  assert.equal(computeSkipVoteThreshold(5), 3);
  assert.equal(computeSkipVoteThreshold(10), 4);

  const items = [
    {
      id: 'std_1',
      spotifyTrackId: 'trk_01',
      title: 'A',
      artist: 'X',
      albumArtUrl: '',
      durationMs: 180000,
      addedBySessionId: 's1',
      tableCode: 'T1',
      tier: 'STANDARD' as const,
      bidPaise: 0,
      upvotes: 1,
      status: 'QUEUED' as const,
      startedAt: null,
      createdAt: 100,
    },
    {
      id: 'std_2',
      spotifyTrackId: 'trk_02',
      title: 'B',
      artist: 'Y',
      albumArtUrl: '',
      durationMs: 180000,
      addedBySessionId: 's2',
      tableCode: 'T2',
      tier: 'STANDARD' as const,
      bidPaise: 0,
      upvotes: 3,
      status: 'QUEUED' as const,
      startedAt: null,
      createdAt: 200,
    },
    {
      id: 'pri_1',
      spotifyTrackId: 'trk_03',
      title: 'C',
      artist: 'Z',
      albumArtUrl: '',
      durationMs: 180000,
      addedBySessionId: 's3',
      tableCode: 'T3',
      tier: 'PRIORITY' as const,
      bidPaise: 2900,
      upvotes: 0,
      status: 'QUEUED' as const,
      startedAt: null,
      createdAt: 300,
    },
  ];

  const sorted = sortQueueItems(items);
  assert.deepEqual(
    sorted.map((i) => i.id),
    ['pri_1', 'std_2', 'std_1']
  );

  assert.equal(wouldExceedConsecutiveLimit(items[0], [items[0]], 'T1', 2), true);
  assert.equal(wouldExceedConsecutiveLimit(items[0], [items[1]], 'T1', 2), false);
});

test('Real-Time Queue: PIN sessions, shared table quota anti-bypass, upvotes, Democracy Skip, and Admin Nuke', async () => {
  const ctx = await startRealtimeTestServer();
  const clients: TestWsClient[] = [];

  try {
    // 1. Admin opens 3 tables: T1, T2, T3
    const openTable = async (tableCode: string) => {
      const res = await fetch(`${ctx.httpBase}/api/admin/venues/${DEMO_VENUE_SLUG}/tables/open`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.adminToken}`,
        },
        body: JSON.stringify({ tableCode }),
      });
      assert.equal(res.status, 201);
      return (await res.json()) as { session: { id: string; tableCode: string }; pin: string };
    };

    const t1 = await openTable('T1');
    const t2 = await openTable('T2');
    const t3 = await openTable('T3');

    // Wrong PIN must be rejected with 401
    const badJoin = await fetch(`${ctx.httpBase}/api/venues/${DEMO_VENUE_SLUG}/tables/T1/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: t1.pin === '0000' ? '9999' : '0000' }),
    });
    assert.equal(badJoin.status, 401);

    // Join T1 (two separate connections simulating 2 phones / Incognito tab at the same table!), T2, T3
    const joinTable = async (tableCode: string, pin: string) => {
      const res = await fetch(`${ctx.httpBase}/api/venues/${DEMO_VENUE_SLUG}/tables/${tableCode}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      assert.equal(res.status, 200);
      return (await res.json()) as { session: { id: string }; guestToken: string };
    };

    const t1JoinA = await joinTable('T1', t1.pin);
    const t1JoinB = await joinTable('T1', t1.pin); // Incognito second browser at T1
    assert.equal(t1JoinA.session.id, t1JoinB.session.id);

    const t2Join = await joinTable('T2', t2.pin);
    const t3Join = await joinTable('T3', t3.pin);

    // Connect Admin + Guests via WebSocket
    const adminWs = new TestWsClient(`${ctx.wsBase}?role=admin&token=${encodeURIComponent(ctx.adminToken)}`);
    const t1WsA = new TestWsClient(`${ctx.wsBase}?role=guest&token=${encodeURIComponent(t1JoinA.guestToken)}`);
    const t1WsB = new TestWsClient(`${ctx.wsBase}?role=guest&token=${encodeURIComponent(t1JoinB.guestToken)}`);
    const t2Ws = new TestWsClient(`${ctx.wsBase}?role=guest&token=${encodeURIComponent(t2Join.guestToken)}`);
    const t3Ws = new TestWsClient(`${ctx.wsBase}?role=guest&token=${encodeURIComponent(t3Join.guestToken)}`);
    clients.push(adminWs, t1WsA, t1WsB, t2Ws, t3Ws);

    await Promise.all(clients.map((c) => c.waitOpen()));
    const snapA = await t1WsA.nextEvent('ROOM_SNAPSHOT');
    assert.equal(snapA.payload.sessionState?.tableCode, 'T1');
    await Promise.all([
      adminWs.nextEvent('ROOM_SNAPSHOT'),
      t1WsB.nextEvent('ROOM_SNAPSHOT'),
      t2Ws.nextEvent('ROOM_SNAPSHOT'),
      t3Ws.nextEvent('ROOM_SNAPSHOT'),
    ]);

    // 2. Concurrent Incognito bypass test: T1 Device A & T1 Device B fire QUEUE_ADD_FREE simultaneously
    t1WsA.send({ type: 'QUEUE_ADD_FREE', payload: { spotifyTrackId: 'trk_01' } });
    t1WsB.send({ type: 'QUEUE_ADD_FREE', payload: { spotifyTrackId: 'trk_02' } });

    // One succeeds (becomes nowPlaying), the second MUST receive COOLDOWN_ACTIVE error toast!
    const [queueUpdateA, errOrSnap] = await Promise.all([
      t2Ws.nextEvent('QUEUE_UPDATED'),
      Promise.race([
        t1WsA.nextEvent('ERROR_TOAST'),
        t1WsB.nextEvent('ERROR_TOAST'),
      ]),
    ]);
    assert.ok(queueUpdateA.payload.nowPlaying !== null);
    assert.equal(queueUpdateA.payload.queue.length, 0);
    assert.equal(errOrSnap.payload.code, 'COOLDOWN_ACTIVE');

    // 3. Explicit track guardrail check (trk_23 'Redbone' is explicit: true)
    t2Ws.send({ type: 'QUEUE_ADD_FREE', payload: { spotifyTrackId: 'trk_23' } });
    const explicitErr = await t2Ws.nextEvent('ERROR_TOAST');
    assert.equal(explicitErr.payload.code, 'TRACK_EXPLICIT_BLOCKED');

    // 4. T2 queues trk_04 and T3 queues trk_05 -> both appear in STANDARD lane
    t2Ws.send({ type: 'QUEUE_ADD_FREE', payload: { spotifyTrackId: 'trk_04' } });
    await t2Ws.nextEvent('QUEUE_UPDATED');

    t3Ws.send({ type: 'QUEUE_ADD_FREE', payload: { spotifyTrackId: 'trk_05' } });
    const afterT3 = await t2Ws.nextEvent('QUEUE_UPDATED');
    assert.equal(afterT3.payload.queue.length, 2);
    assert.equal(afterT3.payload.queue[0].spotifyTrackId, 'trk_04');
    assert.equal(afterT3.payload.queue[1].spotifyTrackId, 'trk_05');

    // 5. Upvote reordering: T1 upvotes trk_05 -> trk_05 jumps to position #0 in queue!
    const trk05ItemId = afterT3.payload.queue[1].id;
    t1WsA.send({ type: 'QUEUE_UPVOTE', payload: { queueItemId: trk05ItemId } });
    const reordered = await t2Ws.nextEvent('QUEUE_UPDATED');
    assert.equal(reordered.payload.queue[0].spotifyTrackId, 'trk_05');
    assert.equal(reordered.payload.queue[0].upvotes, 1);

    // 6. Democracy Skip: 3 distinct tables (T1, T2, T3) vote to skip active track -> auto advances to trk_05!
    const playingId = reordered.payload.nowPlaying!.id;
    t2Ws.send({ type: 'VOTE_SKIP_CURRENT', payload: { queueItemId: playingId } });
    const skip1 = await t2Ws.nextEvent('QUEUE_UPDATED');
    assert.equal(skip1.payload.skipVoteCount, 1);

    t1WsA.send({ type: 'VOTE_SKIP_CURRENT', payload: { queueItemId: playingId } });
    const skip2 = await t2Ws.nextEvent('QUEUE_UPDATED');
    assert.equal(skip2.payload.skipVoteCount, 2);

    t3Ws.send({ type: 'VOTE_SKIP_CURRENT', payload: { queueItemId: playingId } });
    const skipped = await t2Ws.nextEvent('QUEUE_UPDATED');
    assert.equal(skipped.payload.nowPlaying?.spotifyTrackId, 'trk_05');
    assert.equal(skipped.payload.skipVoteCount, 0);

    // 7. Admin NUKE_TRACK with banTrack: true removes trk_05 immediately and promotes trk_04
    const trk05PlayingId = skipped.payload.nowPlaying!.id;
    adminWs.send({
      type: 'ADMIN_COMMAND',
      payload: { command: 'NUKE_TRACK', payload: { queueItemId: trk05PlayingId, banTrack: true } },
    });
    const afterNuke = await t2Ws.nextEvent('QUEUE_UPDATED');
    assert.equal(afterNuke.payload.nowPlaying?.spotifyTrackId, 'trk_04');
    assert.equal(afterNuke.payload.queue.length, 0);

    // Verify banned track cannot be added even after cooldown via direct VenueRoom check
    const room = ctx.roomManager.getOrCreate(DEMO_VENUE_SLUG);
    const bannedRes = room.queueAddFree(t2Join.session.id, 'trk_05', Date.now() + 20 * 60_000);
    assert.equal(bannedRes.ok, false);
    if (!bannedRes.ok) {
      assert.equal(bannedRes.code, 'TRACK_BLOCKLISTED');
    }

    // 8. Admin TOGGLE_FREEZE blocks free adds with QUEUE_FROZEN
    t2Ws.drain();
    adminWs.send({
      type: 'ADMIN_COMMAND',
      payload: { command: 'TOGGLE_FREEZE', payload: { frozen: true } },
    });
    const frozenSnap = await t2Ws.nextEvent('ROOM_SNAPSHOT');
    assert.equal(frozenSnap.payload.config.queueFrozen, true);

    t2Ws.send({ type: 'QUEUE_ADD_FREE', payload: { spotifyTrackId: 'trk_06' } });
    const frozenErr = await t2Ws.nextEvent('ERROR_TOAST');
    assert.equal(frozenErr.payload.code, 'QUEUE_FROZEN');
  } finally {
    for (const c of clients) {
      c.close();
    }
    await ctx.close();
  }
});
