import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Disc3,
  Flame,
  KeyRound,
  ListMusic,
  Megaphone,
  Mic2,
  Plus,
  Receipt,
  Search,
  SkipForward,
  Sparkles,
  ThumbsUp,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { formatPaiseToRupees, QUOTA_DEFAULTS } from '../../shared/constants';
import { fuzzySearchTracks } from '../../shared/fuzzySearch';
import { getEffectivePrice, isMarketCrashActive } from '../../shared/pricing';
import type { Track } from '../../shared/types';
import {
  loadCachedCatalog,
  syncVenueCatalog,
  type VenueBootstrapData,
} from '../../lib/catalogCache';
import { useOnlineStatus } from '../../lib/useOnlineStatus';
import { loadGuestSession, useRoomStore } from '../../stores/roomStore';
import { ThemeToggle } from '../../components/ThemeToggle';
import { VinylDiscMark } from '../../components/VinylDiscMark';
import { PWAInstallButton } from '../../components/PWAInstallButton';
import { ConnectionBanner } from '../../components/ConnectionBanner';
import { PriceLockModal } from '../components/PriceLockModal';
import { LyricsDrawer } from '../components/LyricsDrawer';
import { TableBillDrawer } from '../components/TableBillDrawer';
import { AuxWarBattleWidget } from '../components/AuxWarBattleWidget';
import { VibeCardModal } from '../components/VibeCardModal';
import {
  GuestOnboardingFlow,
  type OnboardingStage,
} from '../../components/onboarding/GuestOnboardingFlow';

const ONBOARDING_SEEN_KEY = 'weplay_guest_onboarding_seen';

function hasSeenOnboarding(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(ONBOARDING_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markOnboardingSeen(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ONBOARDING_SEEN_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

interface GuestTablePageProps {
  venueSlug: string;
  tableCode: string;
  onNavigateHome: () => void;
}

const REACTIONS: Array<'🔥' | '❤️' | '🎉' | '💃' | '🎸'> = ['🔥', '❤️', '🎉', '💃', '🎸'];

function formatDuration(durationMs: number): string {
  const totalSec = Math.max(0, Math.floor(durationMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function GuestTablePage({ venueSlug, tableCode, onNavigateHome }: GuestTablePageProps) {
  const normalizedCode = tableCode.toUpperCase();
  const isOnline = useOnlineStatus();

  const role = useRoomStore((s) => s.role);
  const guestTableCode = useRoomStore((s) => s.guestTableCode);
  const sessionState = useRoomStore((s) => s.sessionState);
  const nowPlaying = useRoomStore((s) => s.nowPlaying);
  const queue = useRoomStore((s) => s.queue);
  const skipVoteCount = useRoomStore((s) => s.skipVoteCount);
  const skipVoteThreshold = useRoomStore((s) => s.skipVoteThreshold);
  const ticker = useRoomStore((s) => s.ticker);
  const config = useRoomStore((s) => s.config);
  const promos = useRoomStore((s) => s.promos);
  const hostPlayback = useRoomStore((s) => s.hostPlayback);
  const reactions = useRoomStore((s) => s.reactions);
  const toast = useRoomStore((s) => s.toast);
  const upvotedItemIds = useRoomStore((s) => s.upvotedItemIds);

  const connectRoom = useRoomStore((s) => s.connectRoom);
  const disconnectRoom = useRoomStore((s) => s.disconnectRoom);
  const sendEvent = useRoomStore((s) => s.sendEvent);
  const toggleUpvoteOptimistic = useRoomStore((s) => s.toggleUpvoteOptimistic);
  const sendReactionOptimistic = useRoomStore((s) => s.sendReactionOptimistic);
  const openPriorityModal = useRoomStore((s) => s.openPriorityModal);
  const openOutbidModal = useRoomStore((s) => s.openOutbidModal);
  const openDedicationModal = useRoomStore((s) => s.openDedicationModal);
  const clearToast = useRoomStore((s) => s.clearToast);
  const setInfoToast = useRoomStore((s) => s.setInfoToast);

  const [bootstrap, setBootstrap] = useState<VenueBootstrapData | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [playlistName, setPlaylistName] = useState('Active Playlist');
  const [catalogSource, setCatalogSource] = useState<'network' | 'cache'>('network');
  const [catalogLoading, setCatalogLoading] = useState(true);

  // PIN gate & onboarding state
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [onboardingStage, setOnboardingStage] = useState<OnboardingStage>(() =>
    hasSeenOnboarding() ? 'join' : 'intro'
  );
  const [justJoinedOnboarding, setJustJoinedOnboarding] = useState(false);
  const [previewRoomOnly, setPreviewRoomOnly] = useState(false);

  // Catalog search & mobile navigation
  const [searchQuery, setSearchQuery] = useState('');
  const [activeVibe, setActiveVibe] = useState('All');
  const [mobileTab, setMobileTab] = useState<'queue' | 'browse'>('queue');
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [billOpen, setBillOpen] = useState(false);
  const [vibeCardOpen, setVibeCardOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isSeatedHere =
    role === 'guest' &&
    sessionState !== null &&
    sessionState.tableCode.toUpperCase() === normalizedCode;
  const isRestoringGuestSession =
    role === 'guest' &&
    guestTableCode?.toUpperCase() === normalizedCode &&
    sessionState === null;

  // Connect room (auto-restore stored guest session for this table if present)
  useEffect(() => {
    const saved = loadGuestSession(venueSlug, normalizedCode);
    if (saved) {
      connectRoom({
        venueSlug,
        role: 'guest',
        token: saved.token,
        tableCode: normalizedCode,
      });
    } else {
      connectRoom({ venueSlug, role: 'screen' });
    }
    return () => {
      disconnectRoom();
    };
  }, [venueSlug, normalizedCode, connectRoom, disconnectRoom]);

  // Hydrate catalog instantly from IndexedDB then sync with backend by playlistVersion
  const activePlaylistId = config?.activePlaylistId ?? null;
  useEffect(() => {
    let cancelled = false;

    async function hydrateAndSync() {
      const cached = await loadCachedCatalog(venueSlug);
      if (!cancelled && cached && cached.tracks.length > 0) {
        setTracks(cached.tracks);
        setPlaylistName(cached.playlistName);
        setCatalogSource('cache');
        setCatalogLoading(false);
      }

      const synced = await syncVenueCatalog(venueSlug);
      if (cancelled) return;
      if (synced.bootstrap) setBootstrap(synced.bootstrap);
      setTracks(synced.tracks);
      setPlaylistName(synced.playlistName);
      setCatalogSource(synced.source);
      setCatalogLoading(false);
    }

    void hydrateAndSync();
    return () => {
      cancelled = true;
    };
  }, [venueSlug, activePlaylistId, isOnline]);

  // Progress bar & market crash timer tick
  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Auto-dismiss toasts after 5 seconds
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => {
      clearToast();
    }, 5000);
    return () => clearTimeout(id);
  }, [toast, clearToast]);

  const handleJoinTable = async (e: FormEvent) => {
    e.preventDefault();
    setPinError(null);
    const cleanPin = pin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setPinError('Enter the 4-digit PIN printed on your table stand.');
      return;
    }

    setJoining(true);
    try {
      const res = await fetch(
        `/api/venues/${encodeURIComponent(venueSlug)}/tables/${encodeURIComponent(normalizedCode)}/join`,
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
          body.error?.message ?? 'Invalid PIN or table is not opened yet. Check with your server.'
        );
        return;
      }

      markOnboardingSeen();
      setPin('');
      setPreviewRoomOnly(false);
      setJustJoinedOnboarding(true);
      setOnboardingStage('ready');
      connectRoom({
        venueSlug,
        role: 'guest',
        token: body.guestToken,
        tableCode: normalizedCode,
      });
      setInfoToast(`Welcome to Table ${normalizedCode}! You have the aux.`);
    } catch {
      setPinError('Network error while connecting to table.');
    } finally {
      setJoining(false);
    }
  };

  // Market price & trend calculation
  const effectivePricePaise = ticker
    ? getEffectivePrice(
        ticker.currentPricePaise,
        ticker.floorPaise,
        ticker.ceilingPaise,
        ticker.crashPaise,
        ticker.crashUntil,
        nowMs
      )
    : (bootstrap?.ticker.currentPricePaise ?? 1900);

  const crashUntil = ticker?.crashUntil ?? bootstrap?.ticker.crashUntil ?? null;
  const crashActive = isMarketCrashActive(crashUntil, nowMs);
  const ticks = ticker?.ticks ?? [];
  const prevPrice =
    ticks.length >= 2 ? ticks[ticks.length - 2].pricePaise : (ticker?.floorPaise ?? 1900);
  const priceDelta = effectivePricePaise - prevPrice;

  const activePromo = promos[0] ?? bootstrap?.promos[0] ?? null;

  const vibes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tracks) {
      counts.set(t.vibeTag, (counts.get(t.vibeTag) ?? 0) + 1);
    }
    return [
      'All',
      ...Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([tag]) => tag),
    ];
  }, [tracks]);

  const filteredTracks = useMemo(
    () => fuzzySearchTracks(tracks, searchQuery, activeVibe),
    [tracks, searchQuery, activeVibe]
  );

  // Synced progress for Now Playing
  const elapsedMs = useMemo(() => {
    if (!nowPlaying) return 0;
    if (
      hostPlayback &&
      hostPlayback.spotifyTrackId === nowPlaying.spotifyTrackId &&
      hostPlayback.updatedAt > 0
    ) {
      const drift =
        hostPlayback.state === 'PLAYING' ? Math.max(0, nowMs - hostPlayback.updatedAt) : 0;
      return Math.min(nowPlaying.durationMs, hostPlayback.positionMs + drift);
    }
    if (nowPlaying.startedAt) {
      return Math.max(0, Math.min(nowPlaying.durationMs, nowMs - nowPlaying.startedAt));
    }
    return 0;
  }, [nowPlaying, hostPlayback, nowMs]);

  const progressPct = nowPlaying
    ? Math.max(0, Math.min(100, (elapsedMs / Math.max(1, nowPlaying.durationMs)) * 100))
    : 0;

  const showOnboardingFlow =
    (!isSeatedHere && !isRestoringGuestSession && !previewRoomOnly) || justJoinedOnboarding;

  if (showOnboardingFlow) {
    return (
      <GuestOnboardingFlow
        stage={justJoinedOnboarding ? 'ready' : onboardingStage}
        onStageChange={(next) => {
          if (next !== 'intro') {
            markOnboardingSeen();
          }
          setOnboardingStage(next);
        }}
        venueName={bootstrap?.venue.name ?? 'The Brew Room'}
        venueCity={bootstrap?.venue.city ?? 'Andheri, Mumbai'}
        tableCode={normalizedCode}
        pin={pin}
        onPinChange={(nextPin) => {
          setPin(nextPin);
          if (pinError) setPinError(null);
        }}
        pinError={pinError}
        joining={joining}
        onJoinSubmit={handleJoinTable}
        freeQuotaPerHour={config?.freeQuotaPerHour ?? QUOTA_DEFAULTS.FREE_QUOTA_PER_HOUR}
        secondaryJoinLabel="Preview live room without PIN"
        onSecondaryJoinAction={() => {
          markOnboardingSeen();
          setPreviewRoomOnly(true);
        }}
        onBackFromReady={() => setJustJoinedOnboarding(false)}
        onExploreMusic={() => {
          markOnboardingSeen();
          setJustJoinedOnboarding(false);
          setPreviewRoomOnly(false);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[var(--wp-bg-canvas)] pb-20 text-[var(--wp-text-primary)] transition-colors duration-200 md:pb-10">
      {/* Compact Sticky Header (52px on mobile) */}
      <header className="sticky top-0 z-30 h-[52px] border-b border-[var(--wp-border)] bg-[var(--wp-bg-canvas)]/95 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={onNavigateHome}
              aria-label="Back to WePlay venue hub"
              className="inline-flex items-center gap-2 font-display text-base font-extrabold tracking-tight text-[var(--wp-text-primary)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <VinylDiscMark size={26} />
              <span className="hidden sm:inline">WePlay</span>
            </button>
            <span className="text-xs text-[var(--wp-border-strong)]" aria-hidden="true">
              /
            </span>
            <span className="truncate font-mono text-xs font-semibold text-[var(--wp-text-primary)]">
              Table {normalizedCode}
            </span>
          </div>

          {/* Live Compact Stock Ticker Readout */}
          <div className="flex items-center gap-1.5 font-mono text-xs font-semibold tabular-nums whitespace-nowrap shrink-0">
            <span
              className={
                crashActive
                  ? 'text-[var(--wp-positive)]'
                  : priceDelta > 0
                    ? 'text-[var(--wp-accent)]'
                    : 'text-[var(--wp-ticker)]'
              }
            >
              {formatPaiseToRupees(effectivePricePaise)}
            </span>
            {crashActive ? (
              <span className="inline-flex items-center gap-0.5 text-[11px] text-[var(--wp-positive)]">
                <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />
                <span>CRASH</span>
              </span>
            ) : priceDelta < 0 ? (
              <ArrowDownRight className="h-3.5 w-3.5 text-[var(--wp-positive)]" aria-hidden="true" />
            ) : priceDelta > 0 ? (
              <ArrowUpRight className="h-3.5 w-3.5 text-[var(--wp-accent)]" aria-hidden="true" />
            ) : null}
          </div>

          {/* Utility Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setVibeCardOpen(true)}
              aria-label="Open Tonight's Vibe 9:16 Story Card"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-2.5 py-1 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--wp-ticker)]" aria-hidden="true" />
              <span className="hidden sm:inline">Vibe Card</span>
            </button>
            <button
              type="button"
              onClick={() => setLyricsOpen(true)}
              className="hidden min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3 py-1 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 md:inline-flex cursor-pointer"
            >
              <Mic2 className="h-3.5 w-3.5 text-[var(--wp-accent)]" aria-hidden="true" />
              <span>Lyrics</span>
            </button>
            <button
              type="button"
              onClick={() => setBillOpen(true)}
              className="hidden min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3 py-1 text-xs font-semibold tabular-nums text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 md:inline-flex cursor-pointer"
            >
              <Receipt className="h-3.5 w-3.5 text-[var(--wp-ticker)]" aria-hidden="true" />
              <span>
                Bill {formatPaiseToRupees(sessionState?.totalSpentPaise ?? 0)}
              </span>
            </button>
            <PWAInstallButton compact />
            <ThemeToggle variant="compact" />
          </div>
        </div>
      </header>

      <ConnectionBanner />

      <main className="mx-auto max-w-6xl space-y-4 px-4 pt-4 sm:px-6 sm:pt-6">
        {/* Digital Table Tent Promo Banner */}
        {activePromo ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--wp-info-bg)] px-4 py-2.5 text-xs text-[var(--wp-info-ink)]">
            <div className="min-w-0">
              <span className="font-semibold">{activePromo.title}</span>
              <span aria-hidden="true"> — </span>
              <span>{activePromo.subtitle}</span>
            </div>
            {activePromo.badgeText ? (
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider shrink-0">
                {activePromo.badgeText}
              </span>
            ) : null}
          </div>
        ) : null}

        {/* Market Crash Live Takeover Strip */}
        {crashActive && crashUntil ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--wp-positive)]/40 bg-[var(--wp-positive-bg)] px-4 py-2.5 text-xs font-semibold text-[var(--wp-positive-ink)]">
            <span className="inline-flex items-center gap-1.5">
              <Zap className="h-4 w-4" aria-hidden="true" />
              <span>
                MARKET CRASH LIVE — Priority Skips dropped to {formatPaiseToRupees(effectivePricePaise)}!
              </span>
            </span>
            <span className="font-mono tabular-nums">
              {formatCountdown(crashUntil - nowMs)} left
            </span>
          </div>
        ) : null}

        {/* Live Aux Wars Auction & Counter-Bid Countdown Widget */}
        <AuxWarBattleWidget
          canBid={isSeatedHere && isOnline && !config?.queueFrozen}
          onBrowseCatalog={() => setMobileTab('browse')}
        />

        {/* Live Feedback Toast */}
        {toast ? (
          <div
            role="status"
            aria-live="polite"
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${
              toast.tone === 'info'
                ? 'border-[var(--wp-positive)]/40 bg-[var(--wp-positive-bg)] text-[var(--wp-positive-ink)]'
                : 'border-[var(--wp-accent)]/40 bg-[var(--wp-accent)]/12 text-[var(--wp-text-primary)]'
            }`}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={clearToast}
              aria-label="Dismiss notification"
              className="shrink-0 opacity-75 hover:opacity-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {/* 4-Digit Table PIN Gate (when guest has not unlocked this table yet) */}
        {!isSeatedHere ? (
          <section
            aria-labelledby="pin-gate-heading"
            className="rounded-2xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] p-5 sm:p-6"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="max-w-md">
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--wp-accent)]">
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{bootstrap?.venue.name ?? 'The Brew Room'} · Table {normalizedCode}</span>
                </p>
                <h1
                  id="pin-gate-heading"
                  className="mt-1 font-display text-2xl font-extrabold tracking-tight text-[var(--wp-text-primary)]"
                >
                  Enter your 4-digit Table PIN to take the aux
                </h1>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--wp-text-secondary)]">
                  Ask your server or check your Table {normalizedCode} QR stand. Queue up to{' '}
                  {config?.freeQuotaPerHour ?? QUOTA_DEFAULTS.FREE_QUOTA_PER_HOUR} free songs per hour or bid live in Aux Wars.
                </p>
              </div>

              <form onSubmit={handleJoinTable} className="flex w-full gap-2 sm:w-auto">
                <label htmlFor="guest-table-pin" className="sr-only">
                  4-digit Table PIN
                </label>
                <input
                  id="guest-table-pin"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={4}
                  autoComplete="one-time-code"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="4-digit PIN"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3.5 font-mono text-base font-semibold tracking-widest text-[var(--wp-text-primary)] placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:tracking-normal sm:w-44 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--wp-accent)]"
                />
                <button
                  type="submit"
                  disabled={joining}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--wp-accent)] px-5 py-2.5 text-sm font-semibold text-[var(--wp-accent-ink)] transition-colors hover:bg-[var(--wp-accent-hover)] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {joining ? 'Joining…' : `Unlock ${normalizedCode}`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewRoomOnly(false);
                    setOnboardingStage('join');
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--wp-border-strong)] px-3 py-2 text-xs font-semibold text-[var(--wp-text-secondary)] hover:bg-[var(--wp-bg-subtle)] hover:text-[var(--wp-text-primary)] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Guide
                </button>
              </form>
            </div>

            {pinError ? (
              <p role="alert" className="mt-3 text-xs font-medium text-[var(--wp-accent)]">
                {pinError}
              </p>
            ) : null}
          </section>
        ) : null}

        {/* Responsive Main Workspace: Single tabbed column on mobile, 2-column grid on desktop */}
        <div className="grid gap-5 md:grid-cols-12 md:items-start">
          {/* LEFT COLUMN: Now Playing + Reactions + Up Next Queue */}
          <div
            className={`min-w-0 space-y-4 md:col-span-5 ${
              mobileTab === 'browse' ? 'hidden md:block' : 'block'
            }`}
          >
            {/* Now Playing Card */}
            <section
              aria-labelledby="guest-now-playing-heading"
              className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="guest-now-playing-heading"
                  className="text-xs font-semibold uppercase tracking-wider text-[var(--wp-text-secondary)]"
                >
                  Now Playing
                </h2>
                {isSeatedHere ? (
                  <span className="font-mono text-xs text-[var(--wp-text-secondary)]">
                    Free left:{' '}
                    <strong className="text-[var(--wp-text-primary)]">
                      {Math.max(
                        0,
                        (config?.freeQuotaPerHour ?? QUOTA_DEFAULTS.FREE_QUOTA_PER_HOUR) - (sessionState?.freeAddsUsed ?? 0)
                      )}
                      /{config?.freeQuotaPerHour ?? QUOTA_DEFAULTS.FREE_QUOTA_PER_HOUR}
                    </strong>
                  </span>
                ) : null}
              </div>

              {nowPlaying ? (
                <div className="mt-3">
                  <div className="flex items-center gap-3.5">
                    <div
                      aria-hidden="true"
                      className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-canvas)]"
                    >
                      <Disc3
                        className={`h-8 w-8 text-[var(--wp-accent)] ${
                          hostPlayback?.state === 'PAUSED' ? '' : 'animate-spin'
                        }`}
                        style={{ animationDuration: '9s' }}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-display text-lg font-extrabold text-[var(--wp-text-primary)]">
                        {nowPlaying.title}
                      </p>
                      <p className="truncate text-xs text-[var(--wp-text-secondary)]">
                        {nowPlaying.artist}
                      </p>
                      <p className="mt-1 font-mono text-[11px] font-semibold text-[var(--wp-ticker)]">
                        {nowPlaying.tier === 'PRIORITY'
                          ? `Priority ${formatPaiseToRupees(nowPlaying.bidPaise)} · Table ${nowPlaying.tableCode}`
                          : nowPlaying.tier === 'FALLBACK'
                            ? 'House Mix Auto-Fallback'
                            : `Table ${nowPlaying.tableCode}`}
                      </p>
                    </div>
                  </div>

                  {/* Live Track Progress Bar */}
                  <div className="mt-4">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--wp-bg-subtle)]">
                      <div
                        className="h-full bg-[var(--wp-accent)] transition-all duration-500"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <div className="mt-1 flex justify-between font-mono text-[11px] tabular-nums text-[var(--wp-text-secondary)]">
                      <span>{formatDuration(elapsedMs)}</span>
                      <span>{formatDuration(nowPlaying.durationMs)}</span>
                    </div>
                  </div>

                  {/* Quick Interactive Actions: Skip Vote, Synced Lyrics, Paid TV Shoutout */}
                  <div className="mt-4 grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={!isSeatedHere || !isOnline}
                      onClick={() =>
                        sendEvent({
                          type: 'VOTE_SKIP_CURRENT',
                          payload: { queueItemId: nowPlaying.id },
                        })
                      }
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-2.5 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <SkipForward className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="tabular-nums">
                        Skip {skipVoteCount}/{skipVoteThreshold}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setLyricsOpen(true)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-2.5 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
                    >
                      <Mic2 className="h-3.5 w-3.5 shrink-0 text-[var(--wp-accent)]" aria-hidden="true" />
                      <span>Lyrics</span>
                    </button>

                    <button
                      type="button"
                      disabled={!isSeatedHere || !isOnline}
                      onClick={() =>
                        openDedicationModal({
                          queueItemId: nowPlaying.id,
                          trackTitle: nowPlaying.title,
                        })
                      }
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-2.5 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:border-[var(--wp-ticker)] hover:text-[var(--wp-ticker)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <Megaphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Shoutout</span>
                    </button>
                  </div>

                  {/* Emoji Reaction Dock (optimistic bursts) */}
                  <div className="mt-4 border-t border-[var(--wp-border)] pt-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[var(--wp-text-secondary)]">
                        React to TV Screen
                      </span>
                      {reactions.length > 0 ? (
                        <div className="flex items-center gap-1.5 text-xs" aria-live="polite">
                          {reactions.slice(-4).map((r) => (
                            <span
                              key={r.id}
                              className="font-mono text-[11px] text-[var(--wp-text-secondary)]"
                            >
                              {r.emoji} {r.tableCode}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <div className="mt-2 grid grid-cols-5 gap-1.5">
                      {REACTIONS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          disabled={!isSeatedHere || !isOnline}
                          onClick={() => sendReactionOptimistic(emoji)}
                          aria-label={`Send ${emoji} reaction to big screen`}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--wp-border)] bg-[var(--wp-bg-canvas)] text-lg transition-transform active:scale-95 hover:border-[var(--wp-border-strong)] disabled:opacity-50 cursor-pointer"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-3 rounded-xl bg-[var(--wp-bg-canvas)] px-4 py-6 text-center">
                  <p className="text-sm font-semibold text-[var(--wp-text-primary)]">
                    Room is quiet — claim the opening track
                  </p>
                  <p className="mt-1 text-xs text-[var(--wp-text-secondary)]">
                    Browse the curated playlist to add a song for free or drop a Priority Play.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMobileTab('browse')}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--wp-accent)] px-4 py-2 text-xs font-semibold text-[var(--wp-accent-ink)] md:hidden cursor-pointer"
                    >
                      <Search className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Browse Catalog</span>
                    </button>
                    {isSeatedHere ? (
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => openDedicationModal()}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:border-[var(--wp-ticker)] hover:text-[var(--wp-ticker)] disabled:opacity-50 cursor-pointer"
                      >
                        <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Send TV Shoutout</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              )}
            </section>

            {/* Up Next Queue */}
            <section
              aria-labelledby="guest-queue-heading"
              className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-5"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--wp-border)] pb-3">
                <h2
                  id="guest-queue-heading"
                  className="text-sm font-bold text-[var(--wp-text-primary)]"
                >
                  Up Next ({queue.length})
                </h2>
                {config?.queueFrozen ? (
                  <span className="font-mono text-xs font-semibold text-[var(--wp-accent)]">
                    Queue Frozen
                  </span>
                ) : (
                  <span className="text-xs text-[var(--wp-text-secondary)]">
                    Priority bids play first
                  </span>
                )}
              </div>

              {queue.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--wp-text-secondary)]">
                  Queue is empty. Add a track from the curated catalog to get the room moving.
                </p>
              ) : (
                <ol className="mt-2 divide-y divide-[var(--wp-border)]">
                  {queue.map((item, idx) => {
                    const isPriority = item.tier === 'PRIORITY';
                    const isUpvoted = upvotedItemIds.includes(item.id);
                    const showOnboardingFlow =
    (!isSeatedHere && !isRestoringGuestSession && !previewRoomOnly) || justJoinedOnboarding;

  if (showOnboardingFlow) {
    return (
      <GuestOnboardingFlow
        stage={justJoinedOnboarding ? 'ready' : onboardingStage}
        onStageChange={(next) => {
          if (next !== 'intro') {
            markOnboardingSeen();
          }
          setOnboardingStage(next);
        }}
        venueName={bootstrap?.venue.name ?? 'The Brew Room'}
        venueCity={bootstrap?.venue.city ?? 'Andheri, Mumbai'}
        tableCode={normalizedCode}
        pin={pin}
        onPinChange={(nextPin) => {
          setPin(nextPin);
          if (pinError) setPinError(null);
        }}
        pinError={pinError}
        joining={joining}
        onJoinSubmit={handleJoinTable}
        freeQuotaPerHour={config?.freeQuotaPerHour ?? QUOTA_DEFAULTS.FREE_QUOTA_PER_HOUR}
        secondaryJoinLabel="Preview live room without PIN"
        onSecondaryJoinAction={() => {
          markOnboardingSeen();
          setPreviewRoomOnly(true);
        }}
        onBackFromReady={() => setJustJoinedOnboarding(false)}
        onExploreMusic={() => {
          markOnboardingSeen();
          setJustJoinedOnboarding(false);
          setPreviewRoomOnly(false);
        }}
      />
    );
  }

  return (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-3"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <span className="w-5 shrink-0 font-mono text-xs font-semibold tabular-nums text-[var(--wp-text-secondary)]">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[var(--wp-text-primary)]">
                              {item.title}
                            </p>
                            <p className="truncate text-xs text-[var(--wp-text-secondary)]">
                              {item.artist} · Table {item.tableCode}
                              {isPriority ? (
                                <span className="ml-1.5 font-mono font-semibold text-[var(--wp-ticker)]">
                                  · Priority {formatPaiseToRupees(item.bidPaise)}
                                </span>
                              ) : null}
                            </p>
                          </div>
                        </div>

                        {isSeatedHere ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            {!isPriority ? (
                              <button
                                type="button"
                                disabled={!isOnline}
                                onClick={() => toggleUpvoteOptimistic(item.id)}
                                aria-pressed={isUpvoted}
                                aria-label={`Upvote ${item.title}`}
                                className={`inline-flex min-h-[38px] items-center gap-1 rounded-xl border px-2.5 py-1.5 font-mono text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                                  isUpvoted
                                    ? 'border-[var(--wp-positive)] bg-[var(--wp-positive-bg)] text-[var(--wp-positive-ink)]'
                                    : 'border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)]'
                                }`}
                              >
                                <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{item.upvotes}</span>
                              </button>
                            ) : null}

                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => openOutbidModal(item)}
                              aria-label={`Outbid ${item.title} to #1 Next`}
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[var(--wp-accent)]/50 bg-[var(--wp-accent)]/10 px-2.5 py-1.5 text-xs font-semibold text-[var(--wp-accent)] hover:bg-[var(--wp-accent)] hover:text-[var(--wp-accent-ink)] whitespace-nowrap cursor-pointer"
                            >
                              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Outbid</span>
                            </button>
                          </div>
                        ) : (
                          <span className="font-mono text-xs tabular-nums text-[var(--wp-text-secondary)]">
                            {isPriority ? formatPaiseToRupees(item.bidPaise) : `▲ ${item.upvotes}`}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </div>

          {/* RIGHT COLUMN: Instant Curated Catalog (IndexedDB Offline-First + Fuzzy Search) */}
          <section
            aria-labelledby="guest-catalog-heading"
            className={`min-w-0 overflow-hidden rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-5 md:col-span-7 ${
              mobileTab === 'queue' ? 'hidden md:block' : 'block'
            }`}
          >
            <div className="flex flex-col gap-3 border-b border-[var(--wp-border)] pb-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[var(--wp-text-secondary)]">
                  Curated Catalog · {tracks.length} tracks
                  {!isOnline && catalogSource === 'cache' ? (
                    <span className="ml-1.5 inline-flex items-center gap-1 text-[var(--wp-positive)]">
                      <WifiOff className="h-3 w-3" aria-hidden="true" />
                      Offline Cache Ready
                    </span>
                  ) : null}
                </p>
                <h2
                  id="guest-catalog-heading"
                  className="mt-0.5 truncate font-display text-lg font-bold text-[var(--wp-text-primary)]"
                >
                  {playlistName}
                </h2>
              </div>

              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--wp-text-secondary)]"
                  aria-hidden="true"
                />
                <label htmlFor="guest-catalog-search" className="sr-only">
                  Fuzzy search venue songs or artists
                </label>
                <input
                  id="guest-catalog-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Instant search tracks, artists…"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] pl-10 pr-3.5 text-sm text-[var(--wp-text-primary)] placeholder:text-[var(--wp-text-secondary)]/70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--wp-accent)]"
                />
              </div>
            </div>

            {/* Vibe Filter Tabs */}
            <div
              className="mt-3 flex gap-1.5 overflow-x-auto pb-1"
              role="group"
              aria-label="Filter catalog by vibe"
            >
              {vibes.map((vibe) => {
                const selected = activeVibe === vibe;
                const showOnboardingFlow =
    (!isSeatedHere && !isRestoringGuestSession && !previewRoomOnly) || justJoinedOnboarding;

  if (showOnboardingFlow) {
    return (
      <GuestOnboardingFlow
        stage={justJoinedOnboarding ? 'ready' : onboardingStage}
        onStageChange={(next) => {
          if (next !== 'intro') {
            markOnboardingSeen();
          }
          setOnboardingStage(next);
        }}
        venueName={bootstrap?.venue.name ?? 'The Brew Room'}
        venueCity={bootstrap?.venue.city ?? 'Andheri, Mumbai'}
        tableCode={normalizedCode}
        pin={pin}
        onPinChange={(nextPin) => {
          setPin(nextPin);
          if (pinError) setPinError(null);
        }}
        pinError={pinError}
        joining={joining}
        onJoinSubmit={handleJoinTable}
        freeQuotaPerHour={config?.freeQuotaPerHour ?? QUOTA_DEFAULTS.FREE_QUOTA_PER_HOUR}
        secondaryJoinLabel="Preview live room without PIN"
        onSecondaryJoinAction={() => {
          markOnboardingSeen();
          setPreviewRoomOnly(true);
        }}
        onBackFromReady={() => setJustJoinedOnboarding(false)}
        onExploreMusic={() => {
          markOnboardingSeen();
          setJustJoinedOnboarding(false);
          setPreviewRoomOnly(false);
        }}
      />
    );
  }

  return (
                  <button
                    key={vibe}
                    type="button"
                    onClick={() => setActiveVibe(vibe)}
                    aria-pressed={selected}
                    className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[var(--wp-accent)] text-[var(--wp-accent-ink)]'
                        : 'bg-[var(--wp-bg-subtle)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)]'
                    }`}
                  >
                    {vibe}
                  </button>
                );
              })}
            </div>

            {catalogLoading ? (
              <p className="py-10 text-center text-sm text-[var(--wp-text-secondary)]">
                Loading curated catalog…
              </p>
            ) : filteredTracks.length === 0 ? (
              <p className="py-10 text-center text-sm text-[var(--wp-text-secondary)]">
                No tracks matched “{searchQuery}”.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[var(--wp-border)]">
                {filteredTracks.map((track) => (
                  <li
                    key={track.spotifyTrackId}
                    className="flex flex-wrap items-center justify-between gap-2.5 py-3"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div
                        aria-hidden="true"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--wp-border)]"
                        style={{ backgroundColor: track.accentHue }}
                      >
                        <span className="h-3 w-3 rounded-full bg-[#F6F7EB]/90" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[var(--wp-text-primary)]">
                          {track.title}
                        </p>
                        <p className="truncate text-xs text-[var(--wp-text-secondary)]">
                          {track.artist} · {track.vibeTag}
                        </p>
                      </div>
                    </div>

                    {isSeatedHere ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() =>
                            sendEvent({
                              type: 'QUEUE_ADD_FREE',
                              payload: { spotifyTrackId: track.spotifyTrackId },
                            })
                          }
                          aria-label={`Queue ${track.title} for free`}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:border-[var(--wp-accent)] hover:text-[var(--wp-accent)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Queue</span>
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => openPriorityModal(track)}
                          aria-label={`Priority play ${track.title} at ${formatPaiseToRupees(effectivePricePaise)}`}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-[var(--wp-accent)] px-3 py-1.5 font-mono text-xs font-semibold tabular-nums text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                        >
                          <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{formatPaiseToRupees(effectivePricePaise)}</span>
                        </button>
                      </div>
                    ) : (
                      <span className="font-mono text-xs tabular-nums text-[var(--wp-text-secondary)]">
                        {formatDuration(track.durationMs)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>

      {/* Mobile Fixed Thumb-Zone Bottom Tab Bar (56px high; combined sticky = 108px <= 15% of 844px) */}
      <nav
        aria-label="Guest mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 h-14 border-t border-[var(--wp-border)] bg-[var(--wp-bg-surface)]/95 backdrop-blur-md md:hidden"
      >
        <div className="grid h-full grid-cols-4">
          <button
            type="button"
            onClick={() => setMobileTab('queue')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer ${
              mobileTab === 'queue'
                ? 'text-[var(--wp-accent)]'
                : 'text-[var(--wp-text-secondary)]'
            }`}
          >
            <ListMusic className="h-4 w-4" aria-hidden="true" />
            <span>Queue</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileTab('browse')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer ${
              mobileTab === 'browse'
                ? 'text-[var(--wp-accent)]'
                : 'text-[var(--wp-text-secondary)]'
            }`}
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span>Browse</span>
          </button>

          <button
            type="button"
            onClick={() => setLyricsOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)] cursor-pointer"
          >
            <Mic2 className="h-4 w-4" aria-hidden="true" />
            <span>Lyrics</span>
          </button>

          <button
            type="button"
            onClick={() => setBillOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)] cursor-pointer"
          >
            <Receipt className="h-4 w-4" aria-hidden="true" />
            <span className="tabular-nums">
              {sessionState ? formatPaiseToRupees(sessionState.totalSpentPaise) : 'Bill'}
            </span>
          </button>
        </div>
      </nav>

      {/* Modals & Drawers */}
      <PriceLockModal />
      <LyricsDrawer
        open={lyricsOpen}
        onClose={() => setLyricsOpen(false)}
        venueSlug={venueSlug}
      />
      <TableBillDrawer
        open={billOpen}
        onClose={() => setBillOpen(false)}
      />
      <VibeCardModal
        open={vibeCardOpen}
        venueSlug={venueSlug}
        sessionId={isSeatedHere ? sessionState?.id : null}
        onClose={() => setVibeCardOpen(false)}
      />
    </div>
  );
}
