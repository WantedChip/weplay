import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Flame, Megaphone, RefreshCw, ShieldAlert, X, Zap } from 'lucide-react';
import { computeCountdownState } from '../../shared/auxTimer';
import { formatPaiseToRupees, PRICING_DEFAULTS, QUOTA_DEFAULTS } from '../../shared/constants';
import { validateDedicationMessage } from '../../shared/profanity';
import { useRoomStore } from '../../stores/roomStore';
import { AuxWarCountdown, useSmoothNow } from './AuxWarCountdown';

export function PriceLockModal() {
  const pendingModal = useRoomStore((s) => s.pendingModal);
  const activeQuote = useRoomStore((s) => s.activeQuote);
  const sessionState = useRoomStore((s) => s.sessionState);
  const config = useRoomStore((s) => s.config);
  const sendEvent = useRoomStore((s) => s.sendEvent);
  const closePriceModal = useRoomStore((s) => s.closePriceModal);

  const prefersReducedMotion = useReducedMotion();
  const nowMs = useSmoothNow(Boolean(pendingModal && activeQuote), 50);
  const [termsChecked, setTermsChecked] = useState(false);
  const [dedicationText, setDedicationText] = useState('');

  useEffect(() => {
    if (!pendingModal) {
      setTermsChecked(false);
      setDedicationText('');
    }
  }, [pendingModal]);

  if (!pendingModal || !sessionState) {
    return null;
  }

  const isOutbid = pendingModal.kind === 'AUX_OUTBID';
  const isDedication = pendingModal.kind === 'DEDICATION';

  const title = isOutbid
    ? pendingModal.item.title
    : isDedication
      ? pendingModal.trackTitle
        ? `Shoutout for “${pendingModal.trackTitle}”`
        : 'Live Big-Screen TV Shoutout'
      : pendingModal.track.title;

  const artist = isOutbid
    ? pendingModal.item.artist
    : isDedication
      ? `Shown on the venue TV after quick staff approval · Table ${sessionState.tableCode}`
      : pendingModal.track.artist;

  const countdown = activeQuote
    ? computeCountdownState({
        expiresAtMs: activeQuote.expiresAt,
        totalDurationMs: PRICING_DEFAULTS.QUOTE_TTL_MS,
        nowMs,
        mode: 'price-lock',
      })
    : null;

  const isExpired = Boolean(activeQuote && countdown?.urgency === 'EXPIRED');
  const isCritical = Boolean(activeQuote && countdown?.urgency === 'CRITICAL');

  // For own priority item counter-bid, show actual incremental charge
  const chargePaise =
    activeQuote &&
    isOutbid &&
    pendingModal.item.tier === 'PRIORITY' &&
    pendingModal.item.addedBySessionId === sessionState.id
      ? Math.max(0, activeQuote.pricePaise - pendingModal.item.bidPaise)
      : (activeQuote?.pricePaise ?? 0);

  const spendCapPaise = config?.tableSpendCapPaise ?? QUOTA_DEFAULTS.TABLE_SPEND_CAP_PAISE;
  const projectedTotalPaise = sessionState.totalSpentPaise + chargePaise;
  const exceedsCap = activeQuote !== null && projectedTotalPaise > spendCapPaise;
  const needsTerms = sessionState.termsAcceptedAt === null;

  const dedicationValidation = isDedication ? validateDedicationMessage(dedicationText) : null;
  const dedicationInvalid = isDedication && !dedicationValidation?.valid;

  const canConfirm =
    Boolean(activeQuote) &&
    !isExpired &&
    !exceedsCap &&
    !dedicationInvalid &&
    (!needsTerms || termsChecked);

  const handleRefreshQuote = () => {
    useRoomStore.getState().clearActiveQuote();
    if (isOutbid) {
      sendEvent({
        type: 'PRICE_QUOTE_REQUEST',
        payload: { actionType: 'AUX_OUTBID', targetQueueItemId: pendingModal.item.id },
      });
    } else if (isDedication) {
      sendEvent({
        type: 'PRICE_QUOTE_REQUEST',
        payload: { actionType: 'DEDICATION' },
      });
    } else {
      sendEvent({
        type: 'PRICE_QUOTE_REQUEST',
        payload: { actionType: 'PRIORITY_SKIP' },
      });
    }
  };

  const handleConfirm = () => {
    if (!activeQuote || !canConfirm) return;
    if (isOutbid) {
      sendEvent({
        type: 'AUX_OUTBID',
        payload: {
          quoteId: activeQuote.quoteId,
          queueItemId: pendingModal.item.id,
          acceptTerms: needsTerms ? termsChecked : undefined,
        },
      });
    } else if (isDedication) {
      sendEvent({
        type: 'DEDICATION_SUBMIT',
        payload: {
          quoteId: activeQuote.quoteId,
          queueItemId: pendingModal.queueItemId,
          message: dedicationText.trim(),
          acceptTerms: needsTerms ? termsChecked : undefined,
        },
      });
      useRoomStore.getState().setInfoToast('Shoutout submitted! Waiting for quick venue staff approval.');
    } else {
      sendEvent({
        type: 'QUEUE_ADD_PRIORITY',
        payload: {
          quoteId: activeQuote.quoteId,
          spotifyTrackId: pendingModal.track.spotifyTrackId,
          acceptTerms: needsTerms ? termsChecked : undefined,
        },
      });
    }
    closePriceModal();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) closePriceModal();
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="price-lock-title"
        initial={prefersReducedMotion ? false : { opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        className={`w-full max-w-md rounded-2xl border bg-[var(--wp-bg-surface)] p-6 shadow-2xl transition-colors ${
          isCritical ? 'border-[#E94F37]' : 'border-[var(--wp-border-strong)]'
        }`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--wp-border)] pb-4">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--wp-ticker)]">
              {isOutbid ? (
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              ) : isDedication ? (
                <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {isOutbid
                  ? 'Aux War Outbid · Claim #1 Next'
                  : isDedication
                    ? 'Paid Dedication · Live TV Banner'
                    : 'Priority Play · Jump to Top'}
              </span>
            </p>
            <h3 id="price-lock-title" className="mt-1 truncate font-display text-xl font-bold text-[var(--wp-text-primary)]">
              {title}
            </h3>
            <p className="truncate text-xs text-[var(--wp-text-secondary)]">{artist}</p>
          </div>
          <button
            type="button"
            onClick={closePriceModal}
            aria-label="Close price lock confirmation"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--wp-border)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Optional Dedication Message Composer */}
        {isDedication ? (
          <div className="mt-4">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="dedication-message" className="font-semibold text-[var(--wp-text-primary)]">
                Your TV Shoutout Message
              </label>
              <span
                className={`font-mono tabular-nums ${
                  dedicationText.trim().length > QUOTA_DEFAULTS.DEDICATION_MAX_CHARS
                    ? 'text-[var(--wp-accent)]'
                    : 'text-[var(--wp-text-secondary)]'
                }`}
              >
                {dedicationText.trim().length}/{QUOTA_DEFAULTS.DEDICATION_MAX_CHARS}
              </span>
            </div>
            <textarea
              id="dedication-message"
              rows={2}
              maxLength={QUOTA_DEFAULTS.DEDICATION_MAX_CHARS}
              value={dedicationText}
              onChange={(e) => setDedicationText(e.target.value)}
              placeholder="Happy Birthday Rohan from Table 4! Cheers!"
              className="mt-1.5 w-full rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3.5 py-2.5 text-sm text-[var(--wp-text-primary)] placeholder:text-[var(--wp-text-secondary)]/70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--wp-accent)]"
            />
            {dedicationText.trim().length > 0 && dedicationValidation && !dedicationValidation.valid ? (
              <p role="alert" className="mt-1.5 text-xs font-medium text-[var(--wp-accent)]">
                {dedicationValidation.message}
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-[var(--wp-text-secondary)]">
                Automatically refunded in full if staff rejects the shoutout.
              </p>
            )}
          </div>
        ) : null}

        {/* Locked Price & Real-Time Animated 30-Second Countdown */}
        <div
          className={`mt-4 rounded-xl border p-4 transition-colors ${
            isCritical
              ? 'border-[#E94F37]/50 bg-[#E94F37]/6'
              : 'border-[var(--wp-border)] bg-[var(--wp-bg-canvas)]'
          }`}
        >
          {!activeQuote ? (
            <p className="text-sm text-[var(--wp-text-secondary)]">Locking live market price…</p>
          ) : (
            <>
              <div className="mb-3 flex items-baseline justify-between gap-3 border-b border-[var(--wp-border)] pb-3">
                <div>
                  <p className="text-xs text-[var(--wp-text-secondary)]">
                    {isOutbid
                      ? 'Locked Winning Bid'
                      : isDedication
                        ? 'Locked Shoutout Fee'
                        : 'Locked Priority Price'}
                  </p>
                  <p className="mt-1 font-display text-3xl font-extrabold tabular-nums text-[var(--wp-ticker)]">
                    {formatPaiseToRupees(activeQuote.pricePaise)}
                  </p>
                  {chargePaise !== activeQuote.pricePaise ? (
                    <p className="mt-0.5 font-mono text-xs text-[var(--wp-positive)]">
                      Counter-bid top-up charge: {formatPaiseToRupees(chargePaise)}
                    </p>
                  ) : null}
                </div>

                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--wp-text-secondary)]">
                  30s Lock
                </span>
              </div>

              <AuxWarCountdown
                expiresAtMs={activeQuote.expiresAt}
                totalDurationMs={PRICING_DEFAULTS.QUOTE_TTL_MS}
                mode="price-lock"
                variant="ring"
              />
            </>
          )}
        </div>

        {/* Table Bill Impact */}
        <div className="mt-4 flex items-center justify-between text-xs text-[var(--wp-text-secondary)]">
          <span>Table {sessionState.tableCode} Bill after confirm</span>
          <span className="font-mono font-semibold tabular-nums text-[var(--wp-text-primary)]">
            {formatPaiseToRupees(projectedTotalPaise)} / {formatPaiseToRupees(spendCapPaise)} cap
          </span>
        </div>

        {exceedsCap ? (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-xl border border-[var(--wp-accent)]/40 bg-[var(--wp-accent)]/10 px-3.5 py-2.5 text-xs text-[var(--wp-text-primary)]"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--wp-accent)]" aria-hidden="true" />
            <span>
              This action exceeds Table {sessionState.tableCode}&apos;s {formatPaiseToRupees(spendCapPaise)} spend cap. Ask venue staff to adjust your table limit.
            </span>
          </div>
        ) : null}

        {/* Mandatory One-Time Table Billing T&C Consent */}
        {needsTerms ? (
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] p-3.5 text-xs leading-relaxed text-[var(--wp-text-primary)]">
            <input
              type="checkbox"
              checked={termsChecked}
              onChange={(e) => setTermsChecked(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--wp-accent)]"
            />
            <span>
              <strong>Table Billing Consent:</strong> Charges will be added to{' '}
              <strong>Table {sessionState.tableCode}&apos;s</strong> final venue bill.
            </span>
          </label>
        ) : (
          <p className="mt-3 text-xs text-[var(--wp-text-secondary)]">
            Added directly to Table {sessionState.tableCode}&apos;s live venue bill.{' '}
            {isDedication
              ? 'Full refund if rejected by staff.'
              : 'Automatically refunded if nuked or skipped within 45s.'}
          </p>
        )}

        {/* Modal Actions */}
        <div className="mt-5 flex items-center justify-end gap-2.5">
          {isExpired ? (
            <button
              type="button"
              onClick={handleRefreshQuote}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--wp-accent)] px-4 py-2.5 text-sm font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Lock Fresh Quote</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={closePriceModal}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--wp-border-strong)] px-4 py-2.5 text-sm font-medium text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canConfirm}
                onClick={handleConfirm}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--wp-accent)] px-5 py-2.5 text-sm font-semibold text-[var(--wp-accent-ink)] transition-colors hover:bg-[var(--wp-accent-hover)] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
              >
                <span>
                  {activeQuote
                    ? isOutbid
                      ? `Confirm ${formatPaiseToRupees(chargePaise)} Bid`
                      : isDedication
                        ? `Send Shoutout ${formatPaiseToRupees(chargePaise)}`
                        : `Confirm Priority ${formatPaiseToRupees(chargePaise)}`
                    : 'Waiting for Quote…'}
                </span>
              </button>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}
