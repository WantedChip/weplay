import { ArrowRight, Music, Tv, Users, Zap } from 'lucide-react';
import { OnboardingStepper } from './OnboardingStepper';

interface RoomReadyStepProps {
  freeQuotaPerHour?: number;
  onExploreMusic: () => void;
  onBack?: () => void;
}

const FEATURES = [
  {
    title: 'Add songs',
    description: 'Queue your favourites from the venue playlist.',
    icon: Music,
  },
  {
    title: 'Vote together',
    description: 'Upvote songs and decide what plays next.',
    icon: Users,
  },
  {
    title: 'React on the big screen',
    description: 'Send emojis and dedications live to the room.',
    icon: Tv,
  },
] as const;

export function RoomReadyStep({
  freeQuotaPerHour = 2,
  onExploreMusic,
  onBack,
}: RoomReadyStepProps) {
  return (
    <section
      aria-labelledby="room-ready-heading"
      className="flex flex-1 flex-col justify-between gap-6"
    >
      <div className="space-y-6">
        <OnboardingStepper currentStep={3} onBack={onBack} backLabel="Back to join table" />

        <h1
          id="room-ready-heading"
          className="font-display text-3xl font-extrabold leading-tight tracking-tight text-[var(--wp-text-primary)] sm:text-[34px]"
        >
          Make the room yours.
        </h1>

        <ul className="divide-y divide-[var(--wp-border)]">
          {FEATURES.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.title} className="flex items-start gap-4 py-4 first:pt-1 last:pb-1">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[var(--wp-bg-subtle)] text-[var(--wp-accent)]">
                  <Icon className="h-6 w-6" aria-hidden="true" />
                </div>
                <div className="min-w-0 pt-0.5">
                  <h2 className="font-display text-base font-bold text-[var(--wp-text-primary)]">
                    {item.title}
                  </h2>
                  <p className="mt-0.5 text-sm leading-snug text-[var(--wp-text-secondary)]">
                    {item.description}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>

        {/* Willow Green quota callout matching onboarding_screen_4.png */}
        <div className="flex items-center gap-3 rounded-2xl bg-[var(--wp-positive-bg)] px-4 py-3.5 text-sm font-medium text-[var(--wp-positive-ink)]">
          <Zap
            className="h-5 w-5 shrink-0 fill-[var(--wp-positive)] text-[var(--wp-positive)]"
            aria-hidden="true"
          />
          <p className="leading-snug">
            {freeQuotaPerHour} free queue adds per table each hour.
          </p>
        </div>
      </div>

      <button
        type="button"
        data-testid="explore-music-cta"
        onClick={onExploreMusic}
        className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-[var(--wp-accent)] px-6 py-3.5 text-base font-bold text-[var(--wp-accent-ink)] shadow-sm transition-colors hover:bg-[var(--wp-accent-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wp-accent)] cursor-pointer"
      >
        <span>Explore music</span>
        <ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" />
      </button>
    </section>
  );
}
