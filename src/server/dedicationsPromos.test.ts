import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import type { ServerEvent } from '../shared/events';
import type { Track } from '../shared/types';
import { fuzzySearchTracks, scoreTrackMatch } from '../shared/fuzzySearch';
import { containsProfanity, validateDedicationMessage } from '../shared/profanity';
import { getActiveLyricIndex, resolveTrackLyrics } from '../shared/lyrics';
import { openGlobalDatabase } from './db/globalDb';
import { DEMO_ADMIN_EMAIL, DEMO_VENUE_SLUG } from './db/seed';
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

async function startDedicationTestServer() {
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

  // Claim admin account
  const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'WePlay' },
    body: JSON.stringify({
      email: DEMO_ADMIN_EMAIL,
      password: 'dedications-password-99',
    }),
  });
  assert.equal(setupRes.status, 201);
  const setCookie = setupRes.headers.get('set-cookie') ?? '';
  const adminCookie = setCookie.split(';')[0] ?? '';
  assert.ok(adminCookie.startsWith('weplay_admin_session='));

  const closeAll = async () => {
    roomManager.closeAll();
    wss.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalDb.close();
  };

  return { baseUrl, wsBaseUrl, adminCookie, closeAll };
}

test('Fuzzy search ranks exact, prefix, artist, vibe, and subsequence matches', () => {
  const sample: Track[] = [
    {
      spotifyTrackId: 'trk_1',
      title: 'Blinding Lights',
      artist: 'The Weeknd',
      artistId: 'art_1',
      album: 'After Hours',
      albumArtUrl: '',
      accentHue: '#E94F37',
      durationMs: 200000,
      explicit: false,
      vibeTag: 'Synth Pop',
    },
    {
      spotifyTrackId: 'trk_2',
      title: 'Kesariya',
      artist: 'Arijit Singh',
      artistId: 'art_2',
      album: 'Brahmastra',
      albumArtUrl: '',
      accentHue: '#068D9D',
      durationMs: 268000,
      explicit: false,
      vibeTag: 'Bollywood Chill',
    },
    {
      spotifyTrackId: 'trk_3',
      title: 'Midnight City',
      artist: 'M83',
      artistId: 'art_3',
      album: 'Hurry Up',
      albumArtUrl: '',
      accentHue: '#87C38F',
      durationMs: 243000,
      explicit: false,
      vibeTag: 'Synth Pop',
    },
  ];

  // Prefix / exact rank
  const blinding = fuzzySearchTracks(sample, 'blinding');
  assert.equal(blinding.length, 1);
  assert.equal(blinding[0].spotifyTrackId, 'trk_1');

  // Subsequence typo-tolerant query ("ksry" -> Kesariya)
  const fuzzy = fuzzySearchTracks(sample, 'ksry');
  assert.equal(fuzzy.length, 1);
  assert.equal(fuzzy[0].spotifyTrackId, 'trk_2');

  // Vibe filtering
  const synthOnly = fuzzySearchTracks(sample, '', 'Synth Pop');
  assert.equal(synthOnly.length, 2);
  assert.ok(scoreTrackMatch(sample[0], 'blinding lights') > scoreTrackMatch(sample[0], 'lights'));
});

test('Profanity filter blocks English & Hinglish slurs and enforces 80-char limit', () => {
  assert.equal(containsProfanity('Happy Birthday Rhea from Table 4!'), false);
  assert.equal(containsProfanity('This song is fucking awesome'), true);
  assert.equal(containsProfanity('Oye chutiya play next track'), true);

  assert.equal(validateDedicationMessage('   ').valid, false);
  assert.equal(validateDedicationMessage('A'.repeat(81)).valid, false);
  assert.equal(validateDedicationMessage('Cheers to Mumbai nights!').valid, true);
});

test('Synced lyrics resolver and active lyric index track song elapsed position', () => {
  const curated = resolveTrackLyrics({
    spotifyTrackId: 'trk_01',
    title: 'Jo Bhi Main',
    artist: 'Mohit Chauhan',
    durationMs: 215000,
  });
  assert.ok(curated.lines.length >= 6);
  assert.equal(getActiveLyricIndex(curated.lines, 0), 0);
  assert.ok(getActiveLyricIndex(curated.lines, 40_000) > 0);

  const fallback = resolveTrackLyrics({
    spotifyTrackId: 'trk_unknown_999',
    title: 'Rooftop Groove',
    artist: 'Indie Collective',
    durationMs: 210000,
  });
  assert.ok(fallback.lines.length >= 4);
  assert.ok(fallback.lines.some((l) => l.text.includes('Rooftop Groove')));
});

test('Paid Dedication quote, profanity guard, admin approve to TV, and reject auto-refund', async () => {
  const { baseUrl, wsBaseUrl, adminCookie, closeAll } = await startDedicationTestServer();

  let guestWs: TestWsClient | null = null;
  let screenWs: TestWsClient | null = null;

  try {
    // Open Table T5
    const openRes = await fetch(`${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/tables/open`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
        Cookie: adminCookie,
      },
      body: JSON.stringify({ tableCode: 'T5' }),
    });
    assert.equal(openRes.status, 201);
    const { pin } = (await openRes.json()) as { pin: string };

    // Join as Guest
    const joinRes = await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/tables/T5/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'WePlay' },
      body: JSON.stringify({ pin }),
    });
    assert.equal(joinRes.status, 200);
    const { guestToken: token } = (await joinRes.json()) as { guestToken: string };

    guestWs = new TestWsClient(
      `${wsBaseUrl}/parties/venue-room/${DEMO_VENUE_SLUG}?role=guest&token=${encodeURIComponent(token)}`
    );
    screenWs = new TestWsClient(`${wsBaseUrl}/parties/venue-room/${DEMO_VENUE_SLUG}?role=screen`);
    await Promise.all([guestWs.waitForOpen(), screenWs.waitForOpen()]);
    await Promise.all([guestWs.waitForEvent('ROOM_SNAPSHOT'), screenWs.waitForEvent('ROOM_SNAPSHOT')]);

    // 1. Request DEDICATION quote
    guestWs.send({ type: 'PRICE_QUOTE_REQUEST', payload: { actionType: 'DEDICATION' } });
    const quote1 = await guestWs.waitForEvent('PRICE_QUOTE_ISSUED');
    assert.equal(quote1.payload.actionType, 'DEDICATION');

    // 2. Profane dedication rejected without consuming bill
    guestWs.send({
      type: 'DEDICATION_SUBMIT',
      payload: {
        quoteId: quote1.payload.quoteId,
        message: 'What a bullshit track',
        acceptTerms: true,
      },
    });
    const profanityErr = await guestWs.waitForEvent('ERROR_TOAST');
    assert.equal(profanityErr.payload.code, 'PROFANITY_DETECTED');

    // 3. Clean dedication succeeds with same quote (was not consumed on profanity rejection)
    guestWs.send({
      type: 'DEDICATION_SUBMIT',
      payload: {
        quoteId: quote1.payload.quoteId,
        message: 'Happy Birthday Maya from Table 5!',
        acceptTerms: true,
      },
    });
    const ledger1 = await guestWs.waitForEvent('LEDGER_UPDATED');
    assert.equal(ledger1.payload.totalSpentPaise, quote1.payload.pricePaise);
    assert.equal(ledger1.payload.entries[0].actionType, 'DEDICATION');

    // Verify Admin overview exposes pendingDedications & openTables.ledgerEntries
    const ovRes1 = await fetch(`${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/overview`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(ovRes1.status, 200);
    const ov1 = (await ovRes1.json()) as {
      pendingDedications: Array<{ id: string; message: string; tableCode: string }>;
      openTables: Array<{ tableCode: string; ledgerEntries?: Array<{ actionType: string }> }>;
    };
    assert.equal(ov1.pendingDedications.length, 1);
    const dedId1 = ov1.pendingDedications[0].id;
    const t5Row = ov1.openTables.find((t) => t.tableCode === 'T5');
    assert.ok(t5Row && (t5Row.ledgerEntries?.length ?? 0) === 1);

    // 4. Admin Approves Dedication -> TV Screen receives DEDICATION_APPROVED live
    const approveRes = await fetch(`${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        command: 'MODERATE_DEDICATION',
        payload: { dedicationId: dedId1, decision: 'APPROVED' },
      }),
    });
    assert.equal(approveRes.status, 200);

    const tvApproved = await screenWs.waitForEvent('DEDICATION_APPROVED');
    assert.equal(tvApproved.payload.id, dedId1);
    assert.equal(tvApproved.payload.tableCode, 'T5');
    assert.equal(tvApproved.payload.message, 'Happy Birthday Maya from Table 5!');

    // 5. Second dedication -> Admin Rejects -> Automatic full refund on table ledger
    guestWs.send({ type: 'PRICE_QUOTE_REQUEST', payload: { actionType: 'DEDICATION' } });
    const quote2 = await guestWs.waitForEvent('PRICE_QUOTE_ISSUED');
    guestWs.send({
      type: 'DEDICATION_SUBMIT',
      payload: {
        quoteId: quote2.payload.quoteId,
        message: 'Second shoutout to test rejection refund',
      },
    });
    const ledger2 = await guestWs.waitForEvent('LEDGER_UPDATED');
    const spentBeforeReject = ledger2.payload.totalSpentPaise;
    assert.equal(spentBeforeReject, quote1.payload.pricePaise + quote2.payload.pricePaise);

    const ovRes2 = await fetch(`${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/overview`, {
      headers: { Cookie: adminCookie },
    });
    const ov2 = (await ovRes2.json()) as { pendingDedications: Array<{ id: string }> };
    assert.equal(ov2.pendingDedications.length, 1);
    const dedId2 = ov2.pendingDedications[0].id;

    const rejectRes = await fetch(`${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        command: 'MODERATE_DEDICATION',
        payload: { dedicationId: dedId2, decision: 'REJECTED' },
      }),
    });
    assert.equal(rejectRes.status, 200);

    const ledgerAfterReject = await guestWs.waitForEvent('LEDGER_UPDATED');
    assert.equal(ledgerAfterReject.payload.totalSpentPaise, quote1.payload.pricePaise);
    const refundedEntry = ledgerAfterReject.payload.entries.find((e) => e.status === 'REFUNDED');
    assert.ok(refundedEntry);
  } finally {
    guestWs?.close();
    screenWs?.close();
    await closeAll();
  }
});

test('Promo Banner CRUD syncs live & Lyrics endpoint returns synced lines', async () => {
  const { baseUrl, adminCookie, closeAll } = await startDedicationTestServer();

  try {
    // Create a new promo banner
    const createRes = await fetch(`${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/promos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        title: 'Midnight Pitchers ₹499',
        subtitle: 'Order before 11:30 PM at any table',
        badgeText: 'LATE NIGHT',
        isActive: true,
      }),
    });
    assert.equal(createRes.status, 201);
    const { promo } = (await createRes.json()) as { promo: { id: string; title: string } };
    assert.equal(promo.title, 'Midnight Pitchers ₹499');

    // Bootstrap immediately reflects the active promo
    const bootRes1 = await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/bootstrap`);
    const boot1 = (await bootRes1.json()) as { promos: Array<{ id: string; title: string }> };
    assert.ok(boot1.promos.some((p) => p.id === promo.id));

    // Pause promo -> no longer active in public bootstrap
    const patchRes = await fetch(
      `${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/promos/${encodeURIComponent(promo.id)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'WePlay',
          Cookie: adminCookie,
        },
        body: JSON.stringify({ isActive: false }),
      }
    );
    assert.equal(patchRes.status, 200);

    const bootRes2 = await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/bootstrap`);
    const boot2 = (await bootRes2.json()) as { promos: Array<{ id: string }> };
    assert.equal(boot2.promos.some((p) => p.id === promo.id), false);

    // Delete promo
    const delRes = await fetch(
      `${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/promos/${encodeURIComponent(promo.id)}`,
      {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'WePlay', Cookie: adminCookie },
      }
    );
    assert.equal(delRes.status, 200);

    // Synced lyrics endpoint
    const lyricsRes = await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/tracks/trk_01/lyrics`);
    assert.equal(lyricsRes.status, 200);
    const lyricsBody = (await lyricsRes.json()) as {
      spotifyTrackId: string;
      lines: Array<{ timeMs: number; text: string }>;
    };
    assert.equal(lyricsBody.spotifyTrackId, 'trk_01');
    assert.ok(lyricsBody.lines.length >= 6);
  } finally {
    await closeAll();
  }
});
