import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { openGlobalDatabase } from './db/globalDb';
import { chunkedBatchInsert } from './db/batch';
import { VenueRoomManager } from './durable/VenueRoom';
import { createApiApp } from './createApp';
import { DEMO_ADMIN_EMAIL, DEMO_VENUE_SLUG } from './db/seed';
import { ADMIN_COOKIE_NAME } from './auth/crypto';

async function startTestServer() {
  const globalDb = openGlobalDatabase(':memory:');
  const roomManager = new VenueRoomManager(':memory:');
  const app = createApiApp({ globalDb, roomManager });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    globalDb,
    roomManager,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      roomManager.closeAll();
      globalDb.close();
    },
  };
}

test('chunkedBatchInsert respects SQLite 100 bound-parameter limit across batches', () => {
  const globalDb = openGlobalDatabase(':memory:');
  try {
    globalDb.db.exec(`
      CREATE TABLE batch_test_items (
        id TEXT PRIMARY KEY,
        c1 TEXT NOT NULL,
        c2 TEXT NOT NULL,
        c3 INTEGER NOT NULL,
        c4 INTEGER NOT NULL,
        c5 TEXT NOT NULL
      );
    `);

    // 35 rows x 6 columns = 210 params -> requires at least 3 batches (max 16 rows = 96 params per batch)
    const rows = Array.from({ length: 35 }, (_, idx) => [
      `row_${idx}`,
      `title_${idx}`,
      `artist_${idx}`,
      idx * 100,
      1700000000000 + idx,
      'chill',
    ]);

    const result = chunkedBatchInsert(globalDb.db, {
      table: 'batch_test_items',
      columns: ['id', 'c1', 'c2', 'c3', 'c4', 'c5'],
      rows,
    });

    assert.equal(result.totalRows, 35);
    assert.equal(result.batchCount, 3);
    assert.ok(result.maxParamsUsedInBatch <= 100);

    const countRow = globalDb.db
      .prepare('SELECT COUNT(*) as cnt FROM batch_test_items')
      .get() as { cnt: number };
    assert.equal(countRow.cnt, 35);
  } finally {
    globalDb.close();
  }
});

test('Global DB migrations, seed data, VenueRoom cold-boot, and auth lifecycle', async () => {
  const prevEnvPass = process.env.WEPLAY_ADMIN_PASSWORD;
  delete process.env.WEPLAY_ADMIN_PASSWORD;

  const ctx = await startTestServer();
  try {
    // 1. Health endpoint boots skeleton VenueRoom and confirms Global DB seed
    const healthRes = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      ok: boolean;
      globalDb: { venueCount: number; playlistCount: number };
      demoRoom: { venueSlug: string; appliedMigrations: number[]; currentPricePaise: number };
    };
    assert.equal(health.ok, true);
    assert.equal(health.globalDb.venueCount, 2);
    assert.equal(health.globalDb.playlistCount, 3);
    assert.equal(health.demoRoom.venueSlug, DEMO_VENUE_SLUG);
    assert.deepEqual(health.demoRoom.appliedMigrations, [1]);
    assert.equal(health.demoRoom.currentPricePaise, 1900);

    // 2. Public catalog returns 30 seeded tracks
    const catalogRes = await fetch(`${ctx.baseUrl}/api/venues/${DEMO_VENUE_SLUG}/catalog`);
    assert.equal(catalogRes.status, 200);
    const catalog = (await catalogRes.json()) as { trackCount: number; tracks: unknown[] };
    assert.equal(catalog.trackCount, 30);
    assert.equal(catalog.tracks.length, 30);

    // 3. Protected /api/admin/* route returns 401 when unauthenticated
    const unauthAdminRes = await fetch(`${ctx.baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/overview`);
    assert.equal(unauthAdminRes.status, 401);

    // 4. First-run setup claims admin password atomically and issues HttpOnly JWT cookie
    const setupStatusRes = await fetch(`${ctx.baseUrl}/api/auth/status`);
    const setupStatus = (await setupStatusRes.json()) as { needsSetup: boolean };
    assert.equal(setupStatus.needsSetup, true);

    const setupRes = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: DEMO_ADMIN_EMAIL, password: 'BrewRoom#2026!' }),
    });
    assert.equal(setupRes.status, 201);
    const setCookieHeader = setupRes.headers.get('set-cookie') ?? '';
    assert.ok(setCookieHeader.includes(`${ADMIN_COOKIE_NAME}=`));
    assert.ok(setCookieHeader.includes('HttpOnly'));

    // Second setup attempt must be rejected with 409 Conflict
    const secondSetupRes = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: DEMO_ADMIN_EMAIL, password: 'AnotherPassword123' }),
    });
    assert.equal(secondSetupRes.status, 409);

    // 5. Login with wrong password returns 401
    const badLoginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: DEMO_ADMIN_EMAIL, password: 'wrong-password' }),
    });
    assert.equal(badLoginRes.status, 401);

    // 6. Login with valid password issues verified JWT cookie
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: DEMO_ADMIN_EMAIL, password: 'BrewRoom#2026!' }),
    });
    assert.equal(loginRes.status, 200);
    const cookiePair = (loginRes.headers.get('set-cookie') ?? '').split(';')[0];
    assert.ok(cookiePair.startsWith(`${ADMIN_COOKIE_NAME}=`));

    // 7. Authenticated call to /api/admin/venues/:slug/overview succeeds using JWT cookie
    const adminOverviewRes = await fetch(`${ctx.baseUrl}/api/admin/venues/${DEMO_VENUE_SLUG}/overview`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(adminOverviewRes.status, 200);
    const overview = (await adminOverviewRes.json()) as {
      venue: { name: string };
      admin: { email: string };
      roomConfig: { floorPaise: number; ceilingPaise: number };
      playlists: unknown[];
    };
    assert.equal(overview.venue.name, 'The Brew Room');
    assert.equal(overview.admin.email, DEMO_ADMIN_EMAIL);
    assert.equal(overview.roomConfig.floorPaise, 1900);
    assert.equal(overview.roomConfig.ceilingPaise, 9900);
    assert.equal(overview.playlists.length, 2);

    // 8. Logout clears cookie
    const logoutRes = await fetch(`${ctx.baseUrl}/api/auth/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    const clearedCookie = logoutRes.headers.get('set-cookie') ?? '';
    assert.ok(clearedCookie.includes('Max-Age=0'));
  } finally {
    await ctx.close();
    if (prevEnvPass !== undefined) {
      process.env.WEPLAY_ADMIN_PASSWORD = prevEnvPass;
    }
  }
});
