import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateDemandSpike,
  calculateNextPrice,
  clampPrice,
  computeMinOutbid,
  getEffectivePrice,
  isQuoteValid,
} from './pricing';
import { formatPaiseToRupees, PRICING_DEFAULTS } from './constants';
import { ClientEventSchema, ServerEventSchema } from './events';

const BASE_CONFIG = {
  floorPaise: PRICING_DEFAULTS.FLOOR_PAISE, // 1900
  ceilingPaise: PRICING_DEFAULTS.CEILING_PAISE, // 9900
  crashPaise: PRICING_DEFAULTS.CRASH_PAISE, // 1500
  baseSpikePaise: PRICING_DEFAULTS.BASE_SPIKE_PAISE, // 500
  surgeSpikePaise: PRICING_DEFAULTS.SURGE_SPIKE_PAISE, // 300
  surgeQueueThreshold: PRICING_DEFAULTS.SURGE_QUEUE_THRESHOLD, // 8
  decayPaisePerMin: PRICING_DEFAULTS.DECAY_PAISE_PER_MIN, // 200
};

test('clampPrice enforces floor and ceiling bounds strictly', () => {
  assert.equal(clampPrice(500, 1900, 9900), 1900);
  assert.equal(clampPrice(12000, 1900, 9900), 9900);
  assert.equal(clampPrice(4200, 1900, 9900), 4200);
});

test('calculateDemandSpike adds surge only when queue exceeds threshold', () => {
  assert.equal(calculateDemandSpike(0, BASE_CONFIG), 500);
  assert.equal(calculateDemandSpike(8, BASE_CONFIG), 500);
  assert.equal(calculateDemandSpike(9, BASE_CONFIG), 800);
});

test('calculateNextPrice spikes on paid skip and clamps at ceiling', () => {
  const nowMs = 1_700_000_000_000;
  const normal = calculateNextPrice({
    ...BASE_CONFIG,
    currentPricePaise: 2900,
    crashUntil: null,
    nowMs,
    event: 'PAID_SKIP',
    queueLength: 4,
  });
  assert.equal(normal.pricePaise, 3400);
  assert.equal(normal.deltaPaise, 500);
  assert.equal(normal.reason, 'PAID_SKIP');
  assert.equal(normal.changed, true);

  const surgeClamped = calculateNextPrice({
    ...BASE_CONFIG,
    currentPricePaise: 9600,
    crashUntil: null,
    nowMs,
    event: 'OUTBID',
    queueLength: 12,
  });
  assert.equal(surgeClamped.pricePaise, 9900);
  assert.equal(surgeClamped.deltaPaise, 300);
  assert.equal(surgeClamped.reason, 'OUTBID');
});

test('calculateNextPrice decays only after idle threshold and clamps at floor', () => {
  const nowMs = 1_700_000_300_000;
  const active = calculateNextPrice({
    ...BASE_CONFIG,
    currentPricePaise: 4500,
    crashUntil: null,
    nowMs,
    event: 'DECAY_TICK',
    lastPaidAt: nowMs - 60_000, // only 1 min idle (< 2 min threshold)
  });
  assert.equal(active.changed, false);
  assert.equal(active.pricePaise, 4500);
  assert.equal(active.reason, null);

  const idleDecay = calculateNextPrice({
    ...BASE_CONFIG,
    currentPricePaise: 4500,
    crashUntil: null,
    nowMs,
    event: 'DECAY_TICK',
    lastPaidAt: nowMs - 120_000,
  });
  assert.equal(idleDecay.changed, true);
  assert.equal(idleDecay.pricePaise, 4300);
  assert.equal(idleDecay.deltaPaise, -200);
  assert.equal(idleDecay.reason, 'DECAY');

  const floorClamped = calculateNextPrice({
    ...BASE_CONFIG,
    currentPricePaise: 1950,
    crashUntil: null,
    nowMs,
    event: 'DECAY_TICK',
    lastPaidAt: nowMs - 240_000,
  });
  assert.equal(floorClamped.pricePaise, 1900);
  assert.equal(floorClamped.deltaPaise, -50);
});

test('Market Crash drops to crashPaise, holds during crash window, and recovers to floor', () => {
  const nowMs = 1_700_000_000_000;
  const crash = calculateNextPrice({
    ...BASE_CONFIG,
    currentPricePaise: 5200,
    crashUntil: nowMs + 300_000,
    nowMs,
    event: 'TRIGGER_CRASH',
  });
  assert.equal(crash.pricePaise, 1500);
  assert.equal(crash.reason, 'CRASH');

  const duringCrash = calculateNextPrice({
    ...BASE_CONFIG,
    currentPricePaise: 1500,
    crashUntil: nowMs + 300_000,
    nowMs: nowMs + 10_000,
    event: 'PAID_SKIP',
  });
  assert.equal(duringCrash.pricePaise, 1500);
  assert.equal(duringCrash.changed, false);

  assert.equal(
    getEffectivePrice(5200, 1900, 9900, 1500, nowMs + 300_000, nowMs + 10_000),
    1500
  );

  const recovery = calculateNextPrice({
    ...BASE_CONFIG,
    currentPricePaise: 1500,
    crashUntil: nowMs + 300_000,
    nowMs: nowMs + 301_000,
    event: 'CRASH_EXPIRED',
  });
  assert.equal(recovery.pricePaise, 1900);
  assert.equal(recovery.reason, 'RECOVERY');
});

test('isQuoteValid enforces session ownership, consumption, and 30s TTL', () => {
  const nowMs = 1_700_000_000_000;
  const quote = {
    quoteId: 'q_123',
    sessionId: 'sess_table4',
    pricePaise: 2900,
    actionType: 'PRIORITY_SKIP' as const,
    expiresAt: nowMs + 30_000,
    consumed: false,
  };

  assert.deepEqual(isQuoteValid(quote, 'sess_table4', nowMs + 15_000), { valid: true });
  assert.deepEqual(isQuoteValid(quote, 'sess_table5', nowMs + 15_000), {
    valid: false,
    reason: 'QUOTE_INVALID',
  });
  assert.deepEqual(isQuoteValid({ ...quote, consumed: true }, 'sess_table4', nowMs + 15_000), {
    valid: false,
    reason: 'QUOTE_CONSUMED',
  });
  assert.deepEqual(isQuoteValid(quote, 'sess_table4', nowMs + 30_001), {
    valid: false,
    reason: 'QUOTE_EXPIRED',
  });
});

test('computeMinOutbid enforces +₹10 increment and ceiling cap', () => {
  const res = computeMinOutbid({
    currentTopBidPaise: 2900,
    currentTickerPaise: 3400,
    floorPaise: 1900,
    ceilingPaise: 9900,
  });
  assert.deepEqual(res, { canOutbid: true, minBidPaise: 3900 });

  const highTicker = computeMinOutbid({
    currentTopBidPaise: 2900,
    currentTickerPaise: 4800,
    floorPaise: 1900,
    ceilingPaise: 9900,
  });
  assert.deepEqual(highTicker, { canOutbid: true, minBidPaise: 4800 });

  const capped = computeMinOutbid({
    currentTopBidPaise: 9900,
    currentTickerPaise: 9900,
    floorPaise: 1900,
    ceilingPaise: 9900,
  });
  assert.deepEqual(capped, { canOutbid: false, minBidPaise: 9900 });
});

test('formatPaiseToRupees formats integer paise cleanly', () => {
  assert.equal(formatPaiseToRupees(1900), '₹19');
  assert.equal(formatPaiseToRupees(4250), '₹42.50');
  assert.equal(formatPaiseToRupees(0), '₹0');
});

test('Zod WebSocket event schemas validate client and server payloads', () => {
  const validClient = ClientEventSchema.safeParse({
    type: 'QUEUE_ADD_PRIORITY',
    payload: { quoteId: 'q_1', spotifyTrackId: 'trk_01', acceptTerms: true },
  });
  assert.equal(validClient.success, true);

  const invalidDedication = ClientEventSchema.safeParse({
    type: 'DEDICATION_SUBMIT',
    payload: { quoteId: 'q_1', message: 'a'.repeat(81) },
  });
  assert.equal(invalidDedication.success, false);

  const validServer = ServerEventSchema.safeParse({
    type: 'TICKER_UPDATED',
    payload: {
      pricePaise: 3400,
      deltaPaise: 500,
      reason: 'PAID_SKIP',
      crashUntil: null,
      tickPoint: { id: 1, pricePaise: 3400, reason: 'PAID_SKIP', createdAt: 1700000000000 },
    },
  });
  assert.equal(validServer.success, true);
});
