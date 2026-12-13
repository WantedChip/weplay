import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUX_CRITICAL_THRESHOLD_MS,
  computeAuctionDeadlineMs,
  computeCountdownState,
  computeRingDashOffset,
  formatAuxCountdown,
  resolveAuxUrgency,
} from './auxTimer';

describe('Aux Wars countdown timer pure logic', () => {
  it('formats remaining milliseconds across minutes, whole seconds, tenths, and expiry', () => {
    assert.equal(formatAuxCountdown(125_000), '2:05');
    assert.equal(formatAuxCountdown(60_000), '1:00');
    assert.equal(formatAuxCountdown(30_000), '30s');
    assert.equal(formatAuxCountdown(10_000), '10s');
    assert.equal(formatAuxCountdown(9_950), '10.0s');
    assert.equal(formatAuxCountdown(9_420), '9.5s');
    assert.equal(formatAuxCountdown(1_050), '1.1s');
    assert.equal(formatAuxCountdown(80), '0.1s');
    assert.equal(formatAuxCountdown(0), '0.0s');
    assert.equal(formatAuxCountdown(-500), '0.0s');
  });

  it('transitions urgency tiers cleanly from CALM -> PRESSURE -> CRITICAL -> EXPIRED', () => {
    const total = 30_000;
    const start = 1_000_000;
    const expiresAt = start + total;

    const calm = computeCountdownState({
      expiresAtMs: expiresAt,
      totalDurationMs: total,
      nowMs: start + 5_000, // 25s left (83%)
      mode: 'price-lock',
    });
    assert.equal(calm.urgency, 'CALM');
    assert.equal(calm.formatted, '25s');
    assert.equal(calm.urgencyLabel, 'Price Locked');

    const pressure = computeCountdownState({
      expiresAtMs: expiresAt,
      totalDurationMs: total,
      nowMs: start + 17_000, // 13s left (43%)
      mode: 'price-lock',
    });
    assert.equal(pressure.urgency, 'PRESSURE');
    assert.equal(pressure.formatted, '13s');
    assert.equal(pressure.urgencyLabel, 'Lock Closing');

    const critical = computeCountdownState({
      expiresAtMs: expiresAt,
      totalDurationMs: total,
      nowMs: start + 23_500, // 6.5s left (21.6%)
      mode: 'price-lock',
    });
    assert.equal(critical.urgency, 'CRITICAL');
    assert.equal(critical.formatted, '6.5s');
    assert.equal(critical.urgencyLabel, 'Final Seconds!');

    const expired = computeCountdownState({
      expiresAtMs: expiresAt,
      totalDurationMs: total,
      nowMs: expiresAt + 1200,
      mode: 'price-lock',
    });
    assert.equal(expired.urgency, 'EXPIRED');
    assert.equal(expired.remainingMs, 0);
    assert.equal(expired.progress, 0);
    assert.equal(expired.formatted, '0.0s');
    assert.equal(expired.urgencyLabel, 'Quote Expired');
  });

  it('triggers CRITICAL urgency whenever remaining time <= 10s even on long tracks', () => {
    assert.equal(resolveAuxUrgency(AUX_CRITICAL_THRESHOLD_MS, 0.9), 'CRITICAL');
    assert.equal(resolveAuxUrgency(4_500, 0.8), 'CRITICAL');
    assert.equal(resolveAuxUrgency(20_000, 0.2), 'CRITICAL');
    assert.equal(resolveAuxUrgency(20_000, 0.45), 'PRESSURE');
    assert.equal(resolveAuxUrgency(20_000, 0.75), 'CALM');
  });

  it('provides mode-specific labels for counter-bid and auction-battle modes', () => {
    const counter = computeCountdownState({
      expiresAtMs: 15_000,
      totalDurationMs: 15_000,
      nowMs: 10_000, // 5s left
      mode: 'counter-bid',
    });
    assert.equal(counter.urgency, 'CRITICAL');
    assert.equal(counter.urgencyLabel, 'Counter Now!');

    const battle = computeCountdownState({
      expiresAtMs: 200_000,
      totalDurationMs: 200_000,
      nowMs: 20_000, // 180s left
      mode: 'auction-battle',
    });
    assert.equal(battle.urgency, 'CALM');
    assert.equal(battle.formatted, '3:00');
    assert.equal(battle.urgencyLabel, 'Bidding Open');
  });

  it('computes SVG ring dash-offset clamped between 0 and circumference', () => {
    const circ = 200;
    assert.equal(computeRingDashOffset(circ, 1), 0);
    assert.equal(computeRingDashOffset(circ, 0.5), 100);
    assert.equal(computeRingDashOffset(circ, 0), 200);
    assert.equal(computeRingDashOffset(circ, 1.5), 0);
    assert.equal(computeRingDashOffset(circ, -0.25), 200);
  });

  it('derives live auction deadline from hostPlayback or startedAt accurately', () => {
    const now = 500_000;
    const fromHost = computeAuctionDeadlineMs(
      { durationMs: 180_000, startedAt: 400_000, spotifyTrackId: 'sp_1' },
      { spotifyTrackId: 'sp_1', positionMs: 150_000, state: 'PLAYING', updatedAt: now - 2_000 },
      now
    );
    assert.ok(fromHost);
    assert.equal(fromHost.remainingMs, 28_000);
    assert.equal(fromHost.isPaused, false);

    const fromPausedHost = computeAuctionDeadlineMs(
      { durationMs: 180_000, startedAt: 400_000, spotifyTrackId: 'sp_1' },
      { spotifyTrackId: 'sp_1', positionMs: 150_000, state: 'PAUSED', updatedAt: now - 20_000 },
      now
    );
    assert.ok(fromPausedHost);
    assert.equal(fromPausedHost.remainingMs, 30_000);
    assert.equal(fromPausedHost.isPaused, true);

    const fromStartedAt = computeAuctionDeadlineMs(
      { durationMs: 180_000, startedAt: now - 172_500, spotifyTrackId: 'sp_2' },
      null,
      now
    );
    assert.ok(fromStartedAt);
    assert.equal(fromStartedAt.remainingMs, 7_500);

    assert.equal(computeAuctionDeadlineMs(null, null, now), null);
  });
});
