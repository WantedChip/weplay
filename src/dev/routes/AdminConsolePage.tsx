import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Ban,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Disc3,
  Download,
  ExternalLink,
  Flame,
  KeyRound,
  Lock,
  LogOut,
  Megaphone,
  Pause,
  Play,
  Plus,
  Printer,
  Radio,
  ShieldCheck,
  SkipForward,
  Sliders,
  Sparkles,
  Tag,
  Trash2,
  Tv,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { formatPaiseToRupees } from '../../shared/constants';
import type {
  AdminUser,
  ApprovedDedicationItem,
  BlocklistEntry,
  Dedication,
  HostPlaybackStatus,
  LedgerEntry,
  PromoBanner,
  RoomConfig,
  TableSession,
} from '../../shared/types';
import { useRoomStore } from '../../stores/roomStore';
import { ThemeToggle } from '../../components/ThemeToggle';
import { VinylDiscMark } from '../../components/VinylDiscMark';
import { PWAInstallButton } from '../../components/PWAInstallButton';
import { ConnectionBanner } from '../../components/ConnectionBanner';
import { TickerSparkline } from '../components/TickerSparkline';
import {
  VibeControlPanel,
  type CuratedPlaylistRow,
  type PlaylistScheduleRow,
  type SpotifyConnectionStatus,
} from '../components/VibeControlPanel';
import { PrintableTableTentsModal } from '../components/PrintableTableTentsModal';

interface AdminConsolePageProps {
  venueSlug: string;
  onNavigate: (path: string) => void;
}

interface OpenTableWithLedger extends TableSession {
  pin: string;
  itemCount: number;
  ledgerEntries?: LedgerEntry[];
}

interface AdminOverview {
  venue: { id: string; slug: string; name: string; city: string; timezone: string };
  roomConfig: RoomConfig;
  hostPlayback?: HostPlaybackStatus;
  spotify?: SpotifyConnectionStatus;
  playlists: CuratedPlaylistRow[];
  schedules: PlaylistScheduleRow[];
  openTables: OpenTableWithLedger[];
  blocklist: BlocklistEntry[];
  promos: PromoBanner[];
  pendingDedications: Dedication[];
  approvedDedications: ApprovedDedicationItem[];
}

export function AdminConsolePage({ venueSlug, onNavigate }: AdminConsolePageProps) {
  const nowPlaying = useRoomStore((s) => s.nowPlaying);
  const queue = useRoomStore((s) => s.queue);
  const ticker = useRoomStore((s) => s.ticker);
  const liveConfig = useRoomStore((s) => s.config);
  const liveHostPlayback = useRoomStore((s) => s.hostPlayback);
  const wsPendingDedications = useRoomStore((s) => s.pendingDedications);
  const wsApprovedDedications = useRoomStore((s) => s.approvedDedications);
  const toast = useRoomStore((s) => s.toast);

  const connectRoom = useRoomStore((s) => s.connectRoom);
  const disconnectRoom = useRoomStore((s) => s.disconnectRoom);
  const setInfoToast = useRoomStore((s) => s.setInfoToast);
  const clearToast = useRoomStore((s) => s.clearToast);

  // Auth state
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [email, setEmail] = useState('admin@thebrewroom.in');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Overview state
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Open table state
  const [tableCodeInput, setTableCodeInput] = useState('T1');
  const [expandedTableId, setExpandedTableId] = useState<string | null>(null);
  const [printTentsOpen, setPrintTentsOpen] = useState(false);

  // Pricing slider state (in rupees)
  const [floorRs, setFloorRs] = useState(19);
  const [ceilingRs, setCeilingRs] = useState(99);
  const [spendCapRs, setSpendCapRs] = useState(500);

  // Promo banner form
  const [promoTitle, setPromoTitle] = useState('');
  const [promoSubtitle, setPromoSubtitle] = useState('');
  const [promoBadge, setPromoBadge] = useState('LIVE OFFER');

  const fetchOverview = useCallback(async () => {
    const res = await fetch(`/api/admin/venues/${encodeURIComponent(venueSlug)}/overview`, {
      credentials: 'include',
    });
    if (!res.ok) return;
    const data = (await res.json()) as AdminOverview;
    setOverview(data);
    setFloorRs(Math.round(data.roomConfig.floorPaise / 100));
    setCeilingRs(Math.round(data.roomConfig.ceilingPaise / 100));
    setSpendCapRs(Math.round(data.roomConfig.tableSpendCapPaise / 100));
  }, [venueSlug]);

  useEffect(() => {
    let cancelled = false;
    async function checkAuth() {
      try {
        const res = await fetch('/api/auth/status', { credentials: 'include' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          authenticated: boolean;
          needsSetup: boolean;
          adminEmail?: string;
          admin?: AdminUser | null;
        };
        if (cancelled) return;
        setNeedsSetup(data.needsSetup);
        if (data.adminEmail) {
          setEmail(data.adminEmail);
        }
        if (data.authenticated) {
          if (data.admin) {
            setAdmin(data.admin);
          } else {
            const meRes = await fetch('/api/auth/me', { credentials: 'include' });
            if (meRes.ok && !cancelled) {
              const me = (await meRes.json()) as { admin?: AdminUser | null };
              setAdmin(me.admin ?? null);
            }
          }
          await fetchOverview();
        } else {
          setAdmin(null);
        }
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    }
    void checkAuth();
    return () => {
      cancelled = true;
    };
  }, [fetchOverview]);

  // Connect live Admin WebSocket once authenticated
  useEffect(() => {
    if (!admin) return;
    connectRoom({ venueSlug, role: 'admin' });
    return () => {
      disconnectRoom();
    };
  }, [admin, venueSlug, connectRoom, disconnectRoom]);

  // Auto-refresh overview when open tables or pending dedications change via WS
  const wsPendingCount = wsPendingDedications.length;
  useEffect(() => {
    if (!admin) return;
    void fetchOverview();
  }, [admin, wsPendingCount, fetchOverview]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => clearToast(), 5000);
    return () => clearTimeout(id);
  }, [toast, clearToast]);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'WePlay',
        },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as { admin?: AdminUser; error?: { message?: string } };
      if (!res.ok || !data.admin) {
        setAuthError(data.error?.message ?? 'Invalid credentials.');
        return;
      }
      setAdmin(data.admin);
      setNeedsSetup(false);
      setPassword('');
      await fetchOverview();
    } catch {
      setAuthError('Network error while signing in.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'WePlay' },
    });
    disconnectRoom();
    setAdmin(null);
    setOverview(null);
  };

  const runCommand = async (command: string, payload?: Record<string, unknown>, label?: string) => {
    setBusyKey(command);
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/venues/${encodeURIComponent(venueSlug)}/command`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'WePlay',
        },
        body: JSON.stringify(payload ? { command, payload } : { command }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) {
        setActionError(body.error?.message ?? `Action ${command} failed.`);
        return false;
      }
      if (label) setInfoToast(label);
      await fetchOverview();
      return true;
    } finally {
      setBusyKey(null);
    }
  };

  const handleOpenTable = async (e: FormEvent) => {
    e.preventDefault();
    const code = tableCodeInput.trim().toUpperCase();
    if (!code) return;
    setBusyKey('open-table');
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/venues/${encodeURIComponent(venueSlug)}/tables/open`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'WePlay',
        },
        body: JSON.stringify({ tableCode: code }),
      });
      const data = (await res.json()) as { pin?: string; error?: { message?: string } };
      if (!res.ok) {
        setActionError(data.error?.message ?? 'Could not open table.');
        return;
      }
      setInfoToast(`Table ${code} live · PIN ${data.pin}`);
      await fetchOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleSettleTable = async (table: OpenTableWithLedger) => {
    setBusyKey(`settle:${table.id}`);
    setActionError(null);
    try {
      const res = await fetch(
        `/api/venues/${encodeURIComponent(venueSlug)}/tables/${encodeURIComponent(table.tableCode)}/settle`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'WePlay' },
        }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        setActionError(body.error?.message ?? `Could not settle Table ${table.tableCode}.`);
        return;
      }

      // Export archived CSV ledger after settling
      const csvRes = await fetch(
        `/api/venues/${encodeURIComponent(venueSlug)}/reports/ledger.csv`,
        { credentials: 'include' }
      );
      if (csvRes.ok) {
        const csvText = await csvRes.text();
        const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `weplay-${venueSlug}-${table.tableCode}-ledger.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }

      setInfoToast(
        `Settled Table ${table.tableCode} (${formatPaiseToRupees(table.totalSpentPaise)}) & exported CSV.`
      );
      await fetchOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleCopyTableLink = async (tableCode: string) => {
    const url = `${window.location.origin}/${venueSlug}/t/${tableCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setInfoToast(`Copied QR link for Table ${tableCode}`);
    } catch {
      setInfoToast(url);
    }
  };

  const handleSavePricing = async (e: FormEvent) => {
    e.preventDefault();
    const floorPaise = Math.max(500, Math.round(floorRs * 100));
    const ceilingPaise = Math.max(floorPaise + 500, Math.round(ceilingRs * 100));
    const tableSpendCapPaise = Math.max(10000, Math.round(spendCapRs * 100));
    await runCommand(
      'UPDATE_CONFIG',
      { floorPaise, ceilingPaise, tableSpendCapPaise },
      `Updated bounds: Floor ₹${Math.round(floorPaise / 100)}, Ceiling ₹${Math.round(ceilingPaise / 100)}, Cap ₹${Math.round(tableSpendCapPaise / 100)}.`
    );
  };

  const handleCreatePromo = async (e: FormEvent) => {
    e.preventDefault();
    if (!promoTitle.trim() || !promoSubtitle.trim()) return;
    setBusyKey('promo-create');
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/venues/${encodeURIComponent(venueSlug)}/promos`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'WePlay',
        },
        body: JSON.stringify({
          title: promoTitle.trim(),
          subtitle: promoSubtitle.trim(),
          badgeText: promoBadge.trim(),
          isActive: true,
        }),
      });
      if (!res.ok) {
        setActionError('Could not save promo banner.');
        return;
      }
      setPromoTitle('');
      setPromoSubtitle('');
      setInfoToast('Digital Table Tent promo published live.');
      await fetchOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleTogglePromo = async (promo: PromoBanner) => {
    setBusyKey(`promo:${promo.id}`);
    try {
      const res = await fetch(
        `/api/admin/venues/${encodeURIComponent(venueSlug)}/promos/${encodeURIComponent(promo.id)}`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WePlay',
          },
          body: JSON.stringify({ isActive: !promo.isActive }),
        }
      );
      if (res.ok) {
        await fetchOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeletePromo = async (promoId: string) => {
    setBusyKey(`promo-del:${promoId}`);
    try {
      const res = await fetch(
        `/api/admin/venues/${encodeURIComponent(venueSlug)}/promos/${encodeURIComponent(promoId)}`,
        {
          method: 'DELETE',
          credentials: 'include',
          headers: { 'X-Requested-With': 'WePlay' },
        }
      );
      if (res.ok) {
        setInfoToast('Promo banner removed.');
        await fetchOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleUnban = async (id: string) => {
    setBusyKey(`unban:${id}`);
    try {
      const res = await fetch(
        `/api/admin/venues/${encodeURIComponent(venueSlug)}/blocklist/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          credentials: 'include',
          headers: { 'X-Requested-With': 'WePlay' },
        }
      );
      if (res.ok) {
        setInfoToast('Removed entry from venue blocklist.');
        await fetchOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const effectiveConfig = liveConfig ?? overview?.roomConfig ?? null;
  const effectiveHostPlayback = liveHostPlayback ?? overview?.hostPlayback ?? null;
  const pendingDedications =
    wsPendingDedications.length > 0
      ? wsPendingDedications
      : (overview?.pendingDedications ?? []);
  const approvedDedications =
    wsApprovedDedications.length > 0
      ? wsApprovedDedications
      : (overview?.approvedDedications ?? []);

  return (
    <div className="min-h-screen bg-[var(--wp-bg-canvas)] text-[var(--wp-text-primary)] transition-colors duration-200">
      {/* 3-Zone Admin Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--wp-border)] bg-[var(--wp-bg-canvas)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex items-center gap-2 font-display text-lg font-extrabold tracking-tight text-[var(--wp-text-primary)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <VinylDiscMark size={28} />
              <span>WePlay</span>
            </button>
            <span className="text-xs text-[var(--wp-border-strong)]" aria-hidden="true">
              /
            </span>
            <span className="truncate text-xs font-semibold text-[var(--wp-text-secondary)]">
              Admin Console · {overview?.venue.name ?? venueSlug}
            </span>
          </div>

          <nav
            aria-label="Venue surfaces"
            className="hidden items-center gap-5 text-xs font-semibold text-[var(--wp-text-secondary)] md:flex"
          >
            <button
              type="button"
              onClick={() => onNavigate(`/${venueSlug}/t/T1`)}
              className="hover:text-[var(--wp-text-primary)] whitespace-nowrap cursor-pointer"
            >
              Guest PWA
            </button>
            <button
              type="button"
              onClick={() => onNavigate(`/screen/${venueSlug}`)}
              className="hover:text-[var(--wp-text-primary)] whitespace-nowrap cursor-pointer"
            >
              TV Screen
            </button>
            <button
              type="button"
              onClick={() => onNavigate(`/host/${venueSlug}`)}
              className="hover:text-[var(--wp-accent)] whitespace-nowrap cursor-pointer"
            >
              Host Player
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            <ThemeToggle />
            {admin ? (
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <ConnectionBanner />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {toast ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-3 rounded-xl border border-[var(--wp-positive)]/40 bg-[var(--wp-positive-bg)] px-4 py-2.5 text-xs font-medium text-[var(--wp-positive-ink)]"
          >
            <span>{toast.message}</span>
            <button type="button" onClick={clearToast} aria-label="Dismiss" className="cursor-pointer">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {actionError ? (
          <p
            role="alert"
            className="rounded-xl border border-[var(--wp-accent)]/40 bg-[var(--wp-accent)]/10 px-4 py-2.5 text-xs font-medium text-[var(--wp-text-primary)]"
          >
            {actionError}
          </p>
        ) : null}

        {authLoading ? (
          <p className="py-12 text-center text-sm text-[var(--wp-text-secondary)]">
            Checking venue admin session…
          </p>
        ) : !admin ? (
          /* Admin Auth Gate */
          <section
            aria-labelledby="admin-login-heading"
            className="mx-auto max-w-md rounded-2xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] p-6 sm:p-8"
          >
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--wp-accent)]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Venue Operations Access</span>
            </p>
            <h1
              id="admin-login-heading"
              className="mt-2 font-display text-2xl font-extrabold text-[var(--wp-text-primary)]"
            >
              {needsSetup ? 'Claim Venue Admin' : 'Sign in to Admin Console'}
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--wp-text-secondary)]">
              {needsSetup
                ? 'First-run setup: set your venue owner password (8+ chars) to unlock live tables, pricing, promos, and TV moderation.'
                : 'Sign in with your venue owner credentials to manage tables, pricing, promos, and dedications.'}
            </p>

            <form onSubmit={handleAuthSubmit} className="mt-5 space-y-3.5">
              <div>
                <label htmlFor="console-admin-email" className="block text-xs font-medium text-[var(--wp-text-secondary)]">
                  Admin Email
                </label>
                <input
                  id="console-admin-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3.5 text-sm text-[var(--wp-text-primary)]"
                />
              </div>
              <div>
                <label htmlFor="console-admin-password" className="block text-xs font-medium text-[var(--wp-text-secondary)]">
                  Password
                </label>
                <input
                  id="console-admin-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={needsSetup ? 'Choose a password (8+ chars)' : 'Enter venue password'}
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3.5 text-sm text-[var(--wp-text-primary)]"
                />
              </div>

              {authError ? (
                <p role="alert" className="text-xs font-medium text-[var(--wp-accent)]">
                  {authError}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={authBusy}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--wp-accent)] px-4 py-2.5 text-sm font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] disabled:opacity-60 cursor-pointer"
              >
                {authBusy ? 'Authenticating…' : needsSetup ? 'Claim Admin & Open Console' : 'Sign In'}
              </button>
            </form>
          </section>
        ) : (
          /* Authenticated Venue Admin Dashboard */
          <>
            {/* Top Live Player + Market Ticker Bar */}
            <section className="grid gap-5 lg:grid-cols-12">
              <div className="flex flex-col justify-between rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-5 lg:col-span-7">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--wp-text-secondary)]">
                      <Radio className="h-3.5 w-3.5 text-[var(--wp-accent)]" aria-hidden="true" />
                      <span>
                        Live Player Control · {effectiveHostPlayback?.connected ? `Host ${effectiveHostPlayback.state}` : 'Host Standby'}
                      </span>
                    </p>
                    <h1 className="mt-1 truncate font-display text-2xl font-extrabold text-[var(--wp-text-primary)]">
                      {nowPlaying ? nowPlaying.title : 'Queue Idle'}
                    </h1>
                    <p className="truncate text-xs text-[var(--wp-text-secondary)]">
                      {nowPlaying
                        ? `${nowPlaying.artist} · Table ${nowPlaying.tableCode}${
                            nowPlaying.tier === 'PRIORITY'
                              ? ` · Priority ${formatPaiseToRupees(nowPlaying.bidPaise)}`
                              : ''
                          }`
                        : 'Start Fallback or wait for a guest table request.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigate(`/screen/${venueSlug}`)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
                    >
                      <Tv className="h-3.5 w-3.5 text-[var(--wp-ticker)]" aria-hidden="true" />
                      <span>Live TV Screen</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate(`/host/${venueSlug}`)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--wp-accent)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap cursor-pointer"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Host Deck</span>
                    </button>
                  </div>
                </div>

                {/* Primary Live Control Strip */}
                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[var(--wp-border)] pt-4">
                  {effectiveHostPlayback?.state === 'PLAYING' ? (
                    <button
                      type="button"
                      disabled={busyKey === 'HOST_PAUSE'}
                      onClick={() => void runCommand('HOST_PAUSE', undefined, 'Paused venue speakers.')}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                    >
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pause</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyKey === 'HOST_RESUME' || busyKey === 'START_FALLBACK'}
                      onClick={() =>
                        void runCommand(
                          nowPlaying ? 'HOST_RESUME' : 'START_FALLBACK',
                          undefined,
                          nowPlaying ? 'Resumed venue speakers.' : 'Started House Auto-Fallback track.'
                        )
                      }
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{nowPlaying ? 'Resume' : 'Start Fallback'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!nowPlaying || busyKey === 'SKIP_TRACK'}
                    onClick={() => void runCommand('SKIP_TRACK', undefined, 'Skipped current track.')}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] disabled:opacity-40 cursor-pointer"
                  >
                    <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Skip</span>
                  </button>

                  <button
                    type="button"
                    disabled={!nowPlaying || busyKey === 'NUKE_TRACK'}
                    onClick={() =>
                      nowPlaying &&
                      void runCommand(
                        'NUKE_TRACK',
                        { queueItemId: nowPlaying.id, banTrack: false },
                        'Nuked track and issued auto-refund if Priority.'
                      )
                    }
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-accent)]/50 bg-[var(--wp-accent)]/10 px-3.5 py-2 text-xs font-semibold text-[var(--wp-accent)] hover:bg-[var(--wp-accent)] hover:text-[var(--wp-accent-ink)] disabled:opacity-40 cursor-pointer"
                  >
                    <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Instant Nuke</span>
                  </button>

                  <button
                    type="button"
                    disabled={!nowPlaying || busyKey === 'NUKE_TRACK'}
                    onClick={() =>
                      nowPlaying &&
                      void runCommand(
                        'NUKE_TRACK',
                        { queueItemId: nowPlaying.id, banTrack: true },
                        'Nuked track and permanently banned it from this venue.'
                      )
                    }
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:border-[var(--wp-accent)] hover:text-[var(--wp-accent)] disabled:opacity-40 cursor-pointer"
                  >
                    <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Nuke &amp; Ban</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyKey === 'TOGGLE_FREEZE'}
                    onClick={() =>
                      void runCommand(
                        'TOGGLE_FREEZE',
                        { frozen: !effectiveConfig?.queueFrozen },
                        effectiveConfig?.queueFrozen ? 'Queue unfrozen.' : 'Queue frozen — guest adds paused.'
                      )
                    }
                    className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                      effectiveConfig?.queueFrozen
                        ? 'bg-[var(--wp-accent)] text-[var(--wp-accent-ink)]'
                        : 'border border-[var(--wp-border-strong)] text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)]'
                    }`}
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{effectiveConfig?.queueFrozen ? 'Unfreeze Queue' : 'Freeze Queue'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyKey === 'TRIGGER_CRASH'}
                    onClick={() =>
                      void runCommand(
                        'TRIGGER_CRASH',
                        { durationMs: 300_000 },
                        'Market Crash triggered! Priority skips dropped to ₹15 for 5 minutes.'
                      )
                    }
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--wp-positive-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-positive-ink)] hover:opacity-90 cursor-pointer"
                  >
                    <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Market Crash (5m)</span>
                  </button>
                </div>
              </div>

              {/* Right Market Ticker Summary */}
              <div className="flex flex-col justify-between rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-5 lg:col-span-5">
                <TickerSparkline
                  ticker={ticker}
                  fallbackPricePaise={effectiveConfig?.currentPricePaise ?? 1900}
                  fallbackFloorPaise={effectiveConfig?.floorPaise ?? 1900}
                  fallbackCeilingPaise={effectiveConfig?.ceilingPaise ?? 9900}
                />
                <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-[var(--wp-border)] pt-3 text-xs">
                  <div>
                    <dt className="text-[var(--wp-text-secondary)]">Up Next</dt>
                    <dd className="mt-0.5 font-mono text-base font-bold tabular-nums text-[var(--wp-text-primary)]">
                      {queue.length}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--wp-text-secondary)]">Open Tables</dt>
                    <dd className="mt-0.5 font-mono text-base font-bold tabular-nums text-[var(--wp-text-primary)]">
                      {overview?.openTables.length ?? 0}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--wp-text-secondary)]">Pending TV</dt>
                    <dd className="mt-0.5 font-mono text-base font-bold tabular-nums text-[var(--wp-accent)]">
                      {pendingDedications.length}
                    </dd>
                  </div>
                </dl>
              </div>
            </section>

            {/* Main 2-Column Operations Workspace */}
            <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
              {/* LEFT COLUMN: Dedication Moderation + Open Tables + Promo Banners */}
              <div className="space-y-6 lg:col-span-7">
                {/* 1-Tap Dedication Moderation Queue */}
                <section
                  aria-labelledby="dedication-mod-heading"
                  className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-5"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--wp-border)] pb-3">
                    <div>
                      <h2
                        id="dedication-mod-heading"
                        className="flex items-center gap-2 font-display text-lg font-bold text-[var(--wp-text-primary)]"
                      >
                        <Megaphone className="h-4 w-4 text-[var(--wp-accent)]" aria-hidden="true" />
                        <span>TV Shoutout Moderation ({pendingDedications.length})</span>
                      </h2>
                      <p className="mt-0.5 text-xs text-[var(--wp-text-secondary)]">
                        Approve to push live to the venue TV screen, or reject for an instant automatic table refund.
                      </p>
                    </div>
                  </div>

                  {pendingDedications.length === 0 ? (
                    <p className="py-5 text-xs text-[var(--wp-text-secondary)]">
                      No pending guest shoutouts waiting for approval.
                    </p>
                  ) : (
                    <ul className="mt-3 divide-y divide-[var(--wp-border)]">
                      {pendingDedications.map((ded) => (
                        <li
                          key={ded.id}
                          className="flex flex-wrap items-center justify-between gap-3 py-3"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-[var(--wp-text-primary)]">
                              “{ded.message}”
                            </p>
                            <p className="mt-0.5 font-mono text-xs text-[var(--wp-text-secondary)]">
                              Table {ded.tableCode} · Fee {formatPaiseToRupees(ded.amountPaise)}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={busyKey === 'MODERATE_DEDICATION'}
                              onClick={() =>
                                void runCommand(
                                  'MODERATE_DEDICATION',
                                  { dedicationId: ded.id, decision: 'APPROVED' },
                                  `Approved Table ${ded.tableCode} shoutout to TV screen!`
                                )
                              }
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[var(--wp-positive-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-positive-ink)] hover:opacity-90 cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === 'MODERATE_DEDICATION'}
                              onClick={() =>
                                void runCommand(
                                  'MODERATE_DEDICATION',
                                  { dedicationId: ded.id, decision: 'REJECTED' },
                                  `Rejected Table ${ded.tableCode} shoutout & auto-refunded.`
                                )
                              }
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[var(--wp-border-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-secondary)] hover:border-[var(--wp-accent)] hover:text-[var(--wp-accent)] cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Reject &amp; Refund</span>
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  {approvedDedications.length > 0 ? (
                    <div className="mt-4 border-t border-[var(--wp-border)] pt-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--wp-text-secondary)]">
                        Recently Live on TV
                      </p>
                      <ul className="mt-1.5 space-y-1">
                        {approvedDedications.slice(0, 3).map((d) => (
                          <li key={d.id} className="truncate text-xs text-[var(--wp-text-secondary)]">
                            <strong className="font-mono text-[var(--wp-text-primary)]">
                              Table {d.tableCode}:
                            </strong>{' '}
                            “{d.message}”
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </section>

                {/* Open Tables Board + Itemized Bills + 1-Tap Settle & CSV */}
                <section
                  aria-labelledby="open-tables-heading"
                  className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-5"
                >
                  <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--wp-border)] pb-4">
                    <div>
                      <h2
                        id="open-tables-heading"
                        className="flex items-center gap-2 font-display text-lg font-bold text-[var(--wp-text-primary)]"
                      >
                        <Users className="h-4 w-4 text-[var(--wp-ticker)]" aria-hidden="true" />
                        <span>Live Open Tables ({overview?.openTables.length ?? 0})</span>
                      </h2>
                      <p className="mt-0.5 text-xs text-[var(--wp-text-secondary)]">
                        Issue 4-digit table PINs, inspect itemized table bills, and settle with 1-tap CSV export.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPrintTentsOpen(true)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
                      >
                        <Printer className="h-3.5 w-3.5 text-[var(--wp-ticker)]" aria-hidden="true" />
                        <span>Print QR Tents</span>
                      </button>

                      <form onSubmit={handleOpenTable} className="flex items-center gap-2">
                        <label htmlFor="admin-open-table-code" className="sr-only">
                          Table code to open
                        </label>
                        <input
                          id="admin-open-table-code"
                          type="text"
                          maxLength={8}
                          value={tableCodeInput}
                          onChange={(e) => setTableCodeInput(e.target.value.toUpperCase())}
                          placeholder="T1"
                          className="min-h-[40px] w-24 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 font-mono text-sm font-semibold uppercase text-[var(--wp-text-primary)]"
                        />
                        <button
                          type="submit"
                          disabled={busyKey === 'open-table'}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--wp-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap cursor-pointer"
                        >
                          <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Open / Rotate PIN</span>
                        </button>
                      </form>
                    </div>
                  </div>

                  {!overview?.openTables.length ? (
                    <p className="py-6 text-xs text-[var(--wp-text-secondary)]">
                      No open tables right now. Enter a table code like T1 above to generate a 4-digit PIN.
                    </p>
                  ) : (
                    <ul className="mt-3 divide-y divide-[var(--wp-border)]">
                      {overview.openTables.map((tbl) => {
                        const isExpanded = expandedTableId === tbl.id;
                        const entries = tbl.ledgerEntries ?? [];
                        return (
                          <li key={tbl.id} className="py-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2.5">
                                  <span className="font-display text-base font-extrabold text-[var(--wp-text-primary)]">
                                    Table {tbl.tableCode}
                                  </span>
                                  <span className="rounded-lg bg-[var(--wp-bg-subtle)] px-2 py-0.5 font-mono text-xs font-bold tracking-widest text-[var(--wp-accent)]">
                                    PIN {tbl.pin}
                                  </span>
                                </div>
                                <p className="mt-0.5 font-mono text-xs tabular-nums text-[var(--wp-text-secondary)]">
                                  Bill {formatPaiseToRupees(tbl.totalSpentPaise)} · {tbl.itemCount} items · Free adds {tbl.freeAddsUsed}
                                </p>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setExpandedTableId(isExpanded ? null : tbl.id)}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--wp-border-strong)] px-2.5 py-1 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                                >
                                  <span>Bill</span>
                                  {isExpanded ? (
                                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleCopyTableLink(tbl.tableCode)}
                                  aria-label={`Copy guest QR link for Table ${tbl.tableCode}`}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--wp-border-strong)] px-2.5 py-1 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                                >
                                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>QR Link</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onNavigate(`/${venueSlug}/t/${tbl.tableCode}`)}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--wp-border-strong)] px-2.5 py-1 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Guest</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `settle:${tbl.id}`}
                                  onClick={() => void handleSettleTable(tbl)}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[var(--wp-positive-bg)] px-3 py-1 text-xs font-semibold text-[var(--wp-positive-ink)] hover:opacity-90 cursor-pointer"
                                >
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Settle &amp; CSV</span>
                                </button>
                              </div>
                            </div>

                            {isExpanded ? (
                              <div className="mt-3 rounded-xl bg-[var(--wp-bg-canvas)] p-3 text-xs">
                                {entries.length === 0 ? (
                                  <p className="text-[var(--wp-text-secondary)]">
                                    No paid items logged for Table {tbl.tableCode} yet.
                                  </p>
                                ) : (
                                  <ul className="divide-y divide-[var(--wp-border)]">
                                    {entries.map((e) => (
                                      <li key={e.id} className="flex items-center justify-between gap-2 py-1.5">
                                        <span
                                          className={`truncate ${
                                            e.status === 'REFUNDED'
                                              ? 'line-through text-[var(--wp-text-secondary)]'
                                              : 'text-[var(--wp-text-primary)]'
                                          }`}
                                        >
                                          {e.description} ({e.actionType})
                                        </span>
                                        <span className="shrink-0 font-mono font-semibold tabular-nums">
                                          {e.status === 'REFUNDED' ? 'REFUNDED' : formatPaiseToRupees(e.amountPaise)}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                {/* Digital Table Tent Promo Banner Editor */}
                <section
                  aria-labelledby="promo-editor-heading"
                  className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-5"
                >
                  <div className="border-b border-[var(--wp-border)] pb-3">
                    <h2
                      id="promo-editor-heading"
                      className="flex items-center gap-2 font-display text-lg font-bold text-[var(--wp-text-primary)]"
                    >
                      <Tag className="h-4 w-4 text-[var(--wp-info)]" aria-hidden="true" />
                      <span>Digital Table Tent Promos</span>
                    </h2>
                    <p className="mt-0.5 text-xs text-[var(--wp-text-secondary)]">
                      Active banners push immediately to every seated Guest PWA and the Live TV Screen.
                    </p>
                  </div>

                  <form onSubmit={handleCreatePromo} className="mt-4 grid gap-2.5 sm:grid-cols-12">
                    <div className="sm:col-span-4">
                      <label htmlFor="promo-title" className="sr-only">
                        Promo headline
                      </label>
                      <input
                        id="promo-title"
                        type="text"
                        required
                        maxLength={80}
                        value={promoTitle}
                        onChange={(e) => setPromoTitle(e.target.value)}
                        placeholder="Happy Hour · 2-for-1 Craft Pint"
                        className="w-full min-h-[40px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 text-xs text-[var(--wp-text-primary)]"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label htmlFor="promo-subtitle" className="sr-only">
                        Promo subtitle
                      </label>
                      <input
                        id="promo-subtitle"
                        type="text"
                        required
                        maxLength={140}
                        value={promoSubtitle}
                        onChange={(e) => setPromoSubtitle(e.target.value)}
                        placeholder="Ask your server before 8 PM"
                        className="w-full min-h-[40px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 text-xs text-[var(--wp-text-primary)]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="promo-badge" className="sr-only">
                        Badge text
                      </label>
                      <input
                        id="promo-badge"
                        type="text"
                        maxLength={24}
                        value={promoBadge}
                        onChange={(e) => setPromoBadge(e.target.value)}
                        placeholder="OFFER"
                        className="w-full min-h-[40px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-2.5 font-mono text-xs text-[var(--wp-text-primary)]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <button
                        type="submit"
                        disabled={busyKey === 'promo-create'}
                        className="inline-flex min-h-[40px] w-full items-center justify-center gap-1 rounded-xl bg-[var(--wp-accent)] px-3 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Publish</span>
                      </button>
                    </div>
                  </form>

                  {overview?.promos.length ? (
                    <ul className="mt-4 divide-y divide-[var(--wp-border)]">
                      {overview.promos.map((promo) => (
                        <li
                          key={promo.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-semibold text-[var(--wp-text-primary)]">
                              {promo.title}
                            </p>
                            <p className="truncate text-[var(--wp-text-secondary)]">
                              {promo.subtitle}
                              {promo.badgeText ? ` · ${promo.badgeText}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={busyKey === `promo:${promo.id}`}
                              onClick={() => void handleTogglePromo(promo)}
                              className={`inline-flex min-h-[34px] items-center rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                                promo.isActive
                                  ? 'bg-[var(--wp-positive-bg)] text-[var(--wp-positive-ink)]'
                                  : 'border border-[var(--wp-border-strong)] text-[var(--wp-text-secondary)]'
                              }`}
                            >
                              {promo.isActive ? 'Live' : 'Paused'}
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `promo-del:${promo.id}`}
                              onClick={() => void handleDeletePromo(promo.id)}
                              aria-label={`Delete promo ${promo.title}`}
                              className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-[var(--wp-border-strong)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-accent)] cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              </div>

              {/* RIGHT COLUMN: Dynamic Pricing Sliders + Vibe Control / Spotify / Autopilot + Blocklist */}
              <div className="space-y-6 lg:col-span-5">
                {/* Dynamic Pricing & Spend Cap Sliders */}
                <section
                  aria-labelledby="pricing-sliders-heading"
                  className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-5"
                >
                  <h2
                    id="pricing-sliders-heading"
                    className="flex items-center gap-2 font-display text-lg font-bold text-[var(--wp-text-primary)]"
                  >
                    <Sliders className="h-4 w-4 text-[var(--wp-ticker)]" aria-hidden="true" />
                    <span>Pricing Bounds &amp; Spend Cap</span>
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--wp-text-secondary)]">
                    Set the Music Stock Exchange floor, ceiling, and per-table safety cap.
                  </p>

                  <form onSubmit={handleSavePricing} className="mt-4 space-y-4">
                    <div>
                      <div className="flex items-center justify-between text-xs">
                        <label htmlFor="slider-floor" className="font-medium text-[var(--wp-text-secondary)]">
                          Floor Price (Base Priority Skip)
                        </label>
                        <span className="font-mono font-bold tabular-nums text-[var(--wp-text-primary)]">
                          ₹{floorRs}
                        </span>
                      </div>
                      <input
                        id="slider-floor"
                        type="range"
                        min={5}
                        max={80}
                        step={1}
                        value={floorRs}
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          setFloorRs(next);
                          if (ceilingRs < next + 10) setCeilingRs(next + 10);
                        }}
                        className="mt-1.5 w-full accent-[var(--wp-accent)]"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs">
                        <label htmlFor="slider-ceiling" className="font-medium text-[var(--wp-text-secondary)]">
                          Ceiling Price (Peak Surge Cap)
                        </label>
                        <span className="font-mono font-bold tabular-nums text-[var(--wp-text-primary)]">
                          ₹{ceilingRs}
                        </span>
                      </div>
                      <input
                        id="slider-ceiling"
                        type="range"
                        min={Math.max(25, floorRs + 10)}
                        max={250}
                        step={5}
                        value={ceilingRs}
                        onChange={(e) => setCeilingRs(Number(e.target.value))}
                        className="mt-1.5 w-full accent-[var(--wp-ticker)]"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs">
                        <label htmlFor="slider-spend-cap" className="font-medium text-[var(--wp-text-secondary)]">
                          Per-Table Spend Cap
                        </label>
                        <span className="font-mono font-bold tabular-nums text-[var(--wp-text-primary)]">
                          ₹{spendCapRs}
                        </span>
                      </div>
                      <input
                        id="slider-spend-cap"
                        type="range"
                        min={100}
                        max={2500}
                        step={50}
                        value={spendCapRs}
                        onChange={(e) => setSpendCapRs(Number(e.target.value))}
                        className="mt-1.5 w-full accent-[var(--wp-positive)]"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={busyKey === 'UPDATE_CONFIG'}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--wp-accent)] px-4 py-2 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Apply Pricing &amp; Cap Bounds</span>
                    </button>
                  </form>
                </section>

                {/* Vibe Control, Spotify Sync, Autopilot & Blocklist */}
                {overview ? (
                  <section className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-5">
                    <div className="mb-3 flex items-center gap-2">
                      <Disc3 className="h-4 w-4 text-[var(--wp-accent)]" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold text-[var(--wp-text-primary)]">
                        Vibe Autopilot &amp; Guardrails
                      </h2>
                    </div>

                    <VibeControlPanel
                      venueSlug={venueSlug}
                      venueTimezone={overview.venue.timezone}
                      roomConfig={effectiveConfig ?? overview.roomConfig}
                      hostPlayback={effectiveHostPlayback ?? undefined}
                      spotify={overview.spotify}
                      playlists={overview.playlists}
                      schedules={overview.schedules}
                      onRefreshOverview={fetchOverview}
                      onCatalogChanged={() => {
                        void fetchOverview();
                      }}
                      onOpenHostPlayer={() => onNavigate(`/host/${venueSlug}`)}
                    />

                    {/* Active Blocklist Entries */}
                    {overview.blocklist.length > 0 ? (
                      <div className="mt-5 border-t border-[var(--wp-border)] pt-4">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--wp-text-secondary)]">
                          Active Venue Blocklist ({overview.blocklist.length})
                        </h3>
                        <ul className="mt-2 divide-y divide-[var(--wp-border)]">
                          {overview.blocklist.map((entry) => (
                            <li
                              key={entry.id}
                              className="flex items-center justify-between gap-2 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-[var(--wp-text-primary)]">
                                  {entry.label}
                                </p>
                                <p className="font-mono text-[11px] text-[var(--wp-text-secondary)]">
                                  {entry.entityType} · {entry.spotifyId}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={busyKey === `unban:${entry.id}`}
                                onClick={() => void handleUnban(entry.id)}
                                className="inline-flex min-h-[32px] items-center rounded-lg border border-[var(--wp-border-strong)] px-2.5 py-1 text-xs font-semibold text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)] cursor-pointer"
                              >
                                Unban
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </section>
                ) : null}
              </div>
            </div>
          </>
        )}
      </main>

      <PrintableTableTentsModal
        open={printTentsOpen}
        venueSlug={venueSlug}
        venueName={overview?.venue.name ?? 'The Brew Room'}
        venueCity={overview?.venue.city ?? 'Andheri, Mumbai'}
        tables={
          overview?.openTables.map((t) => ({
            tableCode: t.tableCode,
            pin: t.pin,
          })) ?? []
        }
        onClose={() => setPrintTentsOpen(false)}
      />
    </div>
  );
}
