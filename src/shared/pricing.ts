import { PRICING_DEFAULTS } from './constants';
import type { PriceQuote, PriceTickReason } from './types';

export interface PricingBounds {
  floorPaise: number;
  ceilingPaise: number;
  crashPaise: number;
  baseSpikePaise: number;
  surgeSpikePaise: number;
  surgeQueueThreshold: number;
  decayPaisePerMin: number;
}

export interface NextPriceInput extends PricingBounds {
  currentPricePaise: number;
  crashUntil: number | null;
  nowMs: number;
  event: 'PAID_SKIP' | 'OUTBID' | 'DECAY_TICK' | 'TRIGGER_CRASH' | 'CRASH_EXPIRED';
  queueLength?: number;
  lastPaidAt?: number | null;
  idleThresholdMs?: number;
}

export interface NextPriceResult {
  pricePaise: number;
  deltaPaise: number;
  reason: PriceTickReason | null;
  changed: boolean;
}

export function clampPrice(paise: number, floorPaise: number, ceilingPaise: number): number {
  const safeFloor = Math.max(0, Math.round(floorPaise));
  const safeCeiling = Math.max(safeFloor, Math.round(ceilingPaise));
  return Math.min(safeCeiling, Math.max(safeFloor, Math.round(paise)));
}

export function calculateDemandSpike(
  queueLength: number,
  config: Pick<PricingBounds, 'baseSpikePaise' | 'surgeSpikePaise' | 'surgeQueueThreshold'>
): number {
  const base = Math.max(0, Math.round(config.baseSpikePaise));
  const surge = queueLength > config.surgeQueueThreshold ? Math.max(0, Math.round(config.surgeSpikePaise)) : 0;
  return base + surge;
}

export function isMarketCrashActive(crashUntil: number | null, nowMs: number): boolean {
  return crashUntil !== null && nowMs < crashUntil;
}

export function getEffectivePrice(
  currentPricePaise: number,
  floorPaise: number,
  ceilingPaise: number,
  crashPaise: number,
  crashUntil: number | null,
  nowMs: number
): number {
  if (isMarketCrashActive(crashUntil, nowMs)) {
    return Math.max(0, Math.round(crashPaise));
  }
  return clampPrice(currentPricePaise, floorPaise, ceilingPaise);
}

export function calculateNextPrice(input: NextPriceInput): NextPriceResult {
  const {
    currentPricePaise,
    floorPaise,
    ceilingPaise,
    crashPaise,
    crashUntil,
    nowMs,
    event,
    queueLength = 0,
    lastPaidAt = null,
    idleThresholdMs = PRICING_DEFAULTS.DECAY_IDLE_MS,
  } = input;

  if (event === 'TRIGGER_CRASH') {
    const target = Math.max(0, Math.round(crashPaise));
    return {
      pricePaise: target,
      deltaPaise: target - currentPricePaise,
      reason: 'CRASH',
      changed: target !== currentPricePaise,
    };
  }

  if (event === 'CRASH_EXPIRED') {
    const recovered = clampPrice(Math.max(currentPricePaise, floorPaise), floorPaise, ceilingPaise);
    return {
      pricePaise: recovered,
      deltaPaise: recovered - currentPricePaise,
      reason: 'RECOVERY',
      changed: recovered !== currentPricePaise,
    };
  }

  // While a Market Crash is active, price stays locked at crashPaise until expiration
  if (isMarketCrashActive(crashUntil, nowMs)) {
    const crashTarget = Math.max(0, Math.round(crashPaise));
    return {
      pricePaise: crashTarget,
      deltaPaise: 0,
      reason: null,
      changed: false,
    };
  }

  if (event === 'PAID_SKIP' || event === 'OUTBID') {
    const spike = calculateDemandSpike(queueLength, input);
    const next = clampPrice(currentPricePaise + spike, floorPaise, ceilingPaise);
    return {
      pricePaise: next,
      deltaPaise: next - currentPricePaise,
      reason: event === 'OUTBID' ? 'OUTBID' : 'PAID_SKIP',
      changed: next !== currentPricePaise,
    };
  }

  // DECAY_TICK: only decays when no paid action occurred in the preceding idleThresholdMs
  const isIdle = lastPaidAt === null || nowMs - lastPaidAt >= idleThresholdMs;
  if (!isIdle) {
    return {
      pricePaise: currentPricePaise,
      deltaPaise: 0,
      reason: null,
      changed: false,
    };
  }

  const decay = Math.max(0, Math.round(input.decayPaisePerMin));
  const next = clampPrice(currentPricePaise - decay, floorPaise, ceilingPaise);
  return {
    pricePaise: next,
    deltaPaise: next - currentPricePaise,
    reason: next !== currentPricePaise ? 'DECAY' : null,
    changed: next !== currentPricePaise,
  };
}

export interface QuoteValidationResult {
  valid: boolean;
  reason?: 'QUOTE_EXPIRED' | 'QUOTE_CONSUMED' | 'QUOTE_INVALID';
}

export function isQuoteValid(
  quote: PriceQuote | null | undefined,
  sessionId: string,
  nowMs: number
): QuoteValidationResult {
  if (!quote || quote.sessionId !== sessionId) {
    return { valid: false, reason: 'QUOTE_INVALID' };
  }
  if (quote.consumed) {
    return { valid: false, reason: 'QUOTE_CONSUMED' };
  }
  if (nowMs > quote.expiresAt) {
    return { valid: false, reason: 'QUOTE_EXPIRED' };
  }
  return { valid: true };
}

export interface MinOutbidInput {
  currentTopBidPaise: number;
  currentTickerPaise: number;
  floorPaise: number;
  ceilingPaise: number;
  minIncrementPaise?: number;
}

export interface MinOutbidResult {
  canOutbid: boolean;
  minBidPaise: number;
}

export function computeMinOutbid(input: MinOutbidInput): MinOutbidResult {
  const {
    currentTopBidPaise,
    currentTickerPaise,
    floorPaise,
    ceilingPaise,
    minIncrementPaise = PRICING_DEFAULTS.MIN_OUTBID_INCREMENT_PAISE,
  } = input;

  if (currentTopBidPaise >= ceilingPaise) {
    return { canOutbid: false, minBidPaise: ceilingPaise };
  }

  const requiredOverTop = currentTopBidPaise + Math.max(100, Math.round(minIncrementPaise));
  const desired = Math.max(currentTickerPaise, requiredOverTop);
  const clamped = clampPrice(desired, floorPaise, ceilingPaise);

  return {
    canOutbid: clamped > currentTopBidPaise,
    minBidPaise: clamped,
  };
}
