import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import QRCode from 'qrcode';
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Bot,
  Check,
  Disc3,
  Flame,
  Lock,
  Megaphone,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  SkipForward,
  Smartphone,
  Sparkles,
  ThumbsUp,
  Trash2,
  Tv,
  Unlock,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { AUX_WAR_ALERT_DURATION_MS } from '../../shared/auxTimer';
import { formatPaiseToRupees } from '../../shared/constants';
import { fuzzySearchTracks } from '../../shared/fuzzySearch';
import { getEffectivePrice, isMarketCrashActive } from '../../shared/pricing';
import type { RoomConfig, Track } from '../../shared/types';
import { useRoomStore } from '../../stores/roomStore';
import { ThemeToggle } from '../../components/ThemeToggle';
import { VinylDiscMark } from '../../components/VinylDiscMark';
import { PriceLockModal } from '../components/PriceLockModal';
import { AuxWarBattleWidget } from '../components/AuxWarBattleWidget';
import { AuxWarCountdown } from '../components/AuxWarCountdown';
import { VibeCardModal } from '../components/VibeCardModal';
import { PrintableTableTentsModal } from '../components/PrintableTableTentsModal';
import { TvAudioSpectrum } from '../components/TvAudioSpectrum';

interface DemoShowcasePageProps {
  onNavigate: (path: string) => void;
}

interface DemoTableSeedInfo {
  id: string;
  tableCode: string;
  pin: string;
  totalSpentPaise: number;
}

interface DemoBootstrapResponse {
  venueSlug: string;
  guestSession: { id: string; tableCode: string };
  guestToken: string;
  tables: DemoTableSeedInfo[];
  tracks: Track[];
  config: RoomConfig;
}

const DEMO_REACTIONS: Array<'🔥' | '💃' | '🎉' | '❤️' | '🎸'> = ['🔥', '💃', '🎉', '❤️', '🎸'];

function formatDuration(durationMs: number): string {
  const totalSec = Math.max(0, Math.floor(durationMs / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function DemoShowcasePage({ onNavigate }: DemoShowcasePageProps) {
  const prefersReducedMotion = useReducedMotion();

  const connectRoom = useRoomStore((s) => s.connectRoom);
  const disconnectRoom = useRoomStore((s) => s.disconnectRoom);
  const sendEvent = useRoomStore((s) => s.sendEvent);
  const toggleUpvoteOptimistic = useRoomStore((s) => s.toggleUpvoteOptimistic);
  const sendReactionOptimistic = useRoomStore((s) => s.sendReactionOptimistic);
  const openPriorityModal = useRoomStore((s) => s.openPriorityModal);
  const openOutbidModal = useRoomStore((s) => s.openOutbidModal);
  const openDedicationModal = useRoomStore((s) => s.openDedicationModal);
  const clearToast = useRoomStore((s) => s.clearToast);

  const connectionState = useRoomStore((s) => s.connectionState);
  const nowPlaying = useRoomStore((s) => s.nowPlaying);
  const queue = useRoomStore((s) => s.queue);
  const skipVoteCount = useRoomStore((s) => s.skipVoteCount);
  const skipVoteThreshold = useRoomStore((s) => s.skipVoteThreshold);
  const ticker = useRoomStore((s) => s.ticker);
  const config = useRoomStore((s) => s.config);
  const hostPlayback = useRoomStore((s) => s.hostPlayback);
  const sessionState = useRoomStore((s) => s.sessionState);
  const allOpenTables = useRoomStore((s) => s.allOpenTables);
  const pendingDedications = useRoomStore((s) => s.pendingDedications);
  const approvedDedications = useRoomStore((s) => s.approvedDedications);
  const latestApprovedDedication = useRoomStore((s) => s.latestApprovedDedication);
  const upvotedItemIds = useRoomStore((s) => s.upvotedItemIds);
  const reactions = useRoomStore((s) => s.reactions);
  const auxWarAlert = useRoomStore((s) => s.auxWarAlert);
  const toast = useRoomStore((s) => s.toast);

  const [venueSlug, setVenueSlug] = useState('demo-lounge');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [pinMap, setPinMap] = useState<Record<string, string>>({
    T1: '1111',
    T2: '2222',
    T4: '4444',
    T7: '7777',
  });
  const [booting, setBooting] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [guestSubTab, setGuestSubTab] = useState<'queue' | 'catalog'>('queue');
  const [mobilePane, setMobilePane] = useState<'guest' | 'admin' | 'tv'>('tv');
  const [vibeCardOpen, setVibeCardOpen] = useState(false);
  const [printTentsOpen, setPrintTentsOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const autoEnabledOnceRef = useRef(false);

  const applyBootstrap = useCallback(
    (data: DemoBootstrapResponse) => {
      setVenueSlug(data.venueSlug);
      setTracks(data.tracks ?? []);
      const nextPins: Record<string, string> = {};
      for (const t of data.tables ?? []) {
        nextPins[t.tableCode] = t.pin;
      }
      setPinMap(nextPins);
      connectRoom({
        venueSlug: data.venueSlug,
        role: 'guest',
        token: data.guestToken,
        tableCode: data.guestSession.tableCode,
      });
    },
    [connectRoom]
  );

  // Boot isolated /demo sandbox immediately (zero login required)
  useEffect(() => {
    let cancelled = false;

    async function boot() {
      setBooting(true);
      try {
        const res = await fetch('/api/demo/bootstrap', { method: 'POST' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as DemoBootstrapResponse;
        if (cancelled) return;
        applyBootstrap(data);

        // Start Rush Hour simulator automatically on first visit so all 3 panes feel alive immediately
        if (!autoEnabledOnceRef.current) {
          autoEnabledOnceRef.current = true;
          await fetch('/api/demo/bots', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: true }),
          });
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    }

    void boot();
    return () => {
      cancelled = true;
      disconnectRoom();
    };
  }, [applyBootstrap, disconnectRoom]);

  // 1-second clock for track progress & Market Crash countdown
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Scannable QR code for the TV pane
  useEffect(() => {
    let cancelled = false;
    const url = `${window.location.origin}/${venueSlug}/t/T1`;
    QRCode.toDataURL(url, {
      margin: 1,
      width: 140,
      color: { dark: '#1E2022', light: '#FFFFFF' },
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        // ignore QR error
      });
    return () => {
      cancelled = true;
    };
  }, [venueSlug]);

  const sendDemoCommand = async (
    key: string,
    payload: Record<string, unknown>,
    note?: string
  ) => {
    setBusyAction(key);
    try {
      const res = await fetch('/api/demo/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok && note) {
        setStatusNote(note);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleRushHour = async () => {
    const nextEnabled = !config?.demoBotsEnabled;
    setBusyAction('bots');
    try {
      const res = await fetch('/api/demo/bots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      if (res.ok) {
        setStatusNote(
          nextEnabled
            ? 'Rush Hour bots active — 4 tables queueing, outbidding & reacting live.'
            : 'Rush Hour bots paused. Control all 3 panes manually.'
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleTriggerAuxWar = async () => {
    setBusyAction('aux-war');
    try {
      const res = await fetch('/api/demo/bots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ triggerAction: 'AUX_OUTBID' }),
      });
      if (res.ok) {
        const data = (await res.json()) as { tick?: { detail?: string } };
        setStatusNote(data.tick?.detail ?? 'Rival table launched an Aux War outbid!');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetDemo = async () => {
    setBusyAction('reset');
    try {
      const res = await fetch('/api/demo/reset', { method: 'POST' });
      if (!res.ok) return;
      const data = (await res.json()) as DemoBootstrapResponse;
      applyBootstrap(data);
      setStatusNote('Sandbox reset to clean Friday night opening state.');
    } finally {
      setBusyAction(null);
    }
  };

  const crashUntil = ticker?.crashUntil ?? null;
  const crashActive = isMarketCrashActive(crashUntil, nowMs);
  const floorPaise = ticker?.floorPaise ?? 1900;
  const ceilingPaise = ticker?.ceilingPaise ?? 9900;
  const crashPaise = ticker?.crashPaise ?? 1500;
  const currentPricePaise = ticker
    ? getEffectivePrice(
        ticker.currentPricePaise,
        floorPaise,
        ceilingPaise,
        crashPaise,
        crashUntil,
        nowMs
      )
    : floorPaise;

  const ticks = ticker?.ticks ?? [];
  const prevPrice = ticks.length >= 2 ? ticks[ticks.length - 2].pricePaise : floorPaise;
  const deltaPaise = currentPricePaise - prevPrice;

  // TV Sparkline geometry
  const sparkW = 360;
  const sparkH = 74;
  const padX = 6;
  const padY = 8;
  const minVal = Math.min(crashPaise, floorPaise);
  const maxVal = Math.max(ceilingPaise, minVal + 100);
  const series =
    ticks.length >= 2 ? ticks.slice(-24).map((t) => t.pricePaise) : [floorPaise, currentPricePaise];
  const toY = (val: number) => {
    const ratio = (val - minVal) / (maxVal - minVal);
    return sparkH - padY - Math.max(0, Math.min(1, ratio)) * (sparkH - padY * 2);
  };
  const points = series.map((val, idx) => ({
    x:
      series.length === 1
        ? sparkW - padX
        : padX + (idx / (series.length - 1)) * (sparkW - padX * 2),
    y: toY(val),
  }));
  const linePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(sparkH - padY).toFixed(1)} L ${points[0].x.toFixed(1)} ${(sparkH - padY).toFixed(1)} Z`;
  const lastPt = points[points.length - 1];
  const strokeHex = crashActive ? '#87C38F' : '#28B8C9';

  const elapsedMs = useMemo(() => {
    if (!nowPlaying || !nowPlaying.startedAt) return 0;
    return Math.max(0, Math.min(nowPlaying.durationMs, nowMs - nowPlaying.startedAt));
  }, [nowPlaying, nowMs]);

  const progressPct = nowPlaying
    ? Math.max(0, Math.min(100, (elapsedMs / Math.max(1, nowPlaying.durationMs)) * 100))
    : 0;

  const filteredCatalog = useMemo(() => {
    const eligible = tracks.filter((t) => !t.explicit);
    if (!searchQuery.trim()) return eligible.slice(0, 12);
    return fuzzySearchTracks(eligible, searchQuery).slice(0, 12);
  }, [tracks, searchQuery]);

  const displayedDedication = latestApprovedDedication ?? approvedDedications[0] ?? null;
  const botsActive = Boolean(config?.demoBotsEnabled);
  const queueFrozen = Boolean(config?.queueFrozen);

  return (
    <div className="min-h-screen bg-[var(--wp-bg-canvas)] text-[var(--wp-text-primary)]">
      {/* Sticky Portfolio Sandbox Control Bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--wp-border)] bg-[var(--wp-bg-canvas)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1520px] flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
          <div className="flex w-full items-center justify-between gap-3 sm:w-auto min-w-0">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => onNavigate('/')}
                aria-label="Back to Venue Hub"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--wp-border-strong)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)] cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <VinylDiscMark size={28} />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-display text-sm font-extrabold tracking-tight sm:text-base">
                    WePlay · Live 3-Pane Showcase
                  </span>
                  <span className="hidden font-mono text-[11px] font-bold text-[#057380] dark:text-[#28B8C9] sm:inline">
                    {connectionState === 'connected' ? '● SYNCED' : 'SYNCING…'}
                  </span>
                </div>
                <p className="truncate text-[11px] text-[var(--wp-text-secondary)]">
                  Guest Phone (Table T1) + Bar Admin Console + 16:9 Live Venue TV in one isolated room
                </p>
              </div>
            </div>
            <div className="shrink-0 sm:hidden">
              <ThemeToggle variant="compact" />
            </div>
          </div>

          {/* Showcase Controls */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              data-testid="toggle-rush-hour-btn"
              disabled={busyAction === 'bots' || booting}
              onClick={() => void handleToggleRushHour()}
              aria-pressed={botsActive}
              className={`inline-flex min-h-[38px] sm:min-h-[40px] items-center gap-1.5 sm:gap-2 rounded-xl px-3 sm:px-3.5 py-1.5 sm:py-2 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                botsActive
                  ? 'bg-[#068D9D] text-white hover:bg-[#057380]'
                  : 'border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)]'
              }`}
            >
              <Bot className="h-4 w-4" aria-hidden="true" />
              <span>{botsActive ? 'Rush Hour: ON' : 'Simulate Rush Hour'}</span>
            </button>

            <button
              type="button"
              data-testid="demo-trigger-aux-war-btn"
              disabled={busyAction === 'aux-war' || booting}
              onClick={() => void handleTriggerAuxWar()}
              className="inline-flex min-h-[38px] sm:min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--wp-accent)] px-3 sm:px-3.5 py-1.5 sm:py-2 text-xs font-bold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap cursor-pointer"
            >
              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Trigger Aux War</span>
            </button>

            <button
              type="button"
              data-testid="demo-trigger-crash-btn"
              disabled={busyAction === 'crash' || booting}
              onClick={() =>
                void sendDemoCommand(
                  'crash',
                  { command: 'TRIGGER_CRASH', payload: { durationMs: 300_000 } },
                  'Market Crash live! Priority Skips dropped to ₹15 across all 3 panes.'
                )
              }
              className="inline-flex min-h-[38px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-positive)] bg-[var(--wp-positive-bg)] px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-bold text-[var(--wp-positive-ink)] hover:opacity-90 whitespace-nowrap cursor-pointer"
            >
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Market Crash</span>
            </button>

            <button
              type="button"
              data-testid="demo-vibe-card-btn"
              aria-label="Open Tonight's Vibe Card"
              onClick={() => setVibeCardOpen(true)}
              className="inline-flex min-h-[38px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--wp-ticker)]" aria-hidden="true" />
              <span className="hidden sm:inline">Vibe Card</span>
            </button>

            <button
              type="button"
              data-testid="demo-print-qr-btn"
              aria-label="Open Printable QR Table Tents"
              onClick={() => setPrintTentsOpen(true)}
              className="inline-flex min-h-[38px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5 text-[var(--wp-ticker)]" aria-hidden="true" />
              <span className="hidden md:inline">QR Tents</span>
            </button>

            <button
              type="button"
              data-testid="demo-reset-btn"
              aria-label="Reset Demo Sandbox"
              disabled={busyAction === 'reset' || booting}
              onClick={() => void handleResetDemo()}
              className="inline-flex min-h-[38px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Reset</span>
            </button>

            <div className="hidden sm:block">
              <ThemeToggle />
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1520px] space-y-4 px-4 py-4 sm:px-6 sm:py-5">
        {/* Live Demo Feedback Strip */}
        {(statusNote || toast) ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-3 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-4 py-2.5 text-xs font-medium text-[var(--wp-text-primary)]"
          >
            <span>{toast?.message ?? statusNote}</span>
            <button
              type="button"
              onClick={() => {
                setStatusNote(null);
                clearToast();
              }}
              aria-label="Dismiss sandbox status"
              className="text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {/* Responsive Pane Switcher on Compact Viewports (< xl) */}
        <div
          role="tablist"
          aria-label="Select showcase pane"
          className="grid grid-cols-3 gap-2 rounded-xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-1.5 xl:hidden"
        >
          {[
            { id: 'guest' as const, label: 'Guest Phone', icon: Smartphone },
            { id: 'admin' as const, label: 'Admin Console', icon: ShieldCheck },
            { id: 'tv' as const, label: 'Live TV Screen', icon: Tv },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = mobilePane === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMobilePane(tab.id)}
                className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--wp-accent)] text-[var(--wp-accent-ink)]'
                    : 'text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* 3-PANE SYNCHRONIZED SHOWCASE GRID */}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 xl:items-start">
          {/* PANE 1: GUEST SMARTPHONE (Table T1) */}
          <section
            data-testid="demo-pane-guest"
            aria-label="Guest Smartphone Pane"
            className={`min-w-0 xl:col-span-3 ${
              mobilePane === 'guest' ? 'block' : 'hidden xl:block'
            }`}
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--wp-text-secondary)]">
                <Smartphone className="h-3.5 w-3.5 text-[var(--wp-accent)]" aria-hidden="true" />
                <span>1 · Guest Phone (Table T1)</span>
              </span>
              <span className="font-mono text-xs font-bold tabular-nums text-[var(--wp-ticker)]">
                Bill {formatPaiseToRupees(sessionState?.totalSpentPaise ?? 0)}
              </span>
            </div>

            <div className="overflow-hidden rounded-[26px] border-2 border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] shadow-xl">
              {/* Phone Top Status Bar */}
              <div className="flex items-center justify-between border-b border-[var(--wp-border)] bg-[var(--wp-bg-canvas)] px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <VinylDiscMark size={20} />
                  <span className="font-display text-xs font-extrabold">Table T1</span>
                </div>
                <span className="font-mono text-xs font-extrabold tabular-nums text-[var(--wp-ticker)]">
                  {formatPaiseToRupees(currentPricePaise)}
                </span>
              </div>

              <div className="max-h-[700px] space-y-3 overflow-y-auto p-3.5">
                {/* Compact Now Playing + Reactions */}
                <div className="rounded-xl border border-[var(--wp-border)] bg-[var(--wp-bg-canvas)] p-3">
                  <div className="flex items-center justify-between text-[10px] font-mono font-bold uppercase tracking-wider text-[var(--wp-text-secondary)]">
                    <span>Now Playing</span>
                    <span>Skip {skipVoteCount}/{skipVoteThreshold}</span>
                  </div>
                  {nowPlaying ? (
                    <>
                      <p className="mt-1 truncate font-display text-sm font-extrabold">
                        {nowPlaying.title}
                      </p>
                      <p className="truncate text-[11px] text-[var(--wp-text-secondary)]">
                        {nowPlaying.artist} · Table {nowPlaying.tableCode}
                      </p>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--wp-bg-subtle)]">
                        <div
                          className="h-full bg-[var(--wp-accent)] transition-all duration-500"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            sendEvent({
                              type: 'VOTE_SKIP_CURRENT',
                              payload: { queueItemId: nowPlaying.id },
                            })
                          }
                          className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-2 text-[11px] font-semibold hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                        >
                          <SkipForward className="h-3 w-3" aria-hidden="true" />
                          <span>Vote Skip</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            openDedicationModal({
                              queueItemId: nowPlaying.id,
                              trackTitle: nowPlaying.title,
                            })
                          }
                          className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-2 text-[11px] font-semibold hover:border-[var(--wp-ticker)] cursor-pointer"
                        >
                          <Megaphone className="h-3 w-3 text-[var(--wp-ticker)]" aria-hidden="true" />
                          <span>TV Shoutout</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="mt-1 text-xs text-[var(--wp-text-secondary)]">Starting sandbox track…</p>
                  )}

                  {/* Quick Reaction Dock */}
                  <div className="mt-2.5 grid grid-cols-5 gap-1">
                    {DEMO_REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => sendReactionOptimistic(emoji)}
                        aria-label={`React ${emoji} from Table T1`}
                        className="inline-flex min-h-[36px] items-center justify-center rounded-lg border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] text-sm transition-transform active:scale-95 hover:border-[var(--wp-border-strong)] cursor-pointer"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Live Aux Wars Countdown Widget inside Phone */}
                <AuxWarBattleWidget canBid={!queueFrozen && Boolean(sessionState)} />

                {/* Sub-tabs: Queue vs Catalog */}
                <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--wp-bg-canvas)] p-1">
                  <button
                    type="button"
                    onClick={() => setGuestSubTab('queue')}
                    className={`min-h-[34px] rounded-lg text-xs font-semibold cursor-pointer ${
                      guestSubTab === 'queue'
                        ? 'bg-[var(--wp-accent)] text-[var(--wp-accent-ink)]'
                        : 'text-[var(--wp-text-secondary)]'
                    }`}
                  >
                    Up Next ({queue.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setGuestSubTab('catalog')}
                    className={`min-h-[34px] rounded-lg text-xs font-semibold cursor-pointer ${
                      guestSubTab === 'catalog'
                        ? 'bg-[var(--wp-accent)] text-[var(--wp-accent-ink)]'
                        : 'text-[var(--wp-text-secondary)]'
                    }`}
                  >
                    Add Song
                  </button>
                </div>

                {guestSubTab === 'queue' ? (
                  <ol className="divide-y divide-[var(--wp-border)]">
                    {queue.slice(0, 6).map((item, idx) => {
                      const isUpvoted = upvotedItemIds.includes(item.id);
                      return (
                        <li key={item.id} className="flex items-center justify-between gap-2 py-2.5">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold">
                              {idx + 1}. {item.title}
                            </p>
                            <p className="truncate text-[11px] text-[var(--wp-text-secondary)]">
                              Table {item.tableCode}
                              {item.tier === 'PRIORITY' ? (
                                <span className="ml-1 font-mono font-semibold text-[#057380] dark:text-[#28B8C9]">
                                  · {formatPaiseToRupees(item.bidPaise)}
                                </span>
                              ) : null}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {item.tier === 'STANDARD' ? (
                              <button
                                type="button"
                                onClick={() => toggleUpvoteOptimistic(item.id)}
                                aria-label={`Upvote ${item.title}`}
                                className={`inline-flex min-h-[32px] items-center gap-1 rounded-lg border px-2 font-mono text-[11px] font-semibold cursor-pointer ${
                                  isUpvoted
                                    ? 'border-[var(--wp-positive)] bg-[var(--wp-positive-bg)] text-[var(--wp-positive-ink)]'
                                    : 'border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)]'
                                }`}
                              >
                                <ThumbsUp className="h-3 w-3" aria-hidden="true" />
                                <span>{item.upvotes}</span>
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => openOutbidModal(item)}
                              aria-label={`Outbid ${item.title}`}
                              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[var(--wp-accent)]/12 px-2 text-[11px] font-bold text-[var(--wp-accent)] hover:bg-[var(--wp-accent)] hover:text-white cursor-pointer"
                            >
                              <Flame className="h-3 w-3" aria-hidden="true" />
                              <span>Bid</span>
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search
                        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--wp-text-secondary)]"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search curated tracks…"
                        className="min-h-[36px] w-full rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] pl-8 pr-3 text-xs"
                      />
                    </div>
                    <ul className="divide-y divide-[var(--wp-border)]">
                      {filteredCatalog.slice(0, 6).map((trk) => (
                        <li key={trk.spotifyTrackId} className="flex items-center justify-between gap-2 py-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold">{trk.title}</p>
                            <p className="truncate text-[11px] text-[var(--wp-text-secondary)]">
                              {trk.artist}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                sendEvent({
                                  type: 'QUEUE_ADD_FREE',
                                  payload: { spotifyTrackId: trk.spotifyTrackId },
                                })
                              }
                              className="inline-flex min-h-[32px] items-center gap-0.5 rounded-lg border border-[var(--wp-border-strong)] px-2 text-[11px] font-semibold hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                            >
                              <Plus className="h-3 w-3" aria-hidden="true" />
                              <span>Free</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openPriorityModal(trk)}
                              className="inline-flex min-h-[32px] items-center gap-0.5 rounded-lg bg-[var(--wp-accent)] px-2 font-mono text-[11px] font-bold text-white hover:bg-[var(--wp-accent-hover)] cursor-pointer"
                            >
                              <Zap className="h-3 w-3" aria-hidden="true" />
                              <span>{formatPaiseToRupees(currentPricePaise)}</span>
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* PANE 2: VENUE ADMIN CONSOLE */}
          <section
            data-testid="demo-pane-admin"
            aria-label="Venue Admin Console Pane"
            className={`min-w-0 space-y-4 xl:col-span-4 ${
              mobilePane === 'admin' ? 'block' : 'hidden xl:block'
            }`}
          >
            <div className="flex items-center justify-between px-1">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--wp-text-secondary)]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#057380] dark:text-[#28B8C9]" aria-hidden="true" />
                <span>2 · Bar Counter Admin Console</span>
              </span>
              <span className="font-mono text-xs font-semibold text-[var(--wp-text-secondary)]">
                {allOpenTables.length} Active Tables
              </span>
            </div>

            {/* Live Override Deck */}
            <div className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-4">
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--wp-text-secondary)]">
                Master Venue Overrides
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!nowPlaying || busyAction === 'skip'}
                  onClick={() =>
                    void sendDemoCommand(
                      'skip',
                      { command: 'SKIP_TRACK', payload: { refundIfPaid: false } },
                      'Skipped to next track in queue.'
                    )
                  }
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 text-xs font-semibold hover:bg-[var(--wp-bg-subtle)] disabled:opacity-50 cursor-pointer"
                >
                  <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Skip Track</span>
                </button>
                <button
                  type="button"
                  disabled={!nowPlaying || busyAction === 'nuke'}
                  onClick={() =>
                    nowPlaying &&
                    void sendDemoCommand(
                      'nuke',
                      { command: 'NUKE_TRACK', payload: { queueItemId: nowPlaying.id, banTrack: false } },
                      'Nuked active track (auto-refunded if paid).'
                    )
                  }
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[var(--wp-accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--wp-accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Instant Nuke</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'freeze'}
                  onClick={() =>
                    void sendDemoCommand(
                      'freeze',
                      { command: 'TOGGLE_FREEZE', payload: { frozen: !queueFrozen } },
                      queueFrozen ? 'Queue unfrozen — guests can bid again.' : 'Queue frozen for match screening.'
                    )
                  }
                  className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                    queueFrozen
                      ? 'border-[var(--wp-accent)] bg-[var(--wp-accent)]/12 text-[var(--wp-accent)]'
                      : 'border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] hover:bg-[var(--wp-bg-subtle)]'
                  }`}
                >
                  {queueFrozen ? (
                    <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{queueFrozen ? 'Unfreeze Queue' : 'Freeze Queue'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'dedication-bot'}
                  onClick={async () => {
                    setBusyAction('dedication-bot');
                    try {
                      await fetch('/api/demo/bots', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ triggerAction: 'DEDICATION' }),
                      });
                      setStatusNote('New guest TV shoutout arrived in Admin moderation queue!');
                    } finally {
                      setBusyAction(null);
                    }
                  }}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 text-xs font-semibold hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                >
                  <Megaphone className="h-3.5 w-3.5 text-[var(--wp-ticker)]" aria-hidden="true" />
                  <span>Spawn Shoutout</span>
                </button>
              </div>
            </div>

            {/* 1-Tap Dedication Moderation Queue */}
            <div className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-4">
              <div className="flex items-center justify-between border-b border-[var(--wp-border)] pb-2.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                  <Megaphone className="h-3.5 w-3.5 text-[var(--wp-accent)]" aria-hidden="true" />
                  <span>Pending TV Shoutouts ({pendingDedications.length})</span>
                </span>
                <span className="text-[11px] text-[var(--wp-text-secondary)]">1-tap approve to TV</span>
              </div>

              {pendingDedications.length === 0 ? (
                <p className="py-4 text-xs text-[var(--wp-text-secondary)]">
                  All shoutouts moderated. Click <strong>Spawn Shoutout</strong> or submit one from Table T1.
                </p>
              ) : (
                <ul className="mt-2.5 space-y-2">
                  {pendingDedications.slice(0, 3).map((ded) => (
                    <li
                      key={ded.id}
                      className="rounded-xl border border-[var(--wp-border)] bg-[var(--wp-bg-canvas)] p-3"
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="font-bold text-[var(--wp-accent)]">Table {ded.tableCode}</span>
                        <span className="font-bold text-[#057380] dark:text-[#28B8C9]">
                          {formatPaiseToRupees(ded.amountPaise)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-medium">“{ded.message}”</p>
                      <div className="mt-2.5 flex items-center gap-2">
                        <button
                          type="button"
                          data-testid="demo-approve-dedication-btn"
                          onClick={() =>
                            void sendDemoCommand(
                              `approve:${ded.id}`,
                              {
                                command: 'MODERATE_DEDICATION',
                                payload: { dedicationId: ded.id, decision: 'APPROVED' },
                              },
                              `Approved Table ${ded.tableCode}'s shoutout — live on the TV screen!`
                            )
                          }
                          className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--wp-positive)] px-2.5 text-xs font-bold text-[#1B221D] hover:opacity-90 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Approve to TV</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void sendDemoCommand(
                              `reject:${ded.id}`,
                              {
                                command: 'MODERATE_DEDICATION',
                                payload: { dedicationId: ded.id, decision: 'REJECTED' },
                              },
                              `Rejected & refunded Table ${ded.tableCode}'s shoutout.`
                            )
                          }
                          className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg border border-[var(--wp-border-strong)] px-2.5 text-xs font-semibold text-[var(--wp-text-secondary)] hover:text-[var(--wp-accent)] cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Refund</span>
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Live Open Table Bills Board */}
            <div className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-4">
              <div className="flex items-center justify-between border-b border-[var(--wp-border)] pb-2.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                  <Users className="h-3.5 w-3.5 text-[#057380] dark:text-[#28B8C9]" aria-hidden="true" />
                  <span>Live Table Ledgers</span>
                </span>
                <span className="font-mono text-[11px] font-bold tabular-nums text-[#057380] dark:text-[#28B8C9]">
                  Total{' '}
                  {formatPaiseToRupees(
                    allOpenTables.reduce((sum, t) => sum + t.totalSpentPaise, 0)
                  )}
                </span>
              </div>

              <ul className="mt-2 divide-y divide-[var(--wp-border)]">
                {allOpenTables.map((tbl) => (
                  <li key={tbl.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono font-extrabold text-[var(--wp-text-primary)]">
                        Table {tbl.tableCode}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--wp-text-secondary)]">
                        PIN {pinMap[tbl.tableCode] ?? '••••'}
                      </span>
                      {tbl.tableCode === 'T1' ? (
                        <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--wp-accent)]">
                          You
                        </span>
                      ) : null}
                    </div>
                    <span className="font-mono font-extrabold tabular-nums text-[var(--wp-ticker)]">
                      {formatPaiseToRupees(tbl.totalSpentPaise)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* PANE 3: LIVE 16:9 VENUE TV SCREEN */}
          <section
            data-testid="demo-pane-tv"
            aria-label="Live Venue TV Screen Pane"
            className={`min-w-0 xl:col-span-5 ${
              mobilePane === 'tv' ? 'block' : 'hidden xl:block'
            }`}
          >
            <div className="mb-2 flex items-center justify-between gap-2 px-1">
              <span className="inline-flex items-center gap-1.5 truncate font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--wp-text-secondary)]">
                <Tv className="h-3.5 w-3.5 shrink-0 text-[var(--wp-accent)]" aria-hidden="true" />
                <span className="truncate">3 · Live Venue TV (16:9)</span>
              </span>
              <button
                type="button"
                onClick={() => onNavigate(`/screen/${venueSlug}`)}
                className="shrink-0 whitespace-nowrap font-mono text-[11px] font-semibold text-[#057380] dark:text-[#28B8C9] hover:underline cursor-pointer"
              >
                Open Fullscreen TV →
              </button>
            </div>

            <div className="relative overflow-hidden rounded-3xl border-2 border-[#3B3F42] bg-[#1E2022] text-[#F6F7EB] shadow-2xl">
              {/* Floating Emoji Reaction Stream inside TV Frame */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-4 z-20 flex w-28 flex-col justify-end pb-12"
              >
                <AnimatePresence>
                  {reactions.slice(-6).map((rx, idx) => (
                    <motion.div
                      key={rx.id}
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 24, scale: 0.7 }}
                      animate={{ opacity: 1, y: -150 - (idx % 3) * 28, scale: 1.08 }}
                      exit={{ opacity: 0, y: -230 }}
                      transition={{ duration: 2.2, ease: 'easeOut' }}
                      className="absolute bottom-14 right-1 flex items-center gap-1 rounded-xl bg-[#2A2D30]/95 px-2.5 py-1 shadow-lg"
                    >
                      <span className="text-xl leading-none">{rx.emoji}</span>
                      <span className="font-mono text-[10px] font-bold text-[#C9CBC1]">
                        {rx.tableCode}
                      </span>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>

              {/* TV Market Crash Strip */}
              <AnimatePresence>
                {crashActive && crashUntil ? (
                  <motion.div
                    key="demo-tv-crash"
                    initial={{ y: -36, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: -36, opacity: 0 }}
                    className="flex items-center justify-between gap-2 bg-[#87C38F] px-5 py-2 text-[#1B221D]"
                  >
                    <span className="inline-flex items-center gap-2 font-display text-xs font-extrabold uppercase">
                      <Zap className="h-4 w-4" aria-hidden="true" />
                      <span>MARKET CRASH — Priority Slashed to {formatPaiseToRupees(currentPricePaise)}!</span>
                    </span>
                    <span className="font-mono text-xs font-bold tabular-nums">
                      {formatCountdown(crashUntil - nowMs)}
                    </span>
                  </motion.div>
                ) : null}
              </AnimatePresence>

              {/* TV Aux War Takeover Banner with Live 15s Countdown */}
              <AnimatePresence mode="wait">
                {auxWarAlert ? (
                  <motion.div
                    key="demo-tv-aux-active"
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    className="border-b-2 border-[#E94F37] bg-[#2B1715] px-4 py-3 sm:px-5"
                  >
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                      <div className="min-w-0 sm:flex-1">
                        <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-[#E94F37]">
                          AUX WAR TAKEOVER · TABLE {auxWarAlert.challengerTable} STOLE #1
                        </p>
                        <p className="mt-0.5 truncate font-display text-base font-extrabold text-[#F6F7EB]">
                          “{auxWarAlert.trackTitle}” · {formatPaiseToRupees(auxWarAlert.bidPaise)}
                        </p>
                      </div>
                      <AuxWarCountdown
                        expiresAtMs={auxWarAlert.expiresAt}
                        totalDurationMs={Math.max(
                          1000,
                          auxWarAlert.expiresAt - auxWarAlert.createdAt || AUX_WAR_ALERT_DURATION_MS
                        )}
                        mode="counter-bid"
                        variant="inline"
                        surface="tv"
                      />
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>

              <div className="space-y-4 p-5">
                {/* TV Top Row: Now Playing + Stock Exchange Sparkline */}
                <div className="grid gap-4 sm:grid-cols-12">
                  {/* Now Playing Tile */}
                  <div className="rounded-2xl border border-[#3B3F42] bg-[#282B2E] p-4 sm:col-span-7">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-[#E94F37]">
                      NOW PLAYING ON SPEAKERS
                    </span>
                    {nowPlaying ? (
                      <div className="mt-3 flex items-center gap-3.5">
                        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-[#464B4F] bg-[#1E2022]">
                          <Disc3
                            className="h-10 w-10 text-[#E94F37] animate-spin"
                            style={{ animationDuration: '9s' }}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-display text-lg font-extrabold leading-tight text-[#F6F7EB]">
                            {nowPlaying.title}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-[#C2C4BA]">
                            {nowPlaying.artist}
                          </p>
                          <p className="mt-1 font-mono text-[11px] font-bold text-[#87C38F]">
                            Table {nowPlaying.tableCode} · {formatDuration(elapsedMs)} / {formatDuration(nowPlaying.durationMs)}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-[#A9ACA6]">Waiting for first track…</p>
                    )}

                    <TvAudioSpectrum
                      nowPlaying={nowPlaying}
                      hostPlayback={hostPlayback}
                      crashActive={crashActive}
                      variant="compact"
                      className="mt-3"
                    />

                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#1E2022]">
                      <div
                        className="h-full bg-[#E94F37] transition-all duration-500"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Stock Exchange Mini Stage */}
                  <div className="rounded-2xl border border-[#3B3F42] bg-[#282B2E] p-4 sm:col-span-5">
                    <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-[#A9ACA6]">
                      MUSIC STOCK EXCHANGE
                    </p>
                    <div className="mt-1 flex items-baseline gap-2">
                      <span
                        className="font-display text-3xl font-extrabold tabular-nums"
                        style={{ color: strokeHex }}
                      >
                        {formatPaiseToRupees(currentPricePaise)}
                      </span>
                      <span className="inline-flex items-center gap-0.5 font-mono text-[11px] font-bold text-[#C9CBC1]">
                        {deltaPaise < 0 || crashActive ? (
                          <ArrowDownRight className="h-3.5 w-3.5 text-[#87C38F]" aria-hidden="true" />
                        ) : (
                          <ArrowUpRight className="h-3.5 w-3.5 text-[#E94F37]" aria-hidden="true" />
                        )}
                        <span>
                          {crashActive
                            ? 'CRASH'
                            : deltaPaise > 0
                              ? `+${formatPaiseToRupees(deltaPaise)}`
                              : 'LIVE'}
                        </span>
                      </span>
                    </div>

                    <div className="mt-2 rounded-xl bg-[#1E2022] px-2.5 py-2">
                      <svg
                        viewBox={`0 0 ${sparkW} ${sparkH}`}
                        className="h-14 w-full overflow-visible"
                        role="img"
                        aria-label={`Demo Stock Exchange at ${formatPaiseToRupees(currentPricePaise)}`}
                      >
                        <path d={areaPath} fill={strokeHex} fillOpacity="0.18" />
                        <path
                          d={linePath}
                          fill="none"
                          stroke={strokeHex}
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <circle cx={lastPt.x.toFixed(1)} cy={lastPt.y.toFixed(1)} r="4.5" fill={strokeHex} />
                      </svg>
                    </div>
                  </div>
                </div>

                {/* Approved Dedication TV Spotlight */}
                {displayedDedication ? (
                  <div className="rounded-2xl border border-[#28B8C9]/45 bg-[#1B3338] px-4 py-3">
                    <div className="flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-widest text-[#28B8C9]">
                      <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>LIVE TV SHOUTOUT · TABLE {displayedDedication.tableCode}</span>
                    </div>
                    <p className="mt-1 font-display text-sm font-extrabold text-[#F6F7EB]">
                      “{displayedDedication.message}”
                    </p>
                  </div>
                ) : null}

                {/* Live Aux Wars Countdown Widget on TV */}
                {!auxWarAlert ? <AuxWarBattleWidget surface="tv" /> : null}

                {/* TV Up Next Rail + Scannable Corner QR */}
                <div className="rounded-2xl border border-[#3B3F42] bg-[#282B2E] p-4">
                  <div className="flex items-center justify-between border-b border-[#3B3F42] pb-2">
                    <span className="font-display text-sm font-extrabold">
                      Up Next ({queue.length})
                    </span>
                    <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#A9ACA6]">
                      OUTBID TO STEAL #1
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <ol className="min-w-0 flex-1 divide-y divide-[#383C40]">
                      {queue.slice(0, 4).map((item, idx) => (
                        <li key={item.id} className="flex items-center justify-between gap-2 py-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className={`w-5 shrink-0 font-mono text-xs font-extrabold tabular-nums ${
                                idx === 0 ? 'text-[#E94F37]' : 'text-[#8E928C]'
                              }`}
                            >
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-bold text-[#F6F7EB]">
                                {item.title}
                              </p>
                              <p className="truncate text-[11px] text-[#B5B8AF]">
                                {item.artist} · Table {item.tableCode}
                              </p>
                            </div>
                          </div>
                          <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[#28B8C9]">
                            {item.tier === 'PRIORITY'
                              ? formatPaiseToRupees(item.bidPaise)
                              : `▲ ${item.upvotes}`}
                          </span>
                        </li>
                      ))}
                    </ol>

                    <div className="flex items-center gap-2.5 self-end rounded-xl bg-[#1E2022] p-2 shrink-0">
                      <div className="text-right">
                        <p className="font-display text-[11px] font-extrabold text-[#F6F7EB]">
                          Scan to Join
                        </p>
                        <p className="font-mono text-[10px] text-[#28B8C9]">/{venueSlug}/t/T1</p>
                      </div>
                      <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-lg bg-white p-1">
                        {qrDataUrl ? (
                          <img
                            src={qrDataUrl}
                            alt="Demo table QR code"
                            className="h-full w-full object-contain"
                          />
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Modals for Live Bidding, Tonight's Vibe Card & Printable QR Tents */}
      <PriceLockModal />
      <VibeCardModal
        open={vibeCardOpen}
        venueSlug={venueSlug}
        sessionId={sessionState?.id ?? null}
        onClose={() => setVibeCardOpen(false)}
      />
      <PrintableTableTentsModal
        open={printTentsOpen}
        venueSlug={venueSlug}
        venueName="The Brew Room · Live Sandbox"
        venueCity="Indiranagar, Bengaluru"
        tables={allOpenTables.map((t) => ({
          tableCode: t.tableCode,
          pin: pinMap[t.tableCode] ?? null,
        }))}
        onClose={() => setPrintTentsOpen(false)}
      />
    </div>
  );
}
