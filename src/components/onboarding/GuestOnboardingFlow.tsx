import type { FormEvent } from 'react';
import { OnboardingCarousel } from './OnboardingCarousel';
import { JoinTableStep, type PublicOpenTable } from './JoinTableStep';
import { RoomReadyStep } from './RoomReadyStep';

export type OnboardingStage = 'intro' | 'join' | 'ready';

interface GuestOnboardingFlowProps {
  stage: OnboardingStage;
  onStageChange: (next: OnboardingStage) => void;
  venueName: string;
  venueCity: string;
  tableCode: string;
  openTables?: PublicOpenTable[];
  onTableCodeChange?: (code: string) => void;
  pin: string;
  onPinChange: (pin: string) => void;
  pinError: string | null;
  joining: boolean;
  onJoinSubmit: (e: FormEvent) => void;
  freeQuotaPerHour?: number;
  onExploreMusic: () => void;
  secondaryJoinLabel?: string;
  onSecondaryJoinAction?: () => void;
  onBackFromReady?: () => void;
}

export function GuestOnboardingFlow({
  stage,
  onStageChange,
  venueName,
  venueCity,
  tableCode,
  openTables,
  onTableCodeChange,
  pin,
  onPinChange,
  pinError,
  joining,
  onJoinSubmit,
  freeQuotaPerHour,
  onExploreMusic,
  secondaryJoinLabel,
  onSecondaryJoinAction,
  onBackFromReady,
}: GuestOnboardingFlowProps) {
  return (
    <div className="min-h-screen bg-[var(--wp-bg-canvas)] text-[var(--wp-text-primary)] transition-colors duration-200 sm:flex sm:items-center sm:justify-center sm:p-6">
      <main className="mx-auto flex min-h-screen w-full max-w-[430px] flex-col px-5 py-6 sm:min-h-[700px] sm:rounded-[32px] sm:border sm:border-[var(--wp-border)] sm:bg-[var(--wp-bg-canvas)] sm:px-7 sm:py-7 sm:shadow-xl">
        {stage === 'intro' ? (
          <OnboardingCarousel
            onComplete={() => onStageChange('join')}
            onSkip={() => onStageChange('join')}
          />
        ) : stage === 'join' ? (
          <JoinTableStep
            venueName={venueName}
            venueCity={venueCity}
            tableCode={tableCode}
            openTables={openTables}
            onTableCodeChange={onTableCodeChange}
            pin={pin}
            onPinChange={onPinChange}
            pinError={pinError}
            joining={joining}
            onSubmit={onJoinSubmit}
            onBack={() => onStageChange('intro')}
            secondaryActionLabel={secondaryJoinLabel}
            onSecondaryAction={onSecondaryJoinAction}
          />
        ) : (
          <RoomReadyStep
            freeQuotaPerHour={freeQuotaPerHour}
            onExploreMusic={onExploreMusic}
            onBack={onBackFromReady}
          />
        )}
      </main>
    </div>
  );
}
