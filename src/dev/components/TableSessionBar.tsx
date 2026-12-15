import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, LogOut, Users } from 'lucide-react';
import { useRoomStore } from '../../stores/roomStore';

interface PublicOpenTable {
  tableCode: string;
  openedAt: number;
}

interface TableSessionBarProps {
  venueSlug: string;
  refreshSignal: number;
}

export function TableSessionBar({ venueSlug, refreshSignal }: TableSessionBarProps) {
  const role = useRoomStore((s) => s.role);
  const sessionState = useRoomStore((s) => s.sessionState);
  const config = useRoomStore((s) => s.config);
  const connectRoom = useRoomStore((s) => s.connectRoom);
  const leaveGuestTable = useRoomStore((s) => s.leaveGuestTable);
  const setInfoToast = useRoomStore((s) => s.setInfoToast);

  const [openTables, setOpenTables] = useState<PublicOpenTable[]>([]);
  const [tableCode, setTableCode] = useState('T1');
  const [pin, setPin] = useState('');
  const [joining, setJoining] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function fetchTables() {
      const res = await fetch(`/api/venues/${venueSlug}/tables`);
      if (!res.ok || cancelled) return;
      const body = (await res.json()) as { tables: PublicOpenTable[] };
      setOpenTables(body.tables ?? []);
      if (body.tables?.length && !body.tables.some((t) => t.tableCode === tableCode)) {
        setTableCode(body.tables[0].tableCode);
      }
    }
    void fetchTables();
    return () => {
      cancelled = true;
    };
  }, [venueSlug, refreshSignal]);

  const handleJoin = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const trimmedCode = tableCode.trim().toUpperCase();
    const trimmedPin = pin.trim();

    if (!trimmedCode) {
      setErrorMsg('Select or enter a table code.');
      return;
    }
    if (!/^\d{4}$/.test(trimmedPin)) {
      setErrorMsg('Enter the 4-digit PIN from your table tent.');
      return;
    }

    setJoining(true);
    try {
      const res = await fetch(`/api/venues/${venueSlug}/tables/${encodeURIComponent(trimmedCode)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: trimmedPin }),
      });

      const body = (await res.json()) as {
        session?: { tableCode: string };
        guestToken?: string;
        error?: { message?: string };
      };

      if (!res.ok || !body.guestToken || !body.session) {
        setErrorMsg(body.error?.message ?? 'Could not join table.');
        return;
      }

      setPin('');
      connectRoom({
        venueSlug,
        role: 'guest',
        token: body.guestToken,
        tableCode: body.session.tableCode,
      });
      setInfoToast(`Joined Table ${body.session.tableCode}. You can now queue songs and vote.`);
    } catch {
      setErrorMsg('Network error joining table.');
    } finally {
      setJoining(false);
    }
  };

  const freeQuota = config?.freeQuotaPerHour ?? 2;
  const freeUsed = sessionState?.freeAddsUsed ?? 0;
  const freeRemaining = Math.max(0, freeQuota - freeUsed);

  return (
    <section
      id="table-join"
      aria-labelledby="table-join-heading"
      className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--wp-border)] pb-4">
        <div>
          <p className="text-xs font-medium text-[var(--wp-text-secondary)]">
            Guest Table Session · 4-Digit Rotating PIN
          </p>
          <h2 id="table-join-heading" className="mt-1 text-xl font-bold text-[var(--wp-text-primary)]">
            {role === 'guest' && sessionState ? `Seated at Table ${sessionState.tableCode}` : 'Join Your Table'}
          </h2>
        </div>

        {role === 'guest' && sessionState ? (
          <button
            type="button"
            onClick={leaveGuestTable}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--wp-border-strong)] px-4 py-2 text-sm font-medium text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Leave table</span>
          </button>
        ) : null}
      </div>

      {role === 'guest' && sessionState ? (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--wp-positive-bg)] px-4 py-3.5 text-sm text-[var(--wp-positive-ink)]">
            <div className="flex items-center gap-2.5">
              <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="font-semibold">
                Table {sessionState.tableCode} connected · {freeRemaining} of {freeQuota} free queue adds left this hour
              </span>
            </div>
            <span className="font-mono text-xs tabular-nums">
              15m cooldown between free adds
            </span>
          </div>
          <p className="text-xs text-[var(--wp-text-secondary)]">
            Every device seated at Table {sessionState.tableCode} shares this session quota, cooldown, and single upvote/skip vote per track.
          </p>
        </div>
      ) : (
        <form onSubmit={handleJoin} className="mt-5 space-y-4" noValidate>
          {openTables.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Active open tables">
              <span className="mr-1 text-xs text-[var(--wp-text-secondary)]">Open tables:</span>
              {openTables.map((t) => {
                const selected = tableCode.toUpperCase() === t.tableCode;
                return (
                  <button
                    key={t.tableCode}
                    type="button"
                    onClick={() => setTableCode(t.tableCode)}
                    aria-pressed={selected}
                    className={`min-h-[36px] rounded-lg px-3 py-1.5 font-mono text-xs font-semibold transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[var(--wp-accent)] text-[var(--wp-accent-ink)]'
                        : 'bg-[var(--wp-bg-subtle)] text-[var(--wp-text-primary)]'
                    }`}
                  >
                    {t.tableCode}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl bg-[var(--wp-info-bg)] px-4 py-3 text-sm text-[var(--wp-info-ink)]">
              No tables are open yet. Sign in as Venue Admin below and click <strong>Open Table</strong> to issue a 4-digit Table PIN.
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="guest-table-code" className="block text-sm font-medium text-[var(--wp-text-primary)]">
                Table Code
              </label>
              <input
                id="guest-table-code"
                type="text"
                value={tableCode}
                onChange={(e) => setTableCode(e.target.value.toUpperCase())}
                placeholder="T1"
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3.5 py-2 font-mono text-sm text-[var(--wp-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--wp-accent)]"
              />
            </div>

            <div>
              <label htmlFor="guest-table-pin" className="block text-sm font-medium text-[var(--wp-text-primary)]">
                4-Digit Table PIN
              </label>
              <input
                id="guest-table-pin"
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="e.g. 7249"
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3.5 py-2 font-mono text-sm tracking-widest text-[var(--wp-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--wp-accent)]"
              />
            </div>
          </div>

          {errorMsg ? (
            <p role="alert" className="text-sm font-medium text-[var(--wp-accent)]">
              {errorMsg}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={joining}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--wp-accent)] px-5 py-2.5 text-sm font-semibold text-[var(--wp-accent-ink)] transition-colors hover:bg-[var(--wp-accent-hover)] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            <span>{joining ? 'Verifying PIN…' : 'Join table'}</span>
          </button>
        </form>
      )}
    </section>
  );
}
