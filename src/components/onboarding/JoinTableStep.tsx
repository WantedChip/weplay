import { useState, type FormEvent } from 'react';
import { Info } from 'lucide-react';
import { VenueBannerArt } from './OnboardingIllustrations';
import { OnboardingStepper } from './OnboardingStepper';

export interface PublicOpenTable {
  tableCode: string;
  openedAt: number;
}

interface JoinTableStepProps {
  venueName: string;
  venueCity: string;
  tableCode: string;
  openTables?: PublicOpenTable[];
  onTableCodeChange?: (code: string) => void;
  pin: string;
  onPinChange: (pin: string) => void;
  pinError: string | null;
  joining: boolean;
  onSubmit: (e: FormEvent) => void;
  onBack: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
}

export function JoinTableStep({
  venueName,
  venueCity,
  tableCode,
  openTables = [],
  onTableCodeChange,
  pin,
  onPinChange,
  pinError,
  joining,
  onSubmit,
  onBack,
  secondaryActionLabel,
  onSecondaryAction,
}: JoinTableStepProps) {
  const [focused, setFocused] = useState(false);

  const activeBoxIndex = Math.min(3, pin.length);

  return (
    <section
      aria-labelledby="join-table-heading"
      className="flex flex-1 flex-col justify-between gap-6"
    >
      <div className="space-y-5">
        <OnboardingStepper currentStep={2} onBack={onBack} backLabel="Back to intro slides" />

        <VenueBannerArt venueName={venueName} venueCity={venueCity} tableCode={tableCode} />

        <div className="space-y-1.5 text-center sm:text-left">
          <h1
            id="join-table-heading"
            className="font-display text-3xl font-extrabold tracking-tight text-[var(--wp-text-primary)]"
          >
            Join your table
          </h1>
          <p className="text-sm leading-relaxed text-[var(--wp-text-secondary)]">
            Enter the 4-digit table PIN to start queuing songs.
          </p>
        </div>

        {/* Optional quick open-table selector when venue has open tables */}
        {openTables.length > 1 && onTableCodeChange ? (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Select open table">
            <span className="mr-1 text-xs font-medium text-[var(--wp-text-secondary)]">
              Table:
            </span>
            {openTables.map((t) => {
              const selected = t.tableCode.toUpperCase() === tableCode.toUpperCase();
              return (
                <button
                  key={t.tableCode}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onTableCodeChange(t.tableCode)}
                  className={`min-h-[32px] rounded-lg px-2.5 py-1 font-mono text-xs font-semibold transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[var(--wp-accent)] text-[var(--wp-accent-ink)]'
                      : 'border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)]'
                  }`}
                >
                  {t.tableCode}
                </button>
              );
            })}
          </div>
        ) : null}

        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div>
            <label htmlFor="guest-table-pin" className="sr-only">
              4-digit Table PIN
            </label>
            <p id="pin-format-hint" className="sr-only">
              Enter the 4-digit numeric PIN printed on your table tent.
            </p>

            {/* Single accessible numeric input overlaid on 4 visual digit cells */}
            <div className="relative mx-auto grid max-w-[320px] grid-cols-4 gap-3 sm:max-w-none">
              <input
                id="guest-table-pin"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                autoComplete="one-time-code"
                aria-describedby="pin-format-hint"
                aria-invalid={Boolean(pinError)}
                value={pin}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onChange={(e) => onPinChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="absolute inset-0 z-10 h-full w-full cursor-pointer bg-transparent text-transparent caret-transparent selection:bg-transparent focus:outline-none"
              />

              {[0, 1, 2, 3].map((idx) => {
                const digit = pin[idx] ?? '';
                const isActiveCell = focused && idx === activeBoxIndex;
                return (
                  <div
                    key={idx}
                    aria-hidden="true"
                    className={`flex h-16 items-center justify-center rounded-2xl border bg-[var(--wp-bg-surface)] font-display text-2xl font-extrabold tabular-nums transition-colors ${
                      pinError
                        ? 'border-[var(--wp-accent)] ring-1 ring-[var(--wp-accent)]/40'
                        : isActiveCell
                          ? 'border-[var(--wp-accent)] ring-2 ring-[var(--wp-accent)]/35'
                          : digit
                            ? 'border-[var(--wp-border-strong)] text-[var(--wp-text-primary)]'
                            : 'border-[var(--wp-border-strong)] text-[var(--wp-text-secondary)]'
                    }`}
                  >
                    {digit ? (
                      <span className="text-[var(--wp-text-primary)]">{digit}</span>
                    ) : (
                      <span className="h-2 w-2 rounded-full bg-[var(--wp-border-strong)]" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Info callout banner (Steel Blue tint matching getstarted_screen.png) */}
          <div className="flex items-center gap-3 rounded-2xl bg-[var(--wp-info-bg)] px-4 py-3.5 text-sm text-[var(--wp-info-ink)]">
            <Info className="h-5 w-5 shrink-0 text-[var(--wp-info)]" aria-hidden="true" />
            <p className="font-medium leading-snug">
              Find the 4-digit PIN on your table tent.
            </p>
          </div>

          {pinError ? (
            <p
              role="alert"
              className="rounded-xl border border-[var(--wp-accent)]/35 bg-[var(--wp-accent)]/10 px-3.5 py-2.5 text-xs font-semibold text-[var(--wp-accent)]"
            >
              {pinError}
            </p>
          ) : null}

          <div className="space-y-2.5 pt-1">
            <button
              type="submit"
              disabled={joining}
              data-testid="join-table-submit"
              className="inline-flex min-h-[52px] w-full items-center justify-center rounded-full bg-[var(--wp-accent)] px-6 py-3.5 text-base font-bold text-[var(--wp-accent-ink)] shadow-sm transition-colors hover:bg-[var(--wp-accent-hover)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wp-accent)] cursor-pointer"
            >
              {joining ? 'Joining table…' : 'Join table'}
            </button>

            {secondaryActionLabel && onSecondaryAction ? (
              <button
                type="button"
                onClick={onSecondaryAction}
                className="inline-flex min-h-[40px] w-full items-center justify-center rounded-full px-4 py-2 text-xs font-semibold text-[var(--wp-text-secondary)] transition-colors hover:bg-[var(--wp-bg-subtle)] hover:text-[var(--wp-text-primary)] cursor-pointer"
              >
                {secondaryActionLabel}
              </button>
            ) : null}
          </div>
        </form>
      </div>
    </section>
  );
}
