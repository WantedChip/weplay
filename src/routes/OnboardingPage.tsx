import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { QUOTA_DEFAULTS } from '../shared/constants';
import { saveGuestSession } from '../stores/roomStore';
import {
  GuestOnboardingFlow,
  type OnboardingStage,
} from '../components/onboarding/GuestOnboardingFlow';
import type { PublicOpenTable } from '../components/onboarding/JoinTableStep';

interface OnboardingPageProps {
  venueSlug?: string;
  onNavigate: (path: string) => void;
}

const DEFAULT_VENUE_SLUG = 'the-brew-room';

export function OnboardingPage({
  venueSlug = DEFAULT_VENUE_SLUG,
  onNavigate,
}: OnboardingPageProps) {
  const [stage, setStage] = useState<OnboardingStage>('intro');
  const [venueName, setVenueName] = useState('The Brew Room');
  const [venueCity, setVenueCity] = useState('Andheri, Mumbai');
  const [freeQuotaPerHour, setFreeQuotaPerHour] = useState<number>(
    QUOTA_DEFAULTS.FREE_QUOTA_PER_HOUR
  );
  const [openTables, setOpenTables] = useState<PublicOpenTable[]>([]);
  const [tableCode, setTableCode] = useState('T1');
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadVenue() {
      try {
        const [bootRes, tablesRes] = await Promise.all([
          fetch(`/api/venues/${encodeURIComponent(venueSlug)}/bootstrap`),
          fetch(`/api/venues/${encodeURIComponent(venueSlug)}/tables`),
        ]);
        if (cancelled) return;
        if (bootRes.ok) {
          const boot = (await bootRes.json()) as {
            venue?: { name?: string; city?: string };
            roomConfig?: { freeQuotaPerHour?: number };
          };
          if (boot.venue?.name) setVenueName(boot.venue.name);
          if (boot.venue?.city) setVenueCity(boot.venue.city);
          if (typeof boot.roomConfig?.freeQuotaPerHour === 'number') {
            setFreeQuotaPerHour(boot.roomConfig.freeQuotaPerHour);
          }
        }
        if (tablesRes.ok) {
          const tblBody = (await tablesRes.json()) as { tables?: PublicOpenTable[] };
          const tables = tblBody.tables ?? [];
          setOpenTables(tables);
          if (tables.length > 0) {
            setTableCode(tables[0].tableCode);
          }
        }
      } catch {
        // Fallback defaults stay visible offline
      }
    }
    void loadVenue();
    return () => {
      cancelled = true;
    };
  }, [venueSlug]);

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPinError(null);
    const cleanPin = pin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setPinError('Enter the 4-digit PIN printed on your table tent.');
      return;
    }

    setJoining(true);
    try {
      const targetTable = tableCode.trim().toUpperCase() || 'T1';
      const res = await fetch(
        `/api/venues/${encodeURIComponent(venueSlug)}/tables/${encodeURIComponent(targetTable)}/join`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WePlay',
          },
          body: JSON.stringify({ pin: cleanPin }),
        }
      );
      const body = (await res.json()) as {
        guestToken?: string;
        session?: { tableCode: string };
        error?: { message?: string };
      };
      if (!res.ok || !body.guestToken) {
        setPinError(
          body.error?.message ??
            'Invalid PIN or table is not opened yet. Open a table in Admin or use "Continue to room guide" below.'
        );
        return;
      }

      const joinedCode = body.session?.tableCode ?? targetTable;
      saveGuestSession(venueSlug, joinedCode, body.guestToken);
      setTableCode(joinedCode);
      setPin('');
      setStage('ready');
    } catch {
      setPinError('Network error while verifying table PIN.');
    } finally {
      setJoining(false);
    }
  };

  const handleStageChange = (next: OnboardingStage) => {
    if (next !== 'intro') {
      try {
        window.localStorage.setItem('weplay_guest_onboarding_seen', '1');
      } catch {
        // Ignore storage errors
      }
    }
    setStage(next);
  };

  return (
    <div className="relative">
      <div className="fixed top-4 left-4 z-40 hidden sm:block">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] shadow-xs transition-colors hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Venue Hub</span>
        </button>
      </div>

      <GuestOnboardingFlow
        stage={stage}
        onStageChange={handleStageChange}
        venueName={venueName}
        venueCity={venueCity}
        tableCode={tableCode}
        openTables={openTables}
        onTableCodeChange={(code) => {
          setTableCode(code);
          setPinError(null);
        }}
        pin={pin}
        onPinChange={(nextPin) => {
          setPin(nextPin);
          if (pinError) setPinError(null);
        }}
        pinError={pinError}
        joining={joining}
        onJoinSubmit={handleJoinSubmit}
        freeQuotaPerHour={freeQuotaPerHour}
        secondaryJoinLabel="Continue to room guide →"
        onSecondaryJoinAction={() => handleStageChange('ready')}
        onBackFromReady={() => handleStageChange('join')}
        onExploreMusic={() => {
          try {
            window.localStorage.setItem('weplay_guest_onboarding_seen', '1');
          } catch {
            // Ignore storage errors
          }
          onNavigate(`/${venueSlug}/t/${tableCode || 'T1'}`);
        }}
      />
    </div>
  );
}
