import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import type { ServerEvent } from '../shared/events';
import { openGlobalDatabase } from './db/globalDb';
import { DEMO_ADMIN_EMAIL, DEMO_VENUE_SLUG } from './db/seed';
import { VenueRoomManager } from './durable/VenueRoom';
import { createApiApp } from './createApp';
import { attachVenueWebSocketServer } from './wsServer';
import { escapeCsvCell, formatArchivedLedgerCsv } from './reports/csv';

class TestWsClient {
  public readonly ws: WebSocket;
  private readonly buffer: ServerEvent[] = [];
  private readonly waiters: Array<{
    predicate: (evt: ServerEvent) => boolean;
    resolve: (evt: ServerEvent) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  public closeCode: number | null = null;
  private closeResolvers: Array<(code: number) => void> = [];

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
    this.ws.on('close', (code) => {
      this.closeCode = code;
      for (const resolve of this.closeResolvers) {
        resolve(code);
      }
      this.closeResolvers = [];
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

  public waitForClose(timeoutMs = 3000): Promise<number> {
    if (this.closeCode !== null) return Promise.resolve(this.closeCode);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WS close')), timeoutMs);
      this.closeResolvers.push((code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
  }

  public drain(): void {
    this.buffer.length = 0;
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

async function startTestServer() {
  const globalDb = openGlobalDatabase(':memory:');
  const roomManager = new VenueRoomManager(':memory:');
  const app = createApiApp({ globalDb, roomManager });
  const server = http.createServer(app);
  attachVenueWebSocketServer(server, { globalDb, roomManager });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${address.port}`;

  const cleanup = async () => {
    roomManager.closeAll();
    globalDb.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { baseUrl, wsBaseUrl, globalDb, roomManager, cleanup };
}

test('CSV formatter escapes commas/quotes and neutralizes spreadsheet formula prefixes', () => {
  assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(escapeCsvCell('+1+2'), "'+1+2");
  assert.equal(escapeCsvCell('-SUM(A1:A2)'), "'-SUM(A1:A2)");
  assert.equal(escapeCsvCell('@evil'), "'@evil");
  assert.equal(escapeCsvCell('Plain, Title'), '"Plain, Title"');

  const csv = formatArchivedLedgerCsv([
    {
      entryId: 'led_1',
      sessionId: 'sess_1',
      tableCode: 'T1',
      actionType: 'PRIORITY_SKIP',
      description: 'Priority Play: Kho Gaye Hum Kahan — Jasleen Royal',
      amountPaise: 1900,
      status: 'CHARGED',
      paymentMode: 'TABLE_BILL',
      createdAt: 1_700_000_000_000,
      settledAt: 1_700_000_600_000,
    },
  ]);

  assert.ok(csv.startsWith('entry_id,session_id,table_code,action_type,description,amount_paise,amount_inr,status,payment_mode,created_at_iso,settled_at_iso'));
  assert.ok(csv.includes('led_1,sess_1,T1,PRIORITY_SKIP'));
  assert.ok(csv.includes(',1900,19.00,CHARGED,TABLE_BILL,'));
});

test('Price Lock 30s guarantee, T&C consent, spend cap, idle decay, and Market Crash recovery', async () => {
  const { roomManager, cleanup } = await startTestServer();
  try {
    const room = roomManager.getOrCreate(DEMO_VENUE_SLUG);
    const t1 = room.openTable('T1', '1111');
    const t2 = room.openTable('T2', '2222');
    assert.ok(t1.ok && t2.ok);

    const now = 1_700_000_000_000;

    // Both T1 and T2 request a quote while ticker is at floor ₹19 (1900 paise)
    const quoteT1 = room.requestPriceQuote(t1.data.session.id, 'PRIORITY_SKIP', undefined, now);
    const quoteT2 = room.requestPriceQuote(t2.data.session.id, 'PRIORITY_SKIP', undefined, now);
    assert.ok(quoteT1.ok && quoteT2.ok);
    assert.equal(quoteT1.data.pricePaise, 1900);
    assert.equal(quoteT2.data.pricePaise, 1900);

    // First paid action without T&C acceptance must fail with TERMS_NOT_ACCEPTED
    const missingTerms = room.queueAddPriority(t2.data.session.id, quoteT2.data.quoteId, 'trk_01', false, now + 1000);
    assert.equal(missingTerms.ok, false);
    if (!missingTerms.ok) {
      assert.equal(missingTerms.code, 'TERMS_NOT_ACCEPTED');
    }

    // T2 confirms with acceptTerms=true -> billed ₹19 and spikes ticker to ₹24 (2400 paise)
    const confirmT2 = room.queueAddPriority(t2.data.session.id, quoteT2.data.quoteId, 'trk_01', true, now + 2000);
    assert.ok(confirmT2.ok);
    assert.equal(confirmT2.data.ledgerEntry.amountPaise, 1900);
    assert.equal(room.getConfig().currentPricePaise, 2400);

    // T1 confirms 10 seconds later with their locked quote -> MUST STILL be billed ₹19, not ₹24!
    const confirmT1 = room.queueAddPriority(t1.data.session.id, quoteT1.data.quoteId, 'trk_02', true, now + 10_000);
    assert.ok(confirmT1.ok);
    assert.equal(confirmT1.data.ledgerEntry.amountPaise, 1900);
    // Ticker spikes again from ₹24 -> ₹29
    assert.equal(room.getConfig().currentPricePaise, 2900);

    // Reusing consumed quote fails
    const reused = room.queueAddPriority(t1.data.session.id, quoteT1.data.quoteId, 'trk_03', true, now + 11_000);
    assert.equal(reused.ok, false);
    if (!reused.ok) assert.equal(reused.code, 'QUOTE_CONSUMED');

    // Expired quote (>30s) fails
    const expQuote = room.requestPriceQuote(t1.data.session.id, 'PRIORITY_SKIP', undefined, now + 12_000);
    assert.ok(expQuote.ok);
    const lateConfirm = room.queueAddPriority(t1.data.session.id, expQuote.data.quoteId, 'trk_03', true, now + 43_000);
    assert.equal(lateConfirm.ok, false);
    if (!lateConfirm.ok) assert.equal(lateConfirm.code, 'QUOTE_EXPIRED');

    // Spend cap enforcement
    room.adminUpdateConfig({ tableSpendCapPaise: 3000 }); // ₹30 cap; T1 already spent ₹19
    const capQuote = room.requestPriceQuote(t1.data.session.id, 'PRIORITY_SKIP', undefined, now + 50_000);
    assert.ok(capQuote.ok);
    assert.equal(capQuote.data.pricePaise, 2900); // 1900 + 2900 > 3000
    const overCap = room.queueAddPriority(t1.data.session.id, capQuote.data.quoteId, 'trk_03', true, now + 51_000);
    assert.equal(overCap.ok, false);
    if (!overCap.ok) assert.equal(overCap.code, 'SPEND_CAP_REACHED');
    room.adminUpdateConfig({ tableSpendCapPaise: 50_000 });

    // Idle decay via alarm multiplexer after 120s idle (last paid at now + 10_000)
    const beforeIdle = room.runAlarmCheck(now + 60_000);
    assert.equal(beforeIdle.decayed, false);
    assert.equal(room.getConfig().currentPricePaise, 2900);

    const decay1 = room.runAlarmCheck(now + 135_000); // 125s idle
    assert.equal(decay1.decayed, true);
    assert.equal(room.getConfig().currentPricePaise, 2700); // -₹2

    const decay2 = room.runAlarmCheck(now + 196_000); // +61s later
    assert.equal(decay2.decayed, true);
    assert.equal(room.getConfig().currentPricePaise, 2500);

    // Market Crash drops to ₹15 and holds during window, then auto-recovers to ₹19 on expiration
    const crashStart = now + 200_000;
    const crash = room.adminTriggerCrash(300_000, crashStart);
    assert.ok(crash.ok);
    assert.equal(crash.data.pricePaise, 1500);
    assert.equal(room.getConfig().currentPricePaise, 1500);

    // Paid add during Market Crash bills ₹15 and does NOT spike price above ₹15
    const crashQuote = room.requestPriceQuote(t1.data.session.id, 'PRIORITY_SKIP', undefined, crashStart + 5_000);
    assert.ok(crashQuote.ok);
    assert.equal(crashQuote.data.pricePaise, 1500);
    const crashPlay = room.queueAddPriority(t1.data.session.id, crashQuote.data.quoteId, 'trk_04', true, crashStart + 6_000);
    assert.ok(crashPlay.ok);
    assert.equal(room.getConfig().currentPricePaise, 1500);

    // Alarm fires after crash window ends -> recovers to ₹19 floor
    const recovered = room.runAlarmCheck(crashStart + 301_000);
    assert.equal(recovered.crashRecovered, true);
    assert.equal(room.getConfig().currentPricePaise, 1900);
    assert.equal(room.getConfig().crashUntil, null);
  } finally {
    await cleanup();
  }
});

test('Aux Wars outbidding, counter-bidding, paid refund on nuke, settlement archiving & CSV export', async () => {
  const prevEnvPassword = process.env.WEPLAY_ADMIN_PASSWORD;
  process.env.WEPLAY_ADMIN_PASSWORD = 'pricing-test-password';

  const { baseUrl, wsBaseUrl, globalDb, roomManager, cleanup } = await startTestServer();
  let guest1: TestWsClient | null = null;
  let guest2: TestWsClient | null = null;

  try {
    // 1. Admin sign in
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: DEMO_ADMIN_EMAIL, password: 'pricing-test-password' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie')!.split(';')[0];

    // 2. Open Tables T1 and T2
    const openT1 = await fetch(`${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/tables/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Requested-With': 'WePlay' },
      body: JSON.stringify({ tableCode: 'T1' }),
    });
    const t1Data = (await openT1.json()) as { pin: string; session: { id: string } };

    const openT2 = await fetch(`${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/tables/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Requested-With': 'WePlay' },
      body: JSON.stringify({ tableCode: 'T2' }),
    });
    const t2Data = (await openT2.json()) as { pin: string; session: { id: string } };

    // 3. Join T1 & T2 as guests and connect WS
    const join1 = (await (
      await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/tables/T1/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: t1Data.pin }),
      })
    ).json()) as { guestToken: string };

    const join2 = (await (
      await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/tables/T2/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: t2Data.pin }),
      })
    ).json()) as { guestToken: string };

    guest1 = new TestWsClient(`${wsBaseUrl}/parties/venue-room/${DEMO_VENUE_SLUG}?role=guest&token=${encodeURIComponent(join1.guestToken)}`);
    guest2 = new TestWsClient(`${wsBaseUrl}/parties/venue-room/${DEMO_VENUE_SLUG}?role=guest&token=${encodeURIComponent(join2.guestToken)}`);
    await Promise.all([guest1.waitForOpen(), guest2.waitForOpen()]);
    await Promise.all([guest1.waitForEvent('ROOM_SNAPSHOT'), guest2.waitForEvent('ROOM_SNAPSHOT')]);

    // 4. T1 queues a free track to occupy Now Playing, then adds a Priority track (#1 in Up Next)
    guest1.send({ type: 'QUEUE_ADD_FREE', payload: { spotifyTrackId: 'trk_01' } });
    await guest1.waitForEvent('QUEUE_UPDATED');

    guest1.drain();
    guest1.send({ type: 'PRICE_QUOTE_REQUEST', payload: { actionType: 'PRIORITY_SKIP' } });
    const q1 = await guest1.waitForEvent('PRICE_QUOTE_ISSUED');
    assert.equal(q1.payload.pricePaise, 1900);

    guest1.send({
      type: 'QUEUE_ADD_PRIORITY',
      payload: { quoteId: q1.payload.quoteId, spotifyTrackId: 'trk_02', acceptTerms: true },
    });
    const t1LedgerEvt = await guest1.waitForEvent('LEDGER_UPDATED');
    assert.equal(t1LedgerEvt.payload.totalSpentPaise, 1900);
    const afterP1 = await guest1.waitForEvent('QUEUE_UPDATED');
    const p1ItemId = afterP1.payload.queue[0].id;
    assert.equal(afterP1.payload.queue[0].tier, 'PRIORITY');
    assert.equal(afterP1.payload.queue[0].bidPaise, 1900);

    // 5. T2 queues a Standard track, then outbids T1 in Aux Wars (+₹10 min increment -> ₹29)
    await guest2.waitForEvent('QUEUE_UPDATED'); // trk_01 free add
    await guest2.waitForEvent('QUEUE_UPDATED'); // trk_02 priority add
    guest2.drain();
    guest2.send({ type: 'QUEUE_ADD_FREE', payload: { spotifyTrackId: 'trk_03' } });
    const afterT2Free = await guest2.waitForEvent('QUEUE_UPDATED');
    const t2Item = afterT2Free.payload.queue.find((q) => q.spotifyTrackId === 'trk_03');
    assert.ok(t2Item);

    guest1.drain();
    guest2.drain();
    guest2.send({
      type: 'PRICE_QUOTE_REQUEST',
      payload: { actionType: 'AUX_OUTBID', targetQueueItemId: t2Item.id },
    });
    const outbidQuote = await guest2.waitForEvent('PRICE_QUOTE_ISSUED');
    // Top priority bid is ₹19, current ticker is ₹24, min outbid is max(19+10, 24) = ₹29 (2900 paise)
    assert.equal(outbidQuote.payload.pricePaise, 2900);

    guest2.send({
      type: 'AUX_OUTBID',
      payload: { quoteId: outbidQuote.payload.quoteId, queueItemId: t2Item.id, acceptTerms: true },
    });
    const auxAlert = await guest1.waitForEvent('AUX_WAR_ALERT');
    assert.equal(auxAlert.payload.challengerTable, 'T2');
    assert.equal(auxAlert.payload.displacedTable, 'T1');
    assert.equal(auxAlert.payload.bidPaise, 2900);

    const afterOutbidQueue = await guest2.waitForEvent('QUEUE_UPDATED');
    assert.equal(afterOutbidQueue.payload.queue[0].id, t2Item.id);
    assert.equal(afterOutbidQueue.payload.queue[0].tier, 'PRIORITY');
    assert.equal(afterOutbidQueue.payload.queue[0].bidPaise, 2900);

    // 6. T1 counter-bids their own Priority track (₹29 + ₹10 = ₹39) -> incremental charge is ₹20 (3900 - 1900)
    guest1.drain();
    guest1.send({
      type: 'PRICE_QUOTE_REQUEST',
      payload: { actionType: 'AUX_OUTBID', targetQueueItemId: p1ItemId },
    });
    const counterQuote = await guest1.waitForEvent('PRICE_QUOTE_ISSUED');
    assert.equal(counterQuote.payload.pricePaise, 3900);

    guest1.send({
      type: 'AUX_OUTBID',
      payload: { quoteId: counterQuote.payload.quoteId, queueItemId: p1ItemId },
    });
    const counterLedger = await guest1.waitForEvent('LEDGER_UPDATED');
    // T1 originally paid 1900, counter-bid incremental charge is 2000 -> total 3900
    assert.equal(counterLedger.payload.totalSpentPaise, 3900);

    // 7. Admin nukes T2's paid Priority track -> T2 gets automatic refund
    guest2.drain();
    const nukeRes = await fetch(`${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Requested-With': 'WePlay' },
      body: JSON.stringify({
        command: 'NUKE_TRACK',
        payload: { queueItemId: t2Item.id, banTrack: false },
      }),
    });
    assert.equal(nukeRes.status, 200);
    const t2RefundLedger = await guest2.waitForEvent('LEDGER_UPDATED');
    assert.equal(t2RefundLedger.payload.totalSpentPaise, 0);
    assert.equal(t2RefundLedger.payload.entries[0].status, 'REFUNDED');

    // 8. Unauthenticated settle & CSV export are blocked with 401
    const unauthSettle = await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/tables/T1/settle`, {
      method: 'POST',
    });
    assert.equal(unauthSettle.status, 401);

    const unauthCsv = await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/reports/ledger.csv`);
    assert.equal(unauthCsv.status, 401);

    // 9. Admin settles Table T1 -> closes T1 guest WS (4001), archives to Global DB, invalidates PIN
    const settleRes = await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/tables/T1/settle`, {
      method: 'POST',
      headers: { Cookie: cookie, 'X-Requested-With': 'WePlay' },
    });
    assert.equal(settleRes.status, 200);
    const closeCode = await guest1.waitForClose();
    assert.equal(closeCode, 4001);

    // Verify Global DB archived_sessions & archived_ledger_entries
    const archivedSession = globalDb.db
      .prepare('SELECT * FROM archived_sessions WHERE id = ?')
      .get(t1Data.session.id) as { total_paise: number; item_count: number; table_code: string } | undefined;
    assert.ok(archivedSession);
    assert.equal(archivedSession.table_code, 'T1');
    assert.equal(archivedSession.total_paise, 3900);
    assert.equal(archivedSession.item_count, 2);

    // Old PIN for T1 must fail re-join
    const rejoinT1 = await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/tables/T1/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: t1Data.pin }),
    });
    assert.equal(rejoinT1.status, 401);

    // 10. Admin exports Ledger CSV -> contains T1 archived entries
    const csvRes = await fetch(`${baseUrl}/api/venues/${DEMO_VENUE_SLUG}/reports/ledger.csv`, {
      headers: { Cookie: cookie },
    });
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.headers.get('content-type')?.includes('text/csv'));
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('T1,PRIORITY_SKIP'));
    assert.ok(csvText.includes('T1,AUX_OUTBID'));
    assert.ok(csvText.includes(',1900,19.00,CHARGED,TABLE_BILL,'));
    assert.ok(csvText.includes(',2000,20.00,CHARGED,TABLE_BILL,'));

    // Also verify admin REST command handles TOGGLE_DEMO_BOTS cleanly
    const toggleBotsRes = await fetch(`${baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Requested-With': 'WePlay' },
      body: JSON.stringify({ command: 'TOGGLE_DEMO_BOTS', payload: { enabled: true } }),
    });
    assert.equal(toggleBotsRes.status, 200);
    const toggleBotsBody = (await toggleBotsRes.json()) as { ok: boolean; config?: { demoBotsEnabled: boolean } };
    assert.equal(toggleBotsBody.ok, true);
    assert.equal(toggleBotsBody.config?.demoBotsEnabled, true);

    // Also verify room still has T2 open
    const room = roomManager.getOrCreate(DEMO_VENUE_SLUG);
    assert.equal(room.getOpenTablesWithPins().length, 1);
  } finally {
    guest1?.close();
    guest2?.close();
    if (prevEnvPassword === undefined) {
      delete process.env.WEPLAY_ADMIN_PASSWORD;
    } else {
      process.env.WEPLAY_ADMIN_PASSWORD = prevEnvPassword;
    }
    await cleanup();
  }
});
