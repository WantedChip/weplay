import { AlertTriangle, LogOut, Receipt, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { formatPaiseToRupees, QUOTA_DEFAULTS } from '../../shared/constants';
import { useRoomStore } from '../../stores/roomStore';

interface TableBillDrawerProps {
  open: boolean;
  onClose: () => void;
  onLeaveTable?: () => void;
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function actionLabel(actionType: string): string {
  switch (actionType) {
    case 'PRIORITY_SKIP':
      return 'Priority Play';
    case 'AUX_OUTBID':
      return 'Aux Outbid';
    case 'DEDICATION':
      return 'TV Shoutout';
    default:
      return actionType;
  }
}

export function TableBillDrawer({ open, onClose, onLeaveTable }: TableBillDrawerProps) {
  const sessionState = useRoomStore((s) => s.sessionState);
  const tableLedger = useRoomStore((s) => s.tableLedger);
  const config = useRoomStore((s) => s.config);
  const leaveGuestTable = useRoomStore((s) => s.leaveGuestTable);

  if (!open) {
    return null;
  }

  const spendCapPaise = config?.tableSpendCapPaise ?? QUOTA_DEFAULTS.TABLE_SPEND_CAP_PAISE;
  const totalSpent = sessionState?.totalSpentPaise ?? 0;
  const pct = Math.min(100, Math.round((totalSpent / Math.max(1, spendCapPaise)) * 100));
  const softWarning = totalSpent >= QUOTA_DEFAULTS.TABLE_SOFT_WARN_PAISE;

  const handleLeave = () => {
    leaveGuestTable();
    onLeaveTable?.();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="table-bill-drawer-title"
        className="flex max-h-[84vh] w-full max-w-lg flex-col rounded-t-2xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--wp-border)] px-5 py-4">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--wp-text-secondary)]">
              <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Live Venue Table Bill</span>
            </p>
            <h2
              id="table-bill-drawer-title"
              className="mt-1 font-display text-xl font-bold text-[var(--wp-text-primary)]"
            >
              {sessionState ? `Table ${sessionState.tableCode}` : 'Not Seated'}
            </h2>
          </div>

          <div className="flex items-center gap-3">
            {sessionState ? (
              <div className="text-right">
                <p className="font-display text-2xl font-extrabold tabular-nums text-[var(--wp-text-primary)]">
                  {formatPaiseToRupees(totalSpent)}
                </p>
                <p className="font-mono text-[11px] tabular-nums text-[var(--wp-text-secondary)]">
                  Cap {formatPaiseToRupees(spendCapPaise)}
                </p>
              </div>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close table bill"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--wp-border)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)] cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {!sessionState ? (
            <p className="py-8 text-center text-sm text-[var(--wp-text-secondary)]">
              Enter your 4-digit Table PIN to view live billing items and spend cap.
            </p>
          ) : (
            <>
              <div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--wp-bg-subtle)]">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: softWarning ? 'var(--wp-accent)' : 'var(--wp-ticker)',
                    }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--wp-text-secondary)]">
                  <span>{pct}% of table spend limit used</span>
                  {sessionState.termsAcceptedAt ? (
                    <span className="inline-flex items-center gap-1 text-[var(--wp-positive)]">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Billing consent confirmed</span>
                    </span>
                  ) : (
                    <span>Consent requested on first paid action</span>
                  )}
                </div>
                {softWarning ? (
                  <p className="mt-2.5 flex items-center gap-1.5 rounded-xl bg-[var(--wp-accent)]/10 px-3 py-2 text-xs font-medium text-[var(--wp-accent)]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Heads up: Table {sessionState.tableCode} is at {pct}% of its{' '}
                      {formatPaiseToRupees(spendCapPaise)} spend cap.
                    </span>
                  </p>
                ) : null}
              </div>

              {tableLedger.length === 0 ? (
                <p className="mt-6 rounded-xl bg-[var(--wp-bg-canvas)] px-4 py-6 text-center text-xs text-[var(--wp-text-secondary)]">
                  No paid items yet. Standard queue requests are always free (up to{' '}
                  {config?.freeQuotaPerHour ?? QUOTA_DEFAULTS.FREE_QUOTA_PER_HOUR}/hr).
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-[var(--wp-border)]">
                  {tableLedger.map((entry) => {
                    const isRefunded = entry.status === 'REFUNDED';
                    return (
                      <li
                        key={entry.id}
                        className="flex items-start justify-between gap-3 py-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p
                            className={`truncate font-semibold ${
                              isRefunded
                                ? 'line-through text-[var(--wp-text-secondary)]'
                                : 'text-[var(--wp-text-primary)]'
                            }`}
                          >
                            {entry.description}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--wp-text-secondary)]">
                            {formatTime(entry.createdAt)}
                            <span aria-hidden="true"> · </span>
                            {actionLabel(entry.actionType)}
                            {isRefunded ? (
                              <span className="ml-1.5 inline-flex items-center gap-0.5 font-semibold text-[var(--wp-positive)]">
                                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                Refunded
                              </span>
                            ) : null}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 font-mono text-sm font-semibold tabular-nums ${
                            isRefunded
                              ? 'line-through text-[var(--wp-text-secondary)]'
                              : 'text-[var(--wp-text-primary)]'
                          }`}
                        >
                          {formatPaiseToRupees(entry.amountPaise)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>

        {sessionState ? (
          <div className="flex items-center justify-between gap-3 border-t border-[var(--wp-border)] px-5 py-3.5">
            <span className="text-xs text-[var(--wp-text-secondary)]">
              Settled with venue staff at checkout
            </span>
            <button
              type="button"
              onClick={handleLeave}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Leave Table</span>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
