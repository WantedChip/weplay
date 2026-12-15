import { useEffect, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { Flame, Gavel, Play, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  AUX_WAR_ALERT_DURATION_MS,
  computeAuctionDeadlineMs,
  computeCountdownState,
} from '../../shared/auxTimer';
import { formatPaiseToRupees } from '../../shared/constants';
import { computeMinOutbid, getEffectivePrice } from '../../shared/pricing';
import type { QueueItem } from '../../shared/types';
import { useRoomStore } from '../../stores/roomStore';
import { AuxWarCountdown, useSmoothNow } from './AuxWarCountdown';

export interface AuxWarBattleWidgetProps {
  surface?: 'default' | 'tv';
  canBid?: boolean;
  onBidItem?: (item: QueueItem) => void;
  onBrowseCatalog?: () => void;
  className?: string;
}

const PREVIEW_DURATION_MS = 14_000;

export function AuxWarBattleWidget({
  surface = 'default',
  canBid = false,
  onBidItem,
  onBrowseCatalog,
  className = '',
}: AuxWarBattleWidgetProps) {
  const prefersReducedMotion = useReducedMotion();
  const nowPlaying = useRoomStore((s) => s.nowPlaying);
  const queue = useRoomStore((s) => s.queue);
  const hostPlayback = useRoomStore((s) => s.hostPlayback);
  const ticker = useRoomStore((s) => s.ticker);
  const config = useRoomStore((s) => s.config);
  const sessionState = useRoomStore((s) => s.sessionState);
  const auxWarAlert = useRoomStore((s) => s.auxWarAlert);
  const clearAuxWarAlert = useRoomStore((s) => s.clearAuxWarAlert);
  const openOutbidModal = useRoomStore((s) => s.openOutbidModal);

  const [previewExpiresAt, setPreviewExpiresAt] = useState<number | null>(null);

  // Automatically clear any local preview as soon as real live room playback or an Aux War alert starts
  useEffect(() => {
    if (auxWarAlert || nowPlaying) {
      setPreviewExpiresAt(null);
    }
  }, [auxWarAlert, nowPlaying]);

  const hasActiveCountdown = Boolean(auxWarAlert || nowPlaying || previewExpiresAt);
  const nowMs = useSmoothNow(hasActiveCountdown, 80);

  const effectiveTickerPaise = ticker
    ? getEffectivePrice(
        ticker.currentPricePaise,
        ticker.floorPaise,
        ticker.ceilingPaise,
        ticker.crashPaise,
        ticker.crashUntil,
        nowMs
      )
    : 1900;

  const leaderItem = queue[0] ?? null;
  const topPriority = queue.find((item) => item.tier === 'PRIORITY') ?? null;

  const outbidCalc = topPriority
    ? computeMinOutbid({
        currentTopBidPaise: topPriority.bidPaise,
        currentTickerPaise: effectiveTickerPaise,
        floorPaise: ticker?.floorPaise ?? 1900,
        ceilingPaise: ticker?.ceilingPaise ?? 9900,
      })
    : { canOutbid: true, minBidPaise: effectiveTickerPaise };

  const isQueueFrozen = Boolean(config?.queueFrozen);
  const isOwnPriorityLead = Boolean(
    leaderItem &&
      leaderItem.tier === 'PRIORITY' &&
      sessionState &&
      leaderItem.addedBySessionId === sessionState.id
  );

  // Target item for 1-tap Counter-Bid / Steal #1
  const bidTarget: QueueItem | null =
    leaderItem && isOwnPriorityLead
      ? (queue.find((item) => item.id !== leaderItem.id) ?? null)
      : leaderItem;

  const canTriggerOutbid = Boolean(
    canBid && !isQueueFrozen && outbidCalc.canOutbid && bidTarget
  );

  const handleBidClick = () => {
    if (!bidTarget || !canTriggerOutbid) return;
    if (onBidItem) {
      onBidItem(bidTarget);
    } else {
      openOutbidModal(bidTarget);
    }
  };

  const deadline = computeAuctionDeadlineMs(nowPlaying, hostPlayback, nowMs);

  const isTv = surface === 'tv';
  const cardSurfaceClass = isTv
    ? 'border-[#3B3F42] bg-[#282B2E] text-[#F6F7EB]'
    : 'border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] text-[var(--wp-text-primary)]';
  const secondaryTextClass = isTv ? 'text-[#B5B8AF]' : 'text-[var(--wp-text-secondary)]';
  const tickerTextClass = isTv ? 'text-[#28B8C9]' : 'text-[#057380] dark:text-[#28B8C9]';

  // STATE A: Live 15-Second Counter-Bid Alert Window (Active Aux War Takeover!)
  if (auxWarAlert) {
    const alertTotalMs = Math.max(
      1000,
      auxWarAlert.expiresAt - auxWarAlert.createdAt || AUX_WAR_ALERT_DURATION_MS
    );
    const alertState = computeCountdownState({
      expiresAtMs: auxWarAlert.expiresAt,
      totalDurationMs: alertTotalMs,
      nowMs,
      mode: 'counter-bid',
    });

    return (
      <AnimatePresence mode="wait">
        <motion.section
          key={`aux-battle-alert-${auxWarAlert.id}`}
          data-testid="aux-war-battle-widget"
          data-battle-mode="counter-bid"
          aria-label="Active Aux War Counter-Bid Window"
          initial={prefersReducedMotion ? false : { opacity: 0, y: -6, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
          className={`relative overflow-hidden rounded-2xl border-2 border-[#E94F37] p-4 shadow-lg ${
            isTv
              ? 'bg-[#2B1715]/95 text-[#F6F7EB]'
              : 'bg-[var(--wp-bg-surface)] text-[var(--wp-text-primary)]'
          } ${className}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Flame className="h-4 w-4 shrink-0 text-[#E94F37]" aria-hidden="true" />
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#E94F37]">
                  Aux War Takeover · Table {auxWarAlert.challengerTable} Leads
                </span>
              </div>
              <p className="mt-1 truncate font-display text-base font-extrabold">
                “{auxWarAlert.trackTitle}” claimed #1 at{' '}
                <span className="font-mono text-[#E94F37]">
                  {formatPaiseToRupees(auxWarAlert.bidPaise)}
                </span>
              </p>
              <p className={`mt-0.5 truncate text-xs ${secondaryTextClass}`}>
                {auxWarAlert.displacedTable
                  ? `Displaced Table ${auxWarAlert.displacedTable} — strike back before the surge clock hits zero.`
                  : 'Counter-bid before the surge window closes to steal #1 Next.'}
              </p>
            </div>

            <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto sm:justify-end">
              <AuxWarCountdown
                expiresAtMs={auxWarAlert.expiresAt}
                totalDurationMs={alertTotalMs}
                mode="counter-bid"
                variant="inline"
                surface={surface}
                className="min-w-0 flex-1 sm:flex-initial"
              />

              <div className="flex items-center gap-2 shrink-0">
                {canTriggerOutbid ? (
                  <button
                    type="button"
                    onClick={handleBidClick}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#E94F37] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#D4412B] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Counter {formatPaiseToRupees(outbidCalc.minBidPaise)}</span>
                  </button>
                ) : null}

                {!isTv ? (
                  <button
                    type="button"
                    onClick={clearAuxWarAlert}
                    aria-label="Dismiss Aux War alert"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--wp-text-secondary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {/* Bottom Edge Real-Time Drain Sweep */}
          <div className="absolute inset-x-0 bottom-0 h-1 bg-[#E94F37]/20">
            <div
              className="h-full w-full origin-left bg-[#E94F37] will-change-transform"
              style={{ transform: `scaleX(${alertState.progress})` }}
            />
          </div>
        </motion.section>
      </AnimatePresence>
    );
  }

  // STATE B: Live #1 Next Auction Battle (Now Playing active -> live lock-in countdown)
  if (deadline) {
    const countdown = computeCountdownState({
      expiresAtMs: deadline.expiresAtMs,
      totalDurationMs: deadline.totalDurationMs,
      nowMs,
      mode: 'auction-battle',
    });

    const isCritical = countdown.urgency === 'CRITICAL' && !deadline.isPaused;
    const barColor =
      countdown.urgency === 'CRITICAL'
        ? '#E94F37'
        : countdown.urgency === 'PRESSURE'
          ? isTv
            ? '#F59E0B'
            : '#D97706'
          : '#068D9D';

    return (
      <section
        data-testid="aux-war-battle-widget"
        data-battle-mode="auction-battle"
        aria-label="Live Aux Wars Auction Countdown"
        className={`relative overflow-hidden rounded-2xl border p-4 transition-colors ${
          isCritical ? 'border-[#E94F37]/75' : ''
        } ${cardSurfaceClass} ${className}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <Gavel
                className={`h-3.5 w-3.5 shrink-0 ${isCritical ? 'text-[#E94F37]' : tickerTextClass}`}
                aria-hidden="true"
              />
              <span
                className={`font-mono text-[11px] font-bold uppercase tracking-wider ${
                  isCritical ? 'text-[#E94F37]' : tickerTextClass
                }`}
              >
                {leaderItem ? 'Aux Wars · #1 Next Lock Countdown' : 'Aux Wars · #1 Next Slot Open'}
              </span>
            </div>

            {leaderItem ? (
              <>
                <p className="mt-1 truncate font-display text-sm font-extrabold sm:text-base">
                  {leaderItem.title}
                </p>
                <p className={`mt-0.5 truncate text-xs ${secondaryTextClass}`}>
                  Held by Table {leaderItem.tableCode}
                  <span aria-hidden="true"> · </span>
                  {leaderItem.tier === 'PRIORITY' ? (
                    <span className={`font-mono font-semibold ${tickerTextClass}`}>
                      Priority {formatPaiseToRupees(leaderItem.bidPaise)}
                    </span>
                  ) : (
                    <span>Standard ({leaderItem.upvotes} ▲)</span>
                  )}
                </p>
              </>
            ) : (
              <>
                <p className="mt-1 truncate font-display text-sm font-extrabold sm:text-base">
                  Claim #1 Next before speakers auto-fallback
                </p>
                <p className={`mt-0.5 truncate text-xs ${secondaryTextClass}`}>
                  Opening Priority bid:{' '}
                  <span className={`font-mono font-semibold ${tickerTextClass}`}>
                    {formatPaiseToRupees(effectiveTickerPaise)}
                  </span>{' '}
                  with 30s price lock
                </p>
              </>
            )}
          </div>

          <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto sm:justify-end">
            <AuxWarCountdown
              expiresAtMs={deadline.expiresAtMs}
              totalDurationMs={deadline.totalDurationMs}
              mode="auction-battle"
              variant="inline"
              surface={surface}
              paused={deadline.isPaused}
              className="min-w-0 flex-1 sm:flex-initial"
            />

            {canTriggerOutbid ? (
              <button
                type="button"
                onClick={handleBidClick}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isCritical
                    ? 'bg-[#E94F37] text-white hover:bg-[#D4412B]'
                    : 'bg-[var(--wp-accent)] text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)]'
                }`}
              >
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Steal #1 · {formatPaiseToRupees(outbidCalc.minBidPaise)}</span>
              </button>
            ) : leaderItem && isOwnPriorityLead && !isTv ? (
              <span className="font-mono text-xs font-bold text-[var(--wp-positive-ink)]">
                Your Table Leads #1
              </span>
            ) : !leaderItem && onBrowseCatalog && !isTv ? (
              <button
                type="button"
                onClick={onBrowseCatalog}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--wp-accent)] px-3.5 py-2 text-xs font-bold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Claim #1</span>
              </button>
            ) : (
              <div className="font-mono text-left sm:text-right">
                <p className={`text-[10px] uppercase tracking-wider ${secondaryTextClass}`}>
                  {outbidCalc.canOutbid ? 'Next Outbid' : 'Bid Ceiling'}
                </p>
                <p
                  className={`text-sm font-extrabold tabular-nums ${
                    isCritical ? 'text-[#E94F37]' : tickerTextClass
                  }`}
                >
                  {outbidCalc.canOutbid
                    ? formatPaiseToRupees(outbidCalc.minBidPaise)
                    : 'MAXED'}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Real-Time Progress Sweep */}
        <div
          className="absolute inset-x-0 bottom-0 h-1"
          style={{ backgroundColor: isTv ? 'rgba(246,247,235,0.1)' : 'var(--wp-border)' }}
        >
          <div
            className="h-full w-full origin-left will-change-transform"
            style={{
              transform: `scaleX(${countdown.progress})`,
              backgroundColor: barColor,
            }}
          />
        </div>
      </section>
    );
  }

  // STATE C (Interactive Standby Timer Preview on Guest/Hub when user triggers Preview)
  if (!isTv && previewExpiresAt !== null) {
    const previewState = computeCountdownState({
      expiresAtMs: previewExpiresAt,
      totalDurationMs: PREVIEW_DURATION_MS,
      nowMs,
      mode: 'counter-bid',
    });
    const isCritical = previewState.urgency === 'CRITICAL';
    const isExpired = previewState.urgency === 'EXPIRED';
    const barColor =
      previewState.urgency === 'CRITICAL'
        ? '#E94F37'
        : previewState.urgency === 'PRESSURE'
          ? '#D97706'
          : previewState.urgency === 'EXPIRED'
            ? '#8A8F93'
            : '#068D9D';

    return (
      <section
        data-testid="aux-war-battle-widget"
        data-battle-mode="preview"
        aria-label="Aux Wars Countdown Timer Preview"
        className={`relative overflow-hidden rounded-2xl border p-4 transition-colors ${
          isCritical ? 'border-[#E94F37]' : 'border-[var(--wp-border-strong)]'
        } ${cardSurfaceClass} ${className}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <Flame
                className={`h-3.5 w-3.5 shrink-0 ${isCritical ? 'text-[#E94F37]' : tickerTextClass}`}
                aria-hidden="true"
              />
              <span
                className={`font-mono text-[11px] font-bold uppercase tracking-wider ${
                  isCritical ? 'text-[#E94F37]' : tickerTextClass
                }`}
              >
                Aux Wars Timer Preview · {formatPaiseToRupees(effectiveTickerPaise)} Opening Bid
              </span>
            </div>
            <p className={`mt-1 text-xs ${secondaryTextClass}`}>
              Real-time urgency progression: Pacific Cyan → Amber → pulsing Terracotta tenths in the final 10 seconds.
            </p>
          </div>

          <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto sm:justify-end">
            <AuxWarCountdown
              expiresAtMs={previewExpiresAt}
              totalDurationMs={PREVIEW_DURATION_MS}
              mode="counter-bid"
              variant="inline"
              surface="default"
              className="min-w-0 flex-1 sm:flex-initial"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPreviewExpiresAt(Date.now() + PREVIEW_DURATION_MS)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isExpired ? 'Replay' : 'Restart'}</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewExpiresAt(null)}
                aria-label="Close countdown preview"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--wp-text-secondary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <div className="absolute inset-x-0 bottom-0 h-1 bg-[var(--wp-border)]">
          <div
            className="h-full w-full origin-left will-change-transform"
            style={{
              transform: `scaleX(${previewState.progress})`,
              backgroundColor: barColor,
            }}
          />
        </div>
      </section>
    );
  }

  // STATE D: Room Idle Standby (Clean Aux Wars Bidding Ready Card)
  return (
    <section
      data-testid="aux-war-battle-widget"
      data-battle-mode="standby"
      aria-label="Aux Wars Bidding Status"
      className={`rounded-2xl border p-4 ${cardSurfaceClass} ${className}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Gavel className={`h-3.5 w-3.5 shrink-0 ${tickerTextClass}`} aria-hidden="true" />
            <span className={`font-mono text-[11px] font-bold uppercase tracking-wider ${tickerTextClass}`}>
              Aux Wars Auction Ready
            </span>
          </div>
          <p className={`mt-1 text-xs leading-relaxed ${secondaryTextClass}`}>
            Every Priority Skip &amp; Outbid locks your live market rate for{' '}
            <strong className={isTv ? 'text-[#F6F7EB]' : 'text-[var(--wp-text-primary)]'}>
              30 seconds
            </strong>{' '}
            with a real-time countdown dial.
          </p>
        </div>

        <div
          className={`flex items-center justify-between gap-4 border-t pt-2.5 sm:border-t-0 sm:pt-0 sm:justify-end shrink-0 ${
            isTv ? 'border-[#3B3F42]' : 'border-[var(--wp-border)]'
          }`}
        >
          <div className="font-mono text-left sm:text-right">
            <p className={`text-[10px] uppercase tracking-wider ${secondaryTextClass}`}>
              Opening Bid
            </p>
            <p className={`text-base font-extrabold tabular-nums ${tickerTextClass}`}>
              {formatPaiseToRupees(effectiveTickerPaise)}
            </p>
          </div>

          {!isTv ? (
            <button
              type="button"
              onClick={() => setPreviewExpiresAt(Date.now() + PREVIEW_DURATION_MS)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] transition-colors hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 text-[#068D9D]" aria-hidden="true" />
              <span>Preview Timer</span>
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
