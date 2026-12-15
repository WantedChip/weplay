import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Printer, QrCode, X } from 'lucide-react';
import { VinylDiscMark } from '../../components/VinylDiscMark';

export interface PrintableTableInfo {
  tableCode: string;
  pin?: string | null;
}

interface PrintableTableTentsModalProps {
  open: boolean;
  venueSlug: string;
  venueName: string;
  venueCity: string;
  tables: PrintableTableInfo[];
  onClose: () => void;
}

const DEFAULT_PILOT_TABLES = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'];

export function PrintableTableTentsModal({
  open,
  venueSlug,
  venueName,
  venueCity,
  tables,
  onClose,
}: PrintableTableTentsModalProps) {
  const [qrMap, setQrMap] = useState<Record<string, string>>({});

  const effectiveTables: PrintableTableInfo[] =
    tables.length > 0
      ? tables
      : DEFAULT_PILOT_TABLES.map((code) => ({ tableCode: code, pin: null }));

  const tableKey = effectiveTables.map((t) => t.tableCode).join(',');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    async function buildQrs() {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const next: Record<string, string> = {};
      for (const t of effectiveTables) {
        const url = `${origin}/${venueSlug}/t/${t.tableCode}`;
        try {
          next[t.tableCode] = await QRCode.toDataURL(url, {
            margin: 1,
            width: 240,
            color: { dark: '#1E2022', light: '#FFFFFF' },
          });
        } catch {
          next[t.tableCode] = '';
        }
      }
      if (!cancelled) {
        setQrMap(next);
      }
    }

    void buildQrs();
    return () => {
      cancelled = true;
    };
  }, [open, venueSlug, tableKey]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 print:static print:bg-white print:p-0"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="print-tents-title"
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] shadow-2xl print:max-h-none print:max-w-none print:rounded-none print:border-0 print:shadow-none"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--wp-border)] px-6 py-4 print:hidden">
          <div>
            <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--wp-ticker)]">
              <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pilot Café Ready · Printable PDF</span>
            </p>
            <h3
              id="print-tents-title"
              className="mt-0.5 font-display text-lg font-extrabold text-[var(--wp-text-primary)]"
            >
              Printable Table-Tent QR Cards ({effectiveTables.length} tables)
            </h3>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[var(--wp-accent)] px-4 py-2 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] cursor-pointer"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>Print / Save PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close printable table tents"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--wp-border)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)] cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Printable Table-Tent Grid */}
        <div
          data-testid="printable-table-tents"
          className="flex-1 overflow-y-auto bg-[var(--wp-bg-canvas)] p-6 print:overflow-visible print:bg-white print:p-0"
        >
          <div className="grid gap-5 sm:grid-cols-2 print:grid-cols-2 print:gap-4">
            {effectiveTables.map((t) => {
              const qrDataUrl = qrMap[t.tableCode] ?? '';
              return (
                <article
                  key={t.tableCode}
                  className="break-inside-avoid rounded-2xl border-2 border-dashed border-[#393E41]/35 bg-[#F6F7EB] p-6 text-[#393E41] shadow-sm print:shadow-none"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[#393E41]/15 pb-3">
                    <div className="flex items-center gap-2">
                      <VinylDiscMark size={26} />
                      <div>
                        <p className="font-display text-sm font-extrabold leading-tight">
                          {venueName}
                        </p>
                        <p className="text-[11px] text-[#5B6166]">{venueCity}</p>
                      </div>
                    </div>
                    <span className="font-mono text-lg font-extrabold text-[#E94F37]">
                      TABLE {t.tableCode}
                    </span>
                  </div>

                  <div className="mt-4 flex items-center gap-5">
                    <div className="flex h-36 w-36 shrink-0 items-center justify-center rounded-xl border border-[#393E41]/15 bg-white p-2">
                      {qrDataUrl ? (
                        <img
                          src={qrDataUrl}
                          alt={`QR code for Table ${t.tableCode}`}
                          className="h-full w-full object-contain"
                        />
                      ) : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-display text-base font-extrabold leading-snug">
                        Scan to Control Tonight&apos;s Music
                      </p>
                      <ol className="mt-2 space-y-1 text-xs text-[#5B6166]">
                        <li>1. Scan QR — zero app download</li>
                        <li>2. Enter your 4-digit Table PIN</li>
                        <li>3. Queue free tracks or battle in Aux Wars</li>
                      </ol>

                      <div className="mt-3 rounded-lg border border-[#393E41]/20 bg-white px-3 py-1.5 font-mono text-xs">
                        <span className="text-[#5B6166]">PIN: </span>
                        <strong className="tracking-widest text-[#393E41]">
                          {t.pin ?? '____'}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <p className="mt-4 border-t border-[#393E41]/15 pt-2.5 text-center font-mono text-[10px] text-[#5B6166]">
                    /{venueSlug}/t/{t.tableCode} · Powered by WePlay Social Jukebox
                  </p>
                </article>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
