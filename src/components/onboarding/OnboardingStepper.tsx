import { Check, ChevronLeft } from 'lucide-react';
import { ThemeToggle } from '../ThemeToggle';

interface OnboardingStepperProps {
  /** 1-based active step: 2 = Join Table, 3 = Make the room yours */
  currentStep: 1 | 2 | 3;
  onBack?: () => void;
  backLabel?: string;
}

const STEPS = [
  { step: 1, label: 'Welcome' },
  { step: 2, label: 'Join table' },
  { step: 3, label: 'Room guide' },
] as const;

export function OnboardingStepper({
  currentStep,
  onBack,
  backLabel = 'Back',
}: OnboardingStepperProps) {
  return (
    <header className="flex items-center justify-between gap-3">
      <div className="flex min-w-[44px] items-center">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label={backLabel}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--wp-text-primary)] transition-colors hover:bg-[var(--wp-bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wp-accent)] cursor-pointer"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <nav aria-label="Onboarding progress" className="flex flex-1 items-center justify-center">
        <ol className="flex items-center">
          {STEPS.map((item, idx) => {
            const isComplete = item.step < currentStep;
            const isCurrent = item.step === currentStep;
            return (
              <li key={item.step} className="flex items-center">
                <div
                  aria-current={isCurrent ? 'step' : undefined}
                  aria-label={`Step ${item.step}: ${item.label}${isComplete ? ' (completed)' : isCurrent ? ' (current)' : ''}`}
                  className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                    isComplete
                      ? 'bg-[var(--wp-accent)] text-[var(--wp-accent-ink)]'
                      : isCurrent
                        ? 'border-2 border-[var(--wp-accent)] bg-[var(--wp-bg-canvas)] p-1'
                        : 'border-2 border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)]'
                  }`}
                >
                  {isComplete ? (
                    <Check className="h-3.5 w-3.5 stroke-[3]" aria-hidden="true" />
                  ) : isCurrent ? (
                    <span className="h-full w-full rounded-full bg-[var(--wp-accent)]" />
                  ) : null}
                </div>

                {idx < STEPS.length - 1 ? (
                  <div
                    aria-hidden="true"
                    className={`h-[2px] w-10 sm:w-14 transition-colors ${
                      item.step < currentStep ? 'bg-[var(--wp-accent)]' : 'bg-[var(--wp-border-strong)]'
                    }`}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="flex items-center justify-end">
        <ThemeToggle variant="compact" />
      </div>
    </header>
  );
}
