import { useCallback, useEffect, useState } from 'react';
import { Disc3, ExternalLink, Radio, ShieldCheck, Smartphone, Sparkles, Tv, Users } from 'lucide-react';
import type { Track } from './shared/types';
import { loadCachedCatalog, syncVenueCatalog, type VenueBootstrapData } from './lib/catalogCache';
import { useRoomStore } from './stores/roomStore';
import { ThemeToggle } from './components/ThemeToggle';
import { VinylDiscMark } from './components/VinylDiscMark';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ConnectionBanner } from './components/ConnectionBanner';
import { AdminAuthPanel } from './components/AdminAuthPanel';
import { CatalogPreview } from './components/CatalogPreview';
import { LiveQueuePanel } from './components/LiveQueuePanel';
import { TableSessionBar } from './components/TableSessionBar';
import { TickerSparkline } from './components/TickerSparkline';
import { TableLedgerPanel } from './components/TableLedgerPanel';
import { PriceLockModal } from './components/PriceLockModal';
import { HostPlayerPage } from './routes/HostPlayerPage';
import { GuestTablePage } from './routes/GuestTablePage';
import { AdminConsolePage } from './routes/AdminConsolePage';
import { TvScreenPage } from './routes/TvScreenPage';
import { DemoShowcasePage } from './routes/DemoShowcasePage';
import { OnboardingPage } from './routes/OnboardingPage';

const VENUE_SLUG = 'the-brew-room';
const DEMO_ROUTE_PATTERN = /^\/demo\/?$/;
const ONBOARDING_ROUTE_PATTERN = /^\/(?:onboarding|get-started)\/?$/;
const HOST_ROUTE_PATTERN = /^\/host\/([a-z0-9][a-z0-9-]{0,62})\/?$/;
const ADMIN_ROUTE_PATTERN = /^\/admin\/([a-z0-9][a-z0-9-]{0,62})\/?$/;
const SCREEN_ROUTE_PATTERN = /^\/(?:screen|tv)\/([a-z0-9][a-z0-9-]{0,62})\/?$/;
const GUEST_TABLE_ROUTE_PATTERN = /^\/([a-z0-9][a-z0-9-]{0,62})\/t\/([a-zA-Z0-9_-]{1,12})\/?$/;

export default function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateTo = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  if (DEMO_ROUTE_PATTERN.test(pathname)) {
    return <DemoShowcasePage onNavigate={navigateTo} />;
  }

  if (ONBOARDING_ROUTE_PATTERN.test(pathname)) {
    return <OnboardingPage venueSlug={VENUE_SLUG} onNavigate={navigateTo} />;
  }

  const guestMatch = GUEST_TABLE_ROUTE_PATTERN.exec(pathname);
  if (guestMatch) {
    return (
      <GuestTablePage
        venueSlug={guestMatch[1]}
        tableCode={guestMatch[2]}
        onNavigateHome={() => navigateTo('/')}
      />
    );
  }

  const adminMatch = ADMIN_ROUTE_PATTERN.exec(pathname);
  if (adminMatch) {
    return <AdminConsolePage venueSlug={adminMatch[1]} onNavigate={navigateTo} />;
  }

  const screenMatch = SCREEN_ROUTE_PATTERN.exec(pathname);
  if (screenMatch) {
    return <TvScreenPage venueSlug={screenMatch[1]} onNavigate={navigateTo} />;
  }

  const hostMatch = HOST_ROUTE_PATTERN.exec(pathname);
  if (hostMatch) {
    return (
      <HostPlayerPage
        venueSlug={hostMatch[1]}
        onNavigateHome={() => navigateTo('/')}
      />
    );
  }

  return <VenueHomePage onNavigate={navigateTo} />;
}

function VenueHomePage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const connectRoom = useRoomStore((s) => s.connectRoom);
  const disconnectRoom = useRoomStore((s) => s.disconnectRoom);
  const liveTicker = useRoomStore((s) => s.ticker);
  const livePromos = useRoomStore((s) => s.promos);
  const activePlaylistId = useRoomStore((s) => s.config?.activePlaylistId ?? null);
  const queueLen = useRoomStore((s) => s.queue.length);
  const hasNowPlaying = useRoomStore((s) => Boolean(s.nowPlaying));
  const connectionState = useRoomStore((s) => s.connectionState);

  const [bootstrap, setBootstrap] = useState<VenueBootstrapData | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [playlistName, setPlaylistName] = useState('');
  const [loading, setLoading] = useState(true);
  const [isAdminSignedIn, setIsAdminSignedIn] = useState(false);
  const [tablesRefreshSignal, setTablesRefreshSignal] = useState(0);
  const [catalogRefreshSignal, setCatalogRefreshSignal] = useState(0);

  useEffect(() => {
    connectRoom({ venueSlug: VENUE_SLUG, role: 'screen' });
    return () => {
      disconnectRoom();
    };
  }, [connectRoom, disconnectRoom]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const cached = await loadCachedCatalog(VENUE_SLUG);
      if (!cancelled && cached && cached.tracks.length > 0) {
        setPlaylistName(cached.playlistName);
        setTracks(cached.tracks);
        setLoading(false);
      }

      const synced = await syncVenueCatalog(VENUE_SLUG, {
        forceRefresh: catalogRefreshSignal > 0,
      });
      if (cancelled) return;
      if (synced.bootstrap) setBootstrap(synced.bootstrap);
      setPlaylistName(synced.playlistName);
      setTracks(synced.tracks);
      setLoading(false);
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [activePlaylistId, catalogRefreshSignal]);

  const activePromo = livePromos[0] ?? bootstrap?.promos[0] ?? null;

  return (
    <div className="min-h-screen bg-[var(--wp-bg-canvas)] text-[var(--wp-text-primary)] transition-colors duration-200">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[var(--wp-border)] bg-[var(--wp-bg-canvas)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-4 py-3.5 sm:px-6">
          <a
            href="#top"
            className="inline-flex items-center gap-2.5 font-display text-xl font-extrabold tracking-tight text-[var(--wp-text-primary)] whitespace-nowrap shrink-0"
          >
            <VinylDiscMark size={30} />
            <span>WePlay</span>
          </a>

          <nav
            aria-label="Venue surfaces"
            className="hidden items-center gap-6 text-sm font-medium text-[var(--wp-text-secondary)] md:flex"
          >
            <a
              href="/demo"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/demo');
              }}
              className="inline-flex items-center gap-1.5 font-semibold text-[var(--wp-accent)] transition-colors hover:text-[var(--wp-accent-hover)] whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Live Demo</span>
            </a>
            <a
              href="/onboarding"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/onboarding');
              }}
              className="transition-colors hover:text-[var(--wp-text-primary)] whitespace-nowrap shrink-0"
            >
              Onboarding
            </a>
            <a
              href={`/${VENUE_SLUG}/t/T1`}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(`/${VENUE_SLUG}/t/T1`);
              }}
              className="transition-colors hover:text-[var(--wp-text-primary)] whitespace-nowrap shrink-0"
            >
              Guest PWA
            </a>
            <a
              href={`/admin/${VENUE_SLUG}`}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(`/admin/${VENUE_SLUG}`);
              }}
              className="transition-colors hover:text-[var(--wp-text-primary)] whitespace-nowrap shrink-0"
            >
              Admin Console
            </a>
            <a
              href={`/screen/${VENUE_SLUG}`}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(`/screen/${VENUE_SLUG}`);
              }}
              className="transition-colors hover:text-[var(--wp-text-primary)] whitespace-nowrap shrink-0"
            >
              TV Screen
            </a>
            <a
              href={`/host/${VENUE_SLUG}`}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(`/host/${VENUE_SLUG}`);
              }}
              className="transition-colors hover:text-[var(--wp-accent)] whitespace-nowrap shrink-0"
            >
              Host Player
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <ConnectionBanner />

      <main id="top" className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6 lg:py-10">
        {/* Hero Overview */}
        <section
          aria-labelledby="hero-heading"
          className="grid gap-6 lg:grid-cols-12 lg:items-stretch"
        >
          <div className="flex flex-col justify-between rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-6 sm:p-8 lg:col-span-7">
            <div>
              <p className="text-xs font-medium text-[var(--wp-text-secondary)]">
                {bootstrap?.venue.name ?? 'The Brew Room'} · {bootstrap?.venue.city ?? 'Andheri, Mumbai'} · Social Jukebox Platform
              </p>
              <h1
                id="hero-heading"
                className="mt-3 font-display text-3xl font-extrabold tracking-tight text-[var(--wp-text-primary)] sm:text-4xl"
              >
                Pick, queue, bid, and control the room in real time.
              </h1>
              <p className="mt-3 max-w-xl text-base leading-relaxed text-[var(--wp-text-secondary)]">
                Launch any live venue surface below — mobile Guest PWA with offline catalog search,
                Venue Admin Console, 16:9 Live TV Screen, or the Spotify Host Player.
              </p>

              {/* Dedicated Surface Launcher */}
              <div className="mt-5 space-y-2.5">
                <button
                  type="button"
                  onClick={() => onNavigate('/demo')}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--wp-accent)] px-4 py-2.5 text-sm font-semibold text-[var(--wp-accent-ink)] transition-colors hover:bg-[var(--wp-accent-hover)] cursor-pointer"
                >
                  <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Launch Live 3-Pane Demo (Phone + Admin + TV)</span>
                </button>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <button
                    type="button"
                    onClick={() => onNavigate(`/${VENUE_SLUG}/t/T1`)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
                  >
                    <Smartphone className="h-3.5 w-3.5 shrink-0 text-[var(--wp-accent)]" aria-hidden="true" />
                    <span>Guest PWA</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/admin/${VENUE_SLUG}`)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--wp-ticker)]" aria-hidden="true" />
                    <span>Admin</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/screen/${VENUE_SLUG}`)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
                  >
                    <Tv className="h-3.5 w-3.5 shrink-0 text-[var(--wp-accent)]" aria-hidden="true" />
                    <span>TV Screen</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/host/${VENUE_SLUG}`)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Host Deck</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate('/onboarding')}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--wp-border)] bg-[var(--wp-bg-subtle)]/60 px-4 py-2 text-xs font-semibold text-[var(--wp-text-primary)] transition-colors hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                >
                  <Smartphone className="h-3.5 w-3.5 shrink-0 text-[var(--wp-accent)]" aria-hidden="true" />
                  <span>Preview Guest Onboarding &amp; Getting Started Flow</span>
                </button>
              </div>
            </div>

            {activePromo ? (
              <div className="mt-6 rounded-xl bg-[var(--wp-info-bg)] px-4 py-3 text-sm text-[var(--wp-info-ink)]">
                <span className="font-semibold">{activePromo.title}</span>
                <span aria-hidden="true"> — </span>
                <span>{activePromo.subtitle}</span>
              </div>
            ) : null}
          </div>

          {/* Live Ticker & Room Summary Card */}
          <div className="flex flex-col justify-between rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-6 sm:p-8 lg:col-span-5">
            <TickerSparkline
              ticker={liveTicker}
              fallbackPricePaise={bootstrap?.ticker.currentPricePaise ?? 1900}
              fallbackFloorPaise={bootstrap?.ticker.floorPaise ?? 1900}
              fallbackCeilingPaise={bootstrap?.ticker.ceilingPaise ?? 9900}
            />

            <dl className="mt-6 grid grid-cols-3 gap-3 border-t border-[var(--wp-border)] pt-5">
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-[var(--wp-text-secondary)]">
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sync</span>
                </dt>
                <dd className="mt-1 font-mono text-sm font-semibold text-[var(--wp-positive)]">
                  {connectionState === 'connected' ? 'Live WS' : connectionState}
                </dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-[var(--wp-text-secondary)]">
                  <Disc3 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Queued</span>
                </dt>
                <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--wp-text-primary)]">
                  {queueLen + (hasNowPlaying ? 1 : 0)}
                </dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-[var(--wp-text-secondary)]">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Catalog</span>
                </dt>
                <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--wp-text-primary)]">
                  {tracks.length}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Live WebSocket Queue & Now Playing */}
        <LiveQueuePanel
          isAdminSignedIn={isAdminSignedIn}
          onAdminAction={async (command, payload) => {
            const res = await fetch(`/api/admin/venues/${VENUE_SLUG}/command`, {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'WePlay',
              },
              body: JSON.stringify(payload ? { command, payload } : { command }),
            });
            if (!res.ok) {
              const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
              useRoomStore.getState().setInfoToast(err.error?.message ?? 'Admin action failed.');
            }
          }}
        />

        {/* Guest PIN Join + Live Table Bill (when seated) & Venue Admin Console */}
        <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
          <div className="space-y-6">
            <TableSessionBar venueSlug={VENUE_SLUG} refreshSignal={tablesRefreshSignal} />
            <TableLedgerPanel />
          </div>
          <AdminAuthPanel
            onAdminAuthChange={setIsAdminSignedIn}
            onTablesChanged={() => setTablesRefreshSignal((n) => n + 1)}
            onCatalogChanged={() => setCatalogRefreshSignal((n) => n + 1)}
            onOpenHostPlayer={() => onNavigate(`/host/${VENUE_SLUG}`)}
          />
        </div>

        {/* Seeded Curated Catalog with IndexedDB offline mirror & fuzzy search */}
        <CatalogPreview
          playlistName={playlistName}
          tracks={tracks}
          loading={loading}
        />
      </main>

      {/* 30-Second Price Lock, Aux War & Paid Dedication Modal */}
      <PriceLockModal />
    </div>
  );
}
