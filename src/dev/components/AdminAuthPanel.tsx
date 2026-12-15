import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Download,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Zap,
} from 'lucide-react';
import { formatPaiseToRupees } from '../../shared/constants';
import { isMarketCrashActive } from '../../shared/pricing';
import type { AdminUser, BlocklistEntry, HostPlaybackStatus, RoomConfig, TableSession } from '../../shared/types';
import { useRoomStore } from '../../stores/roomStore';
import {
  VibeControlPanel,
  type CuratedPlaylistRow,
  type PlaylistScheduleRow,
  type SpotifyConnectionStatus,
} from './VibeControlPanel';

interface AuthStatusResponse {
  venueSlug: string;
  adminEmail: string;
  needsSetup: boolean;
  envManaged: boolean;
  authenticated: boolean;
}

interface AdminTableRow extends TableSession {
  pin: string | null;
  itemCount?: number;
}

interface ArchivedSessionSummary {
  id: string;
  tableCode: string;
  totalPaise: number;
  itemCount: number;
  openedAt: number;
  settledAt: number;
  paymentMode: string;
}

interface AdminOverviewResponse {
  venue: {
    id: string;
    slug: string;
    name: string;
    city: string;
    timezone: string;
  };
  admin: AdminUser;
  roomConfig: RoomConfig;
  roomHealth: {
    venueSlug: string;
    appliedMigrations: number[];
    currentPricePaise: number;
    openTableCount: number;
    queuedCount: number;
  };
  hostPlayback?: HostPlaybackStatus;
  spotify?: SpotifyConnectionStatus;
  playlists: CuratedPlaylistRow[];
  schedules?: PlaylistScheduleRow[];
  openTables: AdminTableRow[];
  blocklist: BlocklistEntry[];
  archivedSummary?: {
    settledCount: number;
    totalRevenuePaise: number;
    recentSessions: ArchivedSessionSummary[];
  };
}

interface AdminAuthPanelProps {
  onAdminAuthChange: (signedIn: boolean) => void;
  onTablesChanged: () => void;
  onCatalogChanged: () => void;
  onOpenHostPlayer: () => void;
}

export function AdminAuthPanel({
  onAdminAuthChange,
  onTablesChanged,
  onCatalogChanged,
  onOpenHostPlayer,
}: AdminAuthPanelProps) {
  const role = useRoomStore((s) => s.role);
  const liveTicker = useRoomStore((s) => s.ticker);
  const allOpenTablesLive = useRoomStore((s) => s.allOpenTables);
  const connectRoom = useRoomStore((s) => s.connectRoom);
  const setInfoToast = useRoomStore((s) => s.setInfoToast);

  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [email, setEmail] = useState('admin@thebrewroom.in');
  const [password, setPassword] = useState('');
  const [newTableCode, setNewTableCode] = useState('T1');
  const [floorInput, setFloorInput] = useState('19');
  const [ceilingInput, setCeilingInput] = useState('99');
  const [capInput, setCapInput] = useState('500');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [guardCheckMsg, setGuardCheckMsg] = useState<string | null>(null);

  const loadInitialState = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const statusRes = await fetch('/api/auth/status', { credentials: 'include' });
      if (!statusRes.ok) {
        setOverview(null);
        onAdminAuthChange(false);
        return;
      }

      const s = (await statusRes.json()) as AuthStatusResponse;
      setStatus(s);
      setEmail(s.adminEmail);

      if (s.authenticated) {
        const overviewRes = await fetch('/api/admin/venues/the-brew-room/overview', {
          credentials: 'include',
        });
        if (overviewRes.ok) {
          const ov = (await overviewRes.json()) as AdminOverviewResponse;
          setOverview(ov);
          setFloorInput(String(Math.round(ov.roomConfig.floorPaise / 100)));
          setCeilingInput(String(Math.round(ov.roomConfig.ceilingPaise / 100)));
          setCapInput(String(Math.round(ov.roomConfig.tableSpendCapPaise / 100)));
          onAdminAuthChange(true);
        } else {
          setOverview(null);
          onAdminAuthChange(false);
        }
      } else {
        setOverview(null);
        onAdminAuthChange(false);
      }
    } catch {
      setErrorMsg('Unable to reach the WePlay server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadInitialState();
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setGuardCheckMsg(null);

    if (!email.trim() || !password) {
      setErrorMsg('Please enter both email and password.');
      return;
    }

    const endpoint = status?.needsSetup ? '/api/auth/setup' : '/api/auth/login';
    setSubmitting(true);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'WePlay',
        },
        body: JSON.stringify({ email: email.trim(), password }),
      });

      const body = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setErrorMsg(body.error?.message ?? 'Authentication failed.');
        return;
      }

      setPassword('');
      await loadInitialState();
      if (useRoomStore.getState().role !== 'guest') {
        connectRoom({ venueSlug: 'the-brew-room', role: 'admin' });
      }
    } catch {
      setErrorMsg('Network error while signing in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    setSubmitting(true);
    setGuardCheckMsg(null);
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'WePlay' },
      });
      setOverview(null);
      onAdminAuthChange(false);
      if (useRoomStore.getState().role === 'admin') {
        connectRoom({ venueSlug: 'the-brew-room', role: 'screen' });
      }
      await loadInitialState();
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenOrRotateTable = async (codeToOpen: string) => {
    const trimmed = codeToOpen.trim().toUpperCase();
    if (!trimmed) return;
    setErrorMsg(null);
    const res = await fetch('/api/admin/venues/the-brew-room/tables/open', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
      },
      body: JSON.stringify({ tableCode: trimmed }),
    });
    const body = (await res.json()) as { pin?: string; session?: TableSession; error?: { message?: string } };
    if (!res.ok) {
      setErrorMsg(body.error?.message ?? 'Could not open table.');
      return;
    }
    setInfoToast(`Table ${trimmed} active — 4-digit PIN: ${body.pin}`);
    onTablesChanged();
    await loadInitialState();
    const match = /^T(\d+)$/.exec(trimmed);
    if (match) {
      setNewTableCode(`T${Number(match[1]) + 1}`);
    }
  };

  const handleSettleTable = async (tableCode: string) => {
    setErrorMsg(null);
    const res = await fetch(`/api/venues/the-brew-room/tables/${encodeURIComponent(tableCode)}/settle`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'WePlay' },
    });
    const body = (await res.json()) as {
      ok?: boolean;
      archived?: { session: { totalSpentPaise: number; tableCode: string } };
      error?: { message?: string };
    };
    if (!res.ok) {
      setErrorMsg(body.error?.message ?? `Could not settle Table ${tableCode}.`);
      return;
    }
    const settledTotal = body.archived?.session.totalSpentPaise ?? 0;
    setInfoToast(`Table ${tableCode} settled and archived (${formatPaiseToRupees(settledTotal)}).`);
    onTablesChanged();
    await loadInitialState();
  };

  const handleTriggerCrash = async () => {
    setErrorMsg(null);
    const res = await fetch('/api/admin/venues/the-brew-room/command', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
      },
      body: JSON.stringify({
        command: 'TRIGGER_CRASH',
        payload: { durationMs: 300_000 },
      }),
    });
    if (!res.ok) {
      setErrorMsg('Could not trigger Market Crash.');
      return;
    }
    setInfoToast('Market Crash activated! Priority Play locked at ₹15 for 5 minutes.');
    await loadInitialState();
  };

  const handleUpdatePricing = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const floorRupees = Number(floorInput);
    const ceilingRupees = Number(ceilingInput);
    const capRupees = Number(capInput);

    if (
      !Number.isFinite(floorRupees) ||
      !Number.isFinite(ceilingRupees) ||
      !Number.isFinite(capRupees) ||
      floorRupees < 1 ||
      ceilingRupees < floorRupees ||
      capRupees < floorRupees
    ) {
      setErrorMsg('Ensure Floor >= ₹1, Ceiling >= Floor, and Spend Cap >= Floor.');
      return;
    }

    const res = await fetch('/api/admin/venues/the-brew-room/command', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
      },
      body: JSON.stringify({
        command: 'UPDATE_CONFIG',
        payload: {
          floorPaise: Math.round(floorRupees * 100),
          ceilingPaise: Math.round(ceilingRupees * 100),
          tableSpendCapPaise: Math.round(capRupees * 100),
        },
      }),
    });
    if (!res.ok) {
      setErrorMsg('Failed to update pricing bounds.');
      return;
    }
    setInfoToast(`Updated bounds: ₹${floorRupees}–₹${ceilingRupees}, table cap ₹${capRupees}.`);
    await loadInitialState();
  };

  const handleExportCsv = async () => {
    setErrorMsg(null);
    const res = await fetch('/api/venues/the-brew-room/reports/ledger.csv', {
      credentials: 'include',
    });
    if (!res.ok) {
      setErrorMsg('Could not export ledger CSV.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'the-brew-room-ledger.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setInfoToast('Exported settled table ledger CSV.');
  };

  const handleRemoveBlocklist = async (id: string) => {
    const res = await fetch(`/api/admin/venues/the-brew-room/blocklist/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: { 'X-Requested-With': 'WePlay' },
    });
    if (res.ok) {
      await loadInitialState();
    }
  };

  const handleVerifyUnauthGuard = async () => {
    setGuardCheckMsg(null);
    const res = await fetch('/api/admin/venues/the-brew-room/overview', {
      credentials: 'omit',
    });
    if (res.status === 401) {
      setGuardCheckMsg('Verified: unauthenticated request blocked with HTTP 401.');
    } else {
      setGuardCheckMsg(`Unexpected HTTP ${res.status} response.`);
    }
  };

  const crashActive = isMarketCrashActive(liveTicker?.crashUntil ?? overview?.roomConfig.crashUntil ?? null, Date.now());

  return (
    <section
      id="admin-access"
      aria-labelledby="admin-access-heading"
      className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--wp-border)] pb-4">
        <div>
          <p className="text-xs font-medium text-[var(--wp-text-secondary)]">
            Venue Admin Console · HttpOnly JWT Cookie
          </p>
          <h2 id="admin-access-heading" className="mt-1 text-xl font-bold text-[var(--wp-text-primary)]">
            {overview ? 'Admin Operations & Market Controls' : status?.needsSetup ? 'Claim Admin Access' : 'Venue Admin Sign In'}
          </h2>
        </div>

        {overview ? (
          <div className="flex flex-wrap items-center gap-2">
            {role !== 'admin' ? (
              <button
                type="button"
                onClick={() => connectRoom({ venueSlug: 'the-brew-room', role: 'admin' })}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--wp-border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Admin WS
              </button>
            ) : null}
            <button
              type="button"
              onClick={handleLogout}
              disabled={submitting}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--wp-border-strong)] px-3.5 py-2 text-xs font-medium text-[var(--wp-text-primary)] transition-colors hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        ) : null}
      </div>

      {loading ? (
        <p className="py-8 text-sm text-[var(--wp-text-secondary)]">Checking admin session…</p>
      ) : overview ? (
        <div className="mt-5 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--wp-positive-bg)] px-4 py-3.5 text-sm text-[var(--wp-positive-ink)]">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">Signed in as {overview.admin.email}</p>
                <p className="mt-0.5 text-xs opacity-90">
                  {overview.venue.name} · Range {formatPaiseToRupees(overview.roomConfig.floorPaise)}–{formatPaiseToRupees(overview.roomConfig.ceilingPaise)} · Cap {formatPaiseToRupees(overview.roomConfig.tableSpendCapPaise)}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleTriggerCrash()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--wp-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{crashActive ? 'Extend Crash (5m)' : 'Trigger Market Crash (5m)'}</span>
            </button>
          </div>

          {errorMsg ? (
            <p role="alert" className="text-sm font-medium text-[var(--wp-accent)]">
              {errorMsg}
            </p>
          ) : null}

          {/* Open Tables, Rotating PINs & Settlement */}
          <div>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[var(--wp-text-primary)]">
                  Open Tables &amp; Live Tabs ({overview.openTables.length})
                </h3>
                <p className="text-xs text-[var(--wp-text-secondary)]">
                  Issue 4-digit PINs or settle tables to archive bills to the ledger.
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleOpenOrRotateTable(newTableCode);
                }}
                className="flex items-center gap-2"
              >
                <label htmlFor="open-table-code" className="sr-only">
                  Table code to open
                </label>
                <input
                  id="open-table-code"
                  type="text"
                  value={newTableCode}
                  onChange={(e) => setNewTableCode(e.target.value.toUpperCase())}
                  placeholder="T1"
                  className="w-20 min-h-[40px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 font-mono text-sm text-[var(--wp-text-primary)]"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--wp-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open Table</span>
                </button>
              </form>
            </div>

            {overview.openTables.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--wp-text-secondary)]">
                No tables open yet. Open T1 above to generate its 4-digit PIN.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[var(--wp-border)]">
                {overview.openTables.map((table) => {
                  const liveMatch = allOpenTablesLive.find((t) => t.id === table.id);
                  const liveSpent = liveMatch?.totalSpentPaise ?? table.totalSpentPaise;
                  return (
                    <li key={table.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div>
                        <p className="font-mono text-sm font-semibold text-[var(--wp-text-primary)]">
                          Table {table.tableCode}
                        </p>
                        <p className="text-xs text-[var(--wp-text-secondary)]">
                          Free adds: {table.freeAddsUsed}/{overview.roomConfig.freeQuotaPerHour}
                          <span aria-hidden="true"> · </span>
                          Bill: <span className="font-mono font-semibold tabular-nums text-[var(--wp-text-primary)]">{formatPaiseToRupees(liveSpent)}</span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold tracking-widest tabular-nums text-[var(--wp-ticker)]">
                          PIN {table.pin ?? '••••'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleOpenOrRotateTable(table.tableCode)}
                          aria-label={`Rotate PIN for Table ${table.tableCode}`}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--wp-border-strong)] px-2.5 py-1.5 text-xs font-medium text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Rotate</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSettleTable(table.tableCode)}
                          aria-label={`Settle Table ${table.tableCode}`}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[var(--wp-positive-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--wp-positive-ink)] hover:opacity-90 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Settle</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Pricing Bounds & Spend Cap */}
          <form onSubmit={handleUpdatePricing} className="border-t border-[var(--wp-border)] pt-4">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--wp-text-primary)]">
              <SlidersHorizontal className="h-4 w-4 text-[var(--wp-text-secondary)]" aria-hidden="true" />
              <span>Pricing Bounds &amp; Table Cap (₹)</span>
            </h3>
            <div className="mt-3 grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="cfg-floor" className="block text-xs text-[var(--wp-text-secondary)]">
                  Floor ₹
                </label>
                <input
                  id="cfg-floor"
                  type="number"
                  min={1}
                  value={floorInput}
                  onChange={(e) => setFloorInput(e.target.value)}
                  className="mt-1 w-full min-h-[38px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 font-mono text-sm text-[var(--wp-text-primary)]"
                />
              </div>
              <div>
                <label htmlFor="cfg-ceiling" className="block text-xs text-[var(--wp-text-secondary)]">
                  Ceiling ₹
                </label>
                <input
                  id="cfg-ceiling"
                  type="number"
                  min={1}
                  value={ceilingInput}
                  onChange={(e) => setCeilingInput(e.target.value)}
                  className="mt-1 w-full min-h-[38px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 font-mono text-sm text-[var(--wp-text-primary)]"
                />
              </div>
              <div>
                <label htmlFor="cfg-cap" className="block text-xs text-[var(--wp-text-secondary)]">
                  Spend Cap ₹
                </label>
                <input
                  id="cfg-cap"
                  type="number"
                  min={1}
                  value={capInput}
                  onChange={(e) => setCapInput(e.target.value)}
                  className="mt-1 w-full min-h-[38px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 font-mono text-sm text-[var(--wp-text-primary)]"
                />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="submit"
                className="inline-flex min-h-[38px] items-center rounded-xl border border-[var(--wp-border-strong)] px-3.5 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
              >
                Save Pricing Rules
              </button>
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3.5 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export Ledger CSV</span>
              </button>
            </div>
          </form>

          {/* Settled Archive Summary */}
          {overview.archivedSummary && overview.archivedSummary.settledCount > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--wp-bg-canvas)] px-4 py-3 text-xs text-[var(--wp-text-secondary)]">
              <span>
                Settled sessions archived: <strong className="font-mono text-[var(--wp-text-primary)]">{overview.archivedSummary.settledCount}</strong>
              </span>
              <span>
                Settled revenue:{' '}
                <strong className="font-mono text-[var(--wp-positive)]">
                  {formatPaiseToRupees(overview.archivedSummary.totalRevenuePaise)}
                </strong>
              </span>
            </div>
          ) : null}

          {/* Venue Blocklist */}
          {overview.blocklist.length > 0 ? (
            <div className="border-t border-[var(--wp-border)] pt-4">
              <h3 className="text-sm font-semibold text-[var(--wp-text-primary)]">
                Blocked Tracks &amp; Artists ({overview.blocklist.length})
              </h3>
              <ul className="mt-2 divide-y divide-[var(--wp-border)] text-sm">
                {overview.blocklist.map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-[var(--wp-text-primary)]">
                      {entry.label}{' '}
                      <span className="text-xs text-[var(--wp-text-secondary)]">({entry.entityType})</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRemoveBlocklist(entry.id)}
                      aria-label={`Unban ${entry.label}`}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--wp-border-strong)] px-2.5 py-1 text-xs text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Unban</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {/* Host Player, Spotify OAuth, Curated Playlists, Vibe Autopilot & Content Safety */}
          <VibeControlPanel
            venueSlug={overview.venue.slug}
            venueTimezone={overview.venue.timezone}
            roomConfig={overview.roomConfig}
            hostPlayback={overview.hostPlayback}
            spotify={overview.spotify}
            playlists={overview.playlists}
            schedules={overview.schedules ?? []}
            onRefreshOverview={loadInitialState}
            onCatalogChanged={onCatalogChanged}
            onOpenHostPlayer={onOpenHostPlayer}
          />
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
          {status?.needsSetup ? (
            <div className="rounded-xl bg-[var(--wp-info-bg)] px-4 py-3 text-sm text-[var(--wp-info-ink)]">
              First-run setup: choose an initial owner password (minimum 8 characters) to lock and claim{' '}
              <span className="font-mono font-semibold">{status.adminEmail}</span>.
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="admin-email"
                className="block text-sm font-medium text-[var(--wp-text-primary)]"
              >
                Admin Email
              </label>
              <input
                id="admin-email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3.5 py-2 text-sm text-[var(--wp-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--wp-accent)]"
              />
            </div>

            <div>
              <label
                htmlFor="admin-password"
                className="block text-sm font-medium text-[var(--wp-text-primary)]"
              >
                {status?.needsSetup ? 'Create Owner Password' : 'Password'}
              </label>
              <input
                id="admin-password"
                type="password"
                autoComplete={status?.needsSetup ? 'new-password' : 'current-password'}
                placeholder={status?.needsSetup ? 'Min. 8 characters' : 'Enter venue password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3.5 py-2 text-sm text-[var(--wp-text-primary)] placeholder:text-[var(--wp-text-secondary)]/70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--wp-accent)]"
              />
            </div>
          </div>

          {errorMsg ? (
            <p role="alert" className="text-sm font-medium text-[var(--wp-accent)]">
              {errorMsg}
            </p>
          ) : null}

          {guardCheckMsg ? (
            <p className="text-sm font-medium text-[var(--wp-positive-ink)]">{guardCheckMsg}</p>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--wp-accent)] px-5 py-2.5 text-sm font-semibold text-[var(--wp-accent-ink)] transition-colors hover:bg-[var(--wp-accent-hover)] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>{submitting ? 'Verifying…' : status?.needsSetup ? 'Claim Admin Account' : 'Sign In'}</span>
            </button>

            <button
              type="button"
              onClick={handleVerifyUnauthGuard}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--wp-border-strong)] px-4 py-2.5 text-sm font-medium text-[var(--wp-text-primary)] transition-colors hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Verify 401 Protection
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
