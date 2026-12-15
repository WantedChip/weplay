import { useEffect, useState } from 'react';
import { Ban, Flame, Lock, SkipForward, ThumbsUp, Trash2, Unlock, X, Zap } from 'lucide-react';
import { formatPaiseToRupees } from '../../shared/constants';
import { computeMinOutbid, getEffectivePrice, isMarketCrashActive } from '../../shared/pricing';
import { useRoomStore } from '../../stores/roomStore';
import { AuxWarBattleWidget } from './AuxWarBattleWidget';

interface LiveQueuePanelProps {
  isAdminSignedIn: boolean;
  onAdminAction?: (command: 'SKIP_TRACK' | 'NUKE_TRACK' | 'TOGGLE_FREEZE', payload?: Record<string, unknown>) => void;
}

const QUICK_REACTIONS = ['🔥', '💃', '👏', '🎶', '❤️'];

function formatDuration(ms: number): string {
  const sec = Math.floor(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatCountdown(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function LiveQueuePanel({ isAdminSignedIn, onAdminAction }: LiveQueuePanelProps) {
  const role = useRoomStore((s) => s.role);
  const connectionState = useRoomStore((s) => s.connectionState);
  const nowPlaying = useRoomStore((s) => s.nowPlaying);
  const queue = useRoomStore((s) => s.queue);
  const skipVoteCount = useRoomStore((s) => s.skipVoteCount);
  const skipVoteThreshold = useRoomStore((s) => s.skipVoteThreshold);
  const config = useRoomStore((s) => s.config);
  const ticker = useRoomStore((s) => s.ticker);
  const sessionState = useRoomStore((s) => s.sessionState);
  const reactions = useRoomStore((s) => s.reactions);
  const toast = useRoomStore((s) => s.toast);
  const clearToast = useRoomStore((s) => s.clearToast);
  const openOutbidModal = useRoomStore((s) => s.openOutbidModal);
  const toggleUpvoteOptimistic = useRoomStore((s) => s.toggleUpvoteOptimistic);
  const sendEvent = useRoomStore((s) => s.sendEvent);

  const [nowMs, setNowMs] = useState(() => Date.now());

  const crashUntil = ticker?.crashUntil ?? null;
  const crashActive = isMarketCrashActive(crashUntil, nowMs);

  useEffect(() => {
    if (!crashUntil || crashUntil <= Date.now()) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [crashUntil]);

  const isGuest = role === 'guest';
  const isAdminSocket = role === 'admin';
  const queueFrozen = Boolean(config?.queueFrozen);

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

  const topPriority = queue.find((item) => item.tier === 'PRIORITY') ?? null;
  const outbidCalc = topPriority
    ? computeMinOutbid({
        currentTopBidPaise: topPriority.bidPaise,
        currentTickerPaise: effectiveTickerPaise,
        floorPaise: ticker?.floorPaise ?? 1900,
        ceilingPaise: ticker?.ceilingPaise ?? 9900,
      })
    : { canOutbid: true, minBidPaise: effectiveTickerPaise };

  const triggerAdmin = (command: 'SKIP_TRACK' | 'NUKE_TRACK' | 'TOGGLE_FREEZE', payload?: Record<string, unknown>) => {
    if (isAdminSocket) {
      if (command === 'SKIP_TRACK') {
        sendEvent({ type: 'ADMIN_COMMAND', payload: { command: 'SKIP_TRACK' } });
      } else if (command === 'TOGGLE_FREEZE') {
        sendEvent({
          type: 'ADMIN_COMMAND',
          payload: { command: 'TOGGLE_FREEZE', payload: { frozen: Boolean(payload?.frozen) } },
        });
      } else if (command === 'NUKE_TRACK' && typeof payload?.queueItemId === 'string') {
        sendEvent({
          type: 'ADMIN_COMMAND',
          payload: {
            command: 'NUKE_TRACK',
            payload: { queueItemId: payload.queueItemId, banTrack: Boolean(payload.banTrack) },
          },
        });
      }
      return;
    }
    onAdminAction?.(command, payload);
  };

  return (
    <section
      id="live-room"
      aria-labelledby="live-queue-heading"
      className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--wp-border)] pb-4">
        <div>
          <p className="text-xs font-medium text-[var(--wp-text-secondary)]">
            Real-Time Venue Room · {connectionState === 'connected' ? 'WebSocket synced' : `Socket ${connectionState}`}
            <span aria-hidden="true"> · </span>
            {role === 'guest' ? 'Guest session' : role === 'admin' ? 'Admin control' : 'Live viewer'}
          </p>
          <h2 id="live-queue-heading" className="mt-1 text-xl font-bold text-[var(--wp-text-primary)]">
            Now Playing &amp; Live Queue
          </h2>
        </div>

        {(isAdminSignedIn || isAdminSocket) && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => triggerAdmin('TOGGLE_FREEZE', { frozen: !queueFrozen })}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                queueFrozen
                  ? 'border-[var(--wp-accent)] bg-[var(--wp-accent)] text-[var(--wp-accent-ink)]'
                  : 'border-[var(--wp-border-strong)] text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)]'
              }`}
            >
              {queueFrozen ? <Unlock className="h-3.5 w-3.5" aria-hidden="true" /> : <Lock className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{queueFrozen ? 'Unfreeze Queue' : 'Freeze Queue'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Market Crash Active Banner */}
      {crashActive && crashUntil ? (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--wp-positive-bg)] px-4 py-3 text-sm text-[var(--wp-positive-ink)]"
        >
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="font-semibold">
              Market Crash Live! Priority Play is locked at {formatPaiseToRupees(ticker?.crashPaise ?? 1500)} with zero surge spikes.
            </span>
          </div>
          <span className="font-mono text-xs font-bold tabular-nums">
            Ends in {formatCountdown(crashUntil - nowMs)}
          </span>
        </div>
      ) : null}

      {/* Live Aux Wars Auction & Counter-Bid Countdown Widget */}
      <AuxWarBattleWidget
        canBid={isGuest && !queueFrozen}
        className="mt-4"
      />

      {/* Live Toast Feedback */}
      {toast ? (
        <div
          role="alert"
          className={`mt-4 flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm ${
            toast.tone === 'error'
              ? 'bg-[var(--wp-accent)]/12 text-[var(--wp-text-primary)] border border-[var(--wp-accent)]/35'
              : 'bg-[var(--wp-positive-bg)] text-[var(--wp-positive-ink)]'
          }`}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={clearToast}
            aria-label="Dismiss notification"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {queueFrozen ? (
        <div className="mt-4 rounded-xl bg-[var(--wp-info-bg)] px-4 py-3 text-sm text-[var(--wp-info-ink)]">
          Queue is paused by the venue host. Existing tracks continue playing while new guest adds are temporarily held.
        </div>
      ) : null}

      {/* Now Playing Card */}
      <div className="mt-5 rounded-xl bg-[var(--wp-bg-canvas)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--wp-text-secondary)]">
          <span>Now Playing</span>
          <span className="font-mono tabular-nums">
            Democracy Skip: {skipVoteCount} / {skipVoteThreshold} tables
          </span>
        </div>

        {nowPlaying ? (
          <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="truncate font-display text-xl font-bold text-[var(--wp-text-primary)]">
                {nowPlaying.title}
              </p>
              <p className="mt-0.5 truncate text-sm text-[var(--wp-text-secondary)]">
                {nowPlaying.artist}
                <span aria-hidden="true"> · </span>
                {nowPlaying.tier === 'FALLBACK' ? (
                  <span className="font-medium text-[var(--wp-positive)]">House Auto-Fallback</span>
                ) : (
                  <>Queued by Table {nowPlaying.tableCode}</>
                )}
                {nowPlaying.tier === 'PRIORITY' ? (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono font-semibold text-[var(--wp-ticker)]">
                      Priority {formatPaiseToRupees(nowPlaying.bidPaise)}
                    </span>
                  </>
                ) : null}
                <span aria-hidden="true"> · </span>
                <span className="font-mono tabular-nums">{formatDuration(nowPlaying.durationMs)}</span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isGuest ? (
                <button
                  type="button"
                  onClick={() =>
                    sendEvent({
                      type: 'VOTE_SKIP_CURRENT',
                      payload: { queueItemId: nowPlaying.id },
                    })
                  }
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--wp-text-primary)] transition-colors hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <SkipForward className="h-4 w-4" aria-hidden="true" />
                  <span>Vote Skip ({skipVoteCount}/{skipVoteThreshold})</span>
                </button>
              ) : null}

              {(isAdminSignedIn || isAdminSocket) ? (
                <>
                  <button
                    type="button"
                    onClick={() => triggerAdmin('SKIP_TRACK')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <SkipForward className="h-4 w-4" aria-hidden="true" />
                    <span>Skip</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerAdmin('NUKE_TRACK', { queueItemId: nowPlaying.id, banTrack: false })
                    }
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--wp-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Nuke</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerAdmin('NUKE_TRACK', { queueItemId: nowPlaying.id, banTrack: true })
                    }
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--wp-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-accent)] hover:bg-[var(--wp-accent)]/10 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Ban className="h-4 w-4" aria-hidden="true" />
                    <span>Nuke &amp; Ban</span>
                  </button>
                </>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="mt-3 text-sm text-[var(--wp-text-secondary)]">
            The turntable is idle. Join an open table below and queue a track from the curated catalog to start playback.
          </p>
        )}

        {/* Guest Emoji Reaction Dock + Live Bursts */}
        {(isGuest || reactions.length > 0) ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--wp-border)] pt-3.5">
            {isGuest ? (
              <div className="flex items-center gap-1.5" role="group" aria-label="Send live TV reaction">
                <span className="mr-1 text-xs text-[var(--wp-text-secondary)]">React:</span>
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => sendEvent({ type: 'REACTION_SEND', payload: { emoji } })}
                    aria-label={`Send ${emoji} reaction`}
                    className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] text-base transition-transform hover:scale-105 active:scale-95 cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            ) : (
              <span className="text-xs text-[var(--wp-text-secondary)]">Live TV Reactions</span>
            )}

            {reactions.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--wp-text-secondary)]">
                {reactions.slice(-5).map((r) => (
                  <span key={r.id} className="font-mono">
                    {r.emoji} {r.tableCode}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Up Next Sorted Queue */}
      <div className="mt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--wp-text-primary)]">
            Up Next ({queue.length})
          </h3>
          <span className="text-xs text-[var(--wp-text-secondary)]">
            Priority bids first · Standard lane sorted by upvotes
          </span>
        </div>

        {queue.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--wp-text-secondary)]">
            No songs waiting in the queue yet.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--wp-border)]">
            {queue.map((item, idx) => {
              const isTopPriority = idx === 0 && item.tier === 'PRIORITY';
              const canOutbidItem =
                isGuest &&
                !queueFrozen &&
                outbidCalc.canOutbid &&
                !(isTopPriority && item.addedBySessionId === sessionState?.id);

              return (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-6 shrink-0 text-right font-mono text-xs tabular-nums text-[var(--wp-text-secondary)]">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[var(--wp-text-primary)]">
                        {item.title}
                      </p>
                      <p className="truncate text-xs text-[var(--wp-text-secondary)]">
                        {item.artist}
                        <span aria-hidden="true"> · </span>
                        Table {item.tableCode}
                        <span aria-hidden="true"> · </span>
                        {item.tier === 'PRIORITY' ? (
                          <span className="font-mono font-semibold text-[var(--wp-ticker)]">
                            Priority {formatPaiseToRupees(item.bidPaise)}
                          </span>
                        ) : (
                          <span>Standard lane</span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.tier === 'STANDARD' && isGuest ? (
                      <button
                        type="button"
                        onClick={() => toggleUpvoteOptimistic(item.id)}
                        aria-label={`Upvote ${item.title}`}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 py-1.5 font-mono text-xs font-semibold tabular-nums text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                      >
                        <ThumbsUp className="h-3.5 w-3.5 text-[var(--wp-positive)]" aria-hidden="true" />
                        <span>{item.upvotes}</span>
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-[var(--wp-text-secondary)]">
                        {item.tier === 'PRIORITY' ? (
                          <Flame className="h-3.5 w-3.5 text-[var(--wp-ticker)]" aria-hidden="true" />
                        ) : (
                          <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>{item.tier === 'PRIORITY' ? formatPaiseToRupees(item.bidPaise) : item.upvotes}</span>
                      </span>
                    )}

                    {canOutbidItem ? (
                      <button
                        type="button"
                        onClick={() => openOutbidModal(item)}
                        aria-label={`Outbid ${item.title} to #1 for ${formatPaiseToRupees(outbidCalc.minBidPaise)}`}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--wp-ticker)]/14 px-3 py-1.5 font-mono text-xs font-semibold tabular-nums text-[var(--wp-ticker)] transition-colors hover:bg-[var(--wp-ticker)]/24 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Outbid {formatPaiseToRupees(outbidCalc.minBidPaise)}</span>
                      </button>
                    ) : null}

                    {(isAdminSignedIn || isAdminSocket) ? (
                      <button
                        type="button"
                        onClick={() =>
                          triggerAdmin('NUKE_TRACK', { queueItemId: item.id, banTrack: false })
                        }
                        aria-label={`Remove ${item.title} from queue`}
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[var(--wp-border-strong)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-accent)] cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
