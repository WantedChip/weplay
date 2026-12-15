import { AlertTriangle, ReceiptText } from 'lucide-react';
import { formatPaiseToRupees, QUOTA_DEFAULTS } from '../../shared/constants';
import { useRoomStore } from '../../stores/roomStore';

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function TableLedgerPanel() {
  const role = useRoomStore((s) => s.role);
  const sessionState = useRoomStore((s) => s.sessionState);
  const tableLedger = useRoomStore((s) => s.tableLedger);
  const config = useRoomStore((s) => s.config);

  if (role !== 'guest' || !sessionState) {
    return null;
  }

  const spendCap = config?.tableSpendCapPaise ?? QUOTA_DEFAULTS.TABLE_SPEND_CAP_PAISE;
  const spent = sessionState.totalSpentPaise;
  const pct = Math.min(100, Math.round((spent / Math.max(1, spendCap)) * 100));
  const softWarning = spent >= QUOTA_DEFAULTS.TABLE_SOFT_WARN_PAISE;

  return (
    <section
      id="table-bill"
      aria-labelledby="table-bill-heading"
      className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--wp-border)] pb-4">
        <div>
          <p className="text-xs font-medium text-[var(--wp-text-secondary)]">
            Live Venue Tab · Table {sessionState.tableCode}
          </p>
          <h2 id="table-bill-heading" className="mt-1 flex items-center gap-2 text-xl font-bold text-[var(--wp-text-primary)]">
            <ReceiptText className="h-5 w-5 text-[var(--wp-ticker)]" aria-hidden="true" />
            <span>Your Table Bill</span>
          </h2>
        </div>

        <div className="text-right">
          <p className="font-display text-2xl font-extrabold tabular-nums text-[var(--wp-text-primary)]">
            {formatPaiseToRupees(spent)}
          </p>
          <p className="font-mono text-xs tabular-nums text-[var(--wp-text-secondary)]">
            Cap {formatPaiseToRupees(spendCap)}
          </p>
        </div>
      </div>

      {/* Spend Cap Meter */}
      <div className="mt-4">
        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--wp-bg-canvas)]">
          <div
            className="h-full transition-all duration-300"
            style={{
              width: `${pct}%`,
              backgroundColor: softWarning ? 'var(--wp-accent)' : 'var(--wp-ticker)',
            }}
          />
        </div>
        {softWarning ? (
          <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-[var(--wp-accent)]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Heads up: Table {sessionState.tableCode} is at {pct}% of its {formatPaiseToRupees(spendCap)} spend cap.
            </span>
          </p>
        ) : null}
      </div>

      {/* Itemized Ledger Entries */}
      {tableLedger.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--wp-text-secondary)]">
          No paid Priority plays or Aux War bids yet. Use Priority Play on any track below to jump the queue.
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--wp-border)]">
          {tableLedger.map((entry) => {
            const refunded = entry.status === 'REFUNDED';
            return (
              <li key={entry.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--wp-text-primary)]">
                    {entry.description}
                  </p>
                  <p className="text-xs text-[var(--wp-text-secondary)]">
                    {formatTime(entry.createdAt)}
                    <span aria-hidden="true"> · </span>
                    <span className={refunded ? 'font-semibold text-[var(--wp-positive)]' : ''}>
                      {refunded
                        ? 'Refunded'
                        : entry.actionType === 'AUX_OUTBID'
                          ? 'Aux War Bid'
                          : entry.actionType === 'DEDICATION'
                            ? 'TV Shoutout'
                            : 'Priority Play'}
                    </span>
                  </p>
                </div>
                <span
                  className={`shrink-0 font-mono text-sm font-semibold tabular-nums ${
                    refunded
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
    </section>
  );
}
