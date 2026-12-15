import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import QRCode from 'qrcode';
import {
  ArrowDownRight,
  ArrowUpRight,
  Disc3,
  Flame,
  Megaphone,
  SkipForward,
  Zap,
} from 'lucide-react';
import { formatPaiseToRupees } from '../../shared/constants';
import { getEffectivePrice, isMarketCrashActive } from '../../shared/pricing';
import { useRoomStore } from '../../stores/roomStore';
import { VinylDiscMark } from '../../components/VinylDiscMark';
import { AuxWarCountdown } from '../components/AuxWarCountdown';
import { AuxWarBattleWidget } from '../components/AuxWarBattleWidget';
import { TvAudioSpectrum } from '../components/TvAudioSpectrum';
import { AUX_WAR_ALERT_DURATION_MS } from '../../shared/auxTimer';

interface TvScreenPageProps {
  venueSlug: string;
  onNavigate: (path: string) => void;
}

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

export function TvScreenPage({ venueSlug, onNavigate }: TvScreenPageProps) {
  const nowPlaying = useRoomStore((s) => s.nowPlaying);
  const queue = useRoomStore((s) => s.queue);
  const skipVoteCount = useRoomStore((s) => s.skipVoteCount);
  const skipVoteThreshold = useRoomStore((s) => s.skipVoteThreshold);
  const ticker = useRoomStore((s) => s.ticker);
  const promos = useRoomStore((s) => s.promos);
  const hostPlayback = useRoomStore((s) => s.hostPlayback);
  const reactions = useRoomStore((s) => s.reactions);
  const auxWarAlert = useRoomStore((s) => s.auxWarAlert);
  const approvedDedications = useRoomStore((s) => s.approvedDedications);
  const latestApprovedDedication = useRoomStore((s) => s.latestApprovedDedication);

  const connectRoom = useRoomStore((s) => s.connectRoom);
  const disconnectRoom = useRoomStore((s) => s.disconnectRoom);

  const [venueName, setVenueName] = useState('The Brew Room');
  const [venueCity, setVenueCity] = useState('Andheri, Mumbai');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [dedicationIndex, setDedicationIndex] = useState(0);
  const [promoIndex, setPromoIndex] = useState(0);

  const joinPath = `/${venueSlug}/t/T1`;

  useEffect(() => {
    connectRoom({ venueSlug, role: 'screen' });
    return () => {
      disconnectRoom();
    };
  }, [venueSlug, connectRoom, disconnectRoom]);

  useEffect(() => {
    let cancelled = false;
    async function loadMeta() {
      try {
        const res = await fetch(`/api/venues/${encodeURIComponent(venueSlug)}/bootstrap`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { venue?: { name?: string; city?: string } };
        if (!cancelled && data.venue) {
          if (data.venue.name) setVenueName(data.venue.name);
          if (data.venue.city) setVenueCity(data.venue.city);
        }
      } catch {
        // Fallback venue name remains visible
      }
    }
    void loadMeta();
    return () => {
      cancelled = true;
    };
  }, [venueSlug]);

  // Generate crisp scannable QR code data URL for corner table scan
  useEffect(() => {
    let cancelled = false;
    const url = `${window.location.origin}${joinPath}`;
    QRCode.toDataURL(url, {
      margin: 1,
      width: 192,
      color: { dark: '#222426', light: '#FFFFFF' },
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [joinPath]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (approvedDedications.length <= 1) return;
    const id = setInterval(() => {
      setDedicationIndex((i) => (i + 1) % approvedDedications.length);
    }, 6500);
    return () => clearInterval(id);
  }, [approvedDedications.length]);

  useEffect(() => {
    if (promos.length <= 1) return;
    const id = setInterval(() => {
      setPromoIndex((i) => (i + 1) % promos.length);
    }, 8000);
    return () => clearInterval(id);
  }, [promos.length]);

  const floorPaise = ticker?.floorPaise ?? 1900;
  const ceilingPaise = ticker?.ceilingPaise ?? 9900;
  const crashPaise = ticker?.crashPaise ?? 1500;
  const crashUntil = ticker?.crashUntil ?? null;
  const crashActive = isMarketCrashActive(crashUntil, nowMs);

  const currentPricePaise = ticker
    ? getEffectivePrice(
        ticker.currentPricePaise,
        ticker.floorPaise,
        ticker.ceilingPaise,
        ticker.crashPaise,
        ticker.crashUntil,
        nowMs
      )
    : 1900;

  const ticks = ticker?.ticks ?? [];
  const prevPrice = ticks.length >= 2 ? ticks[ticks.length - 2].pricePaise : floorPaise;
  const deltaPaise = currentPricePaise - prevPrice;

  // Oversized dark-stage sparkline points
  const sparkWidth = 420;
  const sparkHeight = 96;
  const padX = 8;
  const padY = 10;
  const minVal = Math.min(crashPaise, floorPaise);
  const maxVal = Math.max(ceilingPaise, minVal + 100);
  const series =
    ticks.length >= 2 ? ticks.slice(-28).map((t) => t.pricePaise) : [floorPaise, currentPricePaise];
  const toY = (val: number) => {
    const ratio = (val - minVal) / (maxVal - minVal);
    return sparkHeight - padY - Math.max(0, Math.min(1, ratio)) * (sparkHeight - padY * 2);
  };
  const points = series.map((val, idx) => ({
    x:
      series.length === 1
        ? sparkWidth - padX
        : padX + (idx / (series.length - 1)) * (sparkWidth - padX * 2),
    y: toY(val),
  }));
  const linePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(
    sparkHeight - padY
  ).toFixed(1)} L ${points[0].x.toFixed(1)} ${(sparkHeight - padY).toFixed(1)} Z`;
  const lastPt = points[points.length - 1];
  const strokeHex = crashActive ? '#87C38F' : '#068D9D';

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

  const activePromo = promos.length > 0 ? promos[promoIndex % promos.length] : null;
  const displayedDedication =
    latestApprovedDedication ??
    (approvedDedications.length > 0
      ? approvedDedications[dedicationIndex % approvedDedications.length]
      : null);

  return (
    <div className="relative flex min-h-screen flex-col justify-between overflow-hidden bg-[#1E2022] text-[#F6F7EB] selection:bg-[#E94F37] selection:text-[#F6F7EB]">
      {/* Full-Bleed Market Crash Takeover Strip */}
      <AnimatePresence>
        {crashActive && crashUntil ? (
          <motion.div
            key="tv-crash-banner"
            initial={{ y: -56, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -56, opacity: 0 }}
            className="z-20 flex items-center justify-between gap-4 bg-[#87C38F] px-8 py-3 text-[#1B221D]"
          >
            <div className="flex items-center gap-3 font-display text-lg font-extrabold tracking-tight uppercase">
              <Zap className="h-6 w-6" aria-hidden="true" />
              <span>
                MARKET CRASH LIVE — Priority Skips Slashed to {formatPaiseToRupees(currentPricePaise)}!
              </span>
            </div>
            <span className="font-mono text-xl font-bold tabular-nums">
              {formatCountdown(crashUntil - nowMs)}
            </span>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Full-Bleed Aux War Takeover Banner with Real-Time Counter-Bid Countdown */}
      <AnimatePresence>
        {auxWarAlert ? (
          <motion.div
            key={`tv-aux-war-${auxWarAlert.id}`}
            initial={{ scale: 0.96, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0 }}
            className="fixed inset-x-8 top-6 z-40 flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-2xl border-2 border-[#E94F37] bg-[#2B1715]/95 px-7 py-5 shadow-2xl"
          >
            <div className="flex items-center gap-4">
              <Flame className="h-9 w-9 shrink-0 text-[#E94F37]" aria-hidden="true" />
              <div>
                <p className="font-mono text-xs font-bold uppercase tracking-widest text-[#E94F37]">
                  AUX WAR TAKEOVER · COUNTER-BID WINDOW OPEN
                </p>
                <p className="font-display text-2xl font-extrabold text-[#F6F7EB]">
                  Table {auxWarAlert.challengerTable} just stole #1 Next with “{auxWarAlert.trackTitle}”
                  {auxWarAlert.displacedTable ? ` from Table ${auxWarAlert.displacedTable}` : ''}!
                </p>
              </div>
            </div>
            <div className="flex items-center gap-5 shrink-0">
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
              <span className="font-display text-4xl font-extrabold tabular-nums text-[#E94F37]">
                {formatPaiseToRupees(auxWarAlert.bidPaise)}
              </span>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Floating Framer Motion Emoji Reaction Layer */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-y-0 right-10 z-30 flex w-36 flex-col justify-end pb-28"
      >
        <AnimatePresence>
          {reactions.map((rx, idx) => (
            <motion.div
              key={rx.id}
              initial={{ opacity: 0, y: 40, scale: 0.7, x: (idx % 3) * 22 - 22 }}
              animate={{ opacity: 1, y: -220 - (idx % 4) * 32, scale: 1.15 }}
              exit={{ opacity: 0, y: -340, scale: 0.9 }}
              transition={{ duration: 2.6, ease: 'easeOut' }}
              className="absolute bottom-24 right-4 flex items-center gap-1.5 rounded-xl bg-[#2A2D30]/90 px-3 py-1.5 shadow-lg"
            >
              <span className="text-3xl leading-none">{rx.emoji}</span>
              <span className="font-mono text-xs font-bold text-[#C9CBC1]">{rx.tableCode}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Top Venue Branding Bar */}
      <header className="flex items-center justify-between gap-6 px-8 pt-4">
        <div className="flex items-center gap-3.5">
          <VinylDiscMark size={36} />
          <div>
            <p className="font-display text-2xl font-extrabold tracking-tight text-[#F6F7EB]">
              {venueName}
            </p>
            <p className="text-xs font-medium text-[#A9ACA6]">
              {venueCity} · WePlay Live Social Jukebox
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => onNavigate(`/admin/${venueSlug}`)}
            className="rounded-lg border border-[#44484B] px-3 py-1.5 text-xs font-semibold text-[#A9ACA6] opacity-70 transition-opacity hover:opacity-100 hover:text-[#F6F7EB] cursor-pointer"
          >
            Admin
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="rounded-lg border border-[#44484B] px-3 py-1.5 text-xs font-semibold text-[#A9ACA6] opacity-70 transition-opacity hover:opacity-100 hover:text-[#F6F7EB] cursor-pointer"
          >
            Hub
          </button>
        </div>
      </header>

      {/* Main 16:9 Split Stage */}
      <main className="mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-6 px-8 py-4 lg:grid-cols-12 lg:items-center">
        {/* LEFT STAGE (7 cols): Oversized Now Playing + Live Audio Spectrum + Synced Progress + Dedication Spotlight */}
        <section
          aria-label="Now playing on venue speakers"
          className="flex flex-col justify-between gap-5 lg:col-span-7"
        >
          <div className="rounded-3xl border border-[#3B3F42] bg-[#282B2E] p-6 xl:p-8">
            <div className="flex items-center justify-between gap-4">
              <span className="font-mono text-xs font-bold uppercase tracking-widest text-[#E94F37]">
                NOW PLAYING ON SPEAKERS
              </span>
              {nowPlaying ? (
                <span className="inline-flex items-center gap-1.5 font-mono text-sm font-semibold tabular-nums text-[#C9CBC1]">
                  <SkipForward className="h-4 w-4 text-[#E94F37]" aria-hidden="true" />
                  <span>
                    Skip Votes {skipVoteCount}/{skipVoteThreshold}
                  </span>
                </span>
              ) : null}
            </div>

            {nowPlaying ? (
              <div className="mt-6 flex flex-col gap-7 sm:flex-row sm:items-center">
                {/* Oversized Geometric Vinyl Art */}
                <div
                  aria-hidden="true"
                  className="relative flex h-44 w-44 shrink-0 items-center justify-center rounded-3xl border-2 border-[#464B4F] bg-[#1E2022] shadow-2xl xl:h-52 xl:w-52"
                >
                  <Disc3
                    className={`h-28 w-28 text-[#E94F37] xl:h-32 xl:w-32 ${
                      hostPlayback?.state === 'PAUSED' ? '' : 'animate-spin'
                    }`}
                    style={{ animationDuration: '8s' }}
                  />
                  <span className="absolute h-6 w-6 rounded-full border-2 border-[#1E2022] bg-[#F6F7EB]" />
                </div>

                <div className="min-w-0 flex-1">
                  <p className="font-mono text-sm font-semibold text-[#068D9D]">
                    {nowPlaying.tier === 'PRIORITY'
                      ? `PRIORITY BID ${formatPaiseToRupees(nowPlaying.bidPaise)} · TABLE ${nowPlaying.tableCode}`
                      : nowPlaying.tier === 'FALLBACK'
                        ? 'HOUSE MIX AUTO-FALLBACK'
                        : `REQUESTED BY TABLE ${nowPlaying.tableCode}`}
                  </p>
                  <h1 className="mt-2 line-clamp-2 font-display text-4xl font-extrabold leading-tight tracking-tight text-[#F6F7EB] xl:text-5xl">
                    {nowPlaying.title}
                  </h1>
                  <p className="mt-2 truncate text-xl font-medium text-[#C2C4BA] xl:text-2xl">
                    {nowPlaying.artist}
                  </p>
                </div>
              </div>
            ) : (
              <div className="py-12">
                <h1 className="font-display text-4xl font-extrabold text-[#F6F7EB]">
                  Scan the QR code to play the first track
                </h1>
                <p className="mt-2 text-lg text-[#B5B8AF]">
                  Pick a song from the curated venue catalog or jump straight to #1 Next.
                </p>
              </div>
            )}

            {/* Real-Time Track-Synchronized Audio Frequency Spectrum */}
            <TvAudioSpectrum
              nowPlaying={nowPlaying}
              hostPlayback={hostPlayback}
              crashActive={crashActive}
              variant="stage"
              className="mt-5"
            />

            {/* Oversized Synced Progress Bar */}
            {nowPlaying ? (
              <div className="mt-5">
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#3A3E42]">
                  <div
                    className="h-full bg-[#E94F37] transition-all duration-500"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="mt-2 flex justify-between font-mono text-sm font-semibold tabular-nums text-[#A9ACA6]">
                  <span>{formatDuration(elapsedMs)}</span>
                  <span>{formatDuration(nowPlaying.durationMs)}</span>
                </div>
              </div>
            ) : null}
          </div>

          {/* Approved Dedications Live Ticker */}
          <div className="rounded-2xl border border-[#3B3F42] bg-[#282B2E] px-6 py-4">
            <div className="flex items-center gap-3">
              <Megaphone className="h-5 w-5 shrink-0 text-[#E94F37]" aria-hidden="true" />
              {displayedDedication ? (
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-xs font-bold uppercase tracking-wider text-[#87C38F]">
                    TABLE {displayedDedication.tableCode} SHOUTOUT
                    {displayedDedication.trackTitle ? ` · ${displayedDedication.trackTitle}` : ''}
                  </p>
                  <p className="mt-0.5 truncate font-display text-xl font-bold text-[#F6F7EB]">
                    “{displayedDedication.message}”
                  </p>
                </div>
              ) : (
                <p className="text-sm font-medium text-[#B5B8AF]">
                  Send a live big-screen birthday or table shoutout right from the WePlay Guest app.
                </p>
              )}
            </div>
          </div>
        </section>

        {/* RIGHT RAIL (5 cols): Live SVG Stock Exchange Sparkline + Up Next Queue */}
        <aside className="flex flex-col gap-4 lg:col-span-5">
          {/* Music Stock Exchange Oversized Card */}
          <div className="rounded-3xl border border-[#3B3F42] bg-[#282B2E] p-5">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-bold uppercase tracking-widest text-[#A9ACA6]">
                  MUSIC STOCK EXCHANGE
                </p>
                <div className="mt-1 flex items-baseline gap-3">
                  <span
                    className="font-display text-5xl font-extrabold tabular-nums"
                    style={{ color: strokeHex }}
                  >
                    {formatPaiseToRupees(currentPricePaise)}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-sm font-bold tabular-nums text-[#C9CBC1]">
                    {deltaPaise < 0 || crashActive ? (
                      <ArrowDownRight className="h-4 w-4 text-[#87C38F]" aria-hidden="true" />
                    ) : (
                      <ArrowUpRight className="h-4 w-4 text-[#E94F37]" aria-hidden="true" />
                    )}
                    <span>
                      {crashActive
                        ? 'CRASH'
                        : deltaPaise > 0
                          ? `+${formatPaiseToRupees(deltaPaise)}`
                          : deltaPaise < 0
                            ? `-${formatPaiseToRupees(Math.abs(deltaPaise))}`
                            : 'FLOOR'}
                    </span>
                  </span>
                </div>
              </div>
              <div className="text-right font-mono text-xs tabular-nums text-[#A9ACA6]">
                <p>Floor {formatPaiseToRupees(floorPaise)}</p>
                <p>Ceiling {formatPaiseToRupees(ceilingPaise)}</p>
              </div>
            </div>

            <div className="mt-3 rounded-2xl bg-[#1E2022] px-4 py-2.5">
              <svg
                viewBox={`0 0 ${sparkWidth} ${sparkHeight}`}
                className="h-16 w-full overflow-visible"
                role="img"
                aria-label={`Live Music Stock Exchange at ${formatPaiseToRupees(currentPricePaise)}`}
              >
                <path d={areaPath} fill={strokeHex} fillOpacity="0.18" />
                <path
                  d={linePath}
                  fill="none"
                  stroke={strokeHex}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx={lastPt.x.toFixed(1)} cy={lastPt.y.toFixed(1)} r="5.5" fill={strokeHex} />
              </svg>
            </div>
          </div>

          {/* Live Aux Wars Auction Lock Countdown */}
          {!auxWarAlert ? <AuxWarBattleWidget surface="tv" /> : null}

          {/* Up Next Queue Rail */}
          <div className="flex-1 rounded-3xl border border-[#3B3F42] bg-[#282B2E] p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[#3B3F42] pb-2.5">
              <h2 className="font-display text-lg font-extrabold text-[#F6F7EB]">
                Up Next ({queue.length})
              </h2>
              <span className="font-mono text-xs font-semibold text-[#A9ACA6]">
                OUTBID TO STEAL #1
              </span>
            </div>

            {queue.length === 0 ? (
              <p className="py-6 text-center text-sm text-[#A9ACA6]">
                Queue is open — scan the QR code to put your track up next!
              </p>
            ) : (
              <ol className="mt-2 divide-y divide-[#383C40]">
                {queue.slice(0, 4).map((item, idx) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span
                        className={`w-7 shrink-0 font-mono text-base font-extrabold tabular-nums ${
                          idx === 0 ? 'text-[#E94F37]' : 'text-[#8E928C]'
                        }`}
                      >
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate font-display text-base font-bold text-[#F6F7EB]">
                          {item.title}
                        </p>
                        <p className="truncate text-xs font-medium text-[#B5B8AF]">
                          {item.artist} · Table {item.tableCode}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right font-mono">
                      {item.tier === 'PRIORITY' ? (
                        <span className="text-sm font-bold tabular-nums text-[#068D9D]">
                          {formatPaiseToRupees(item.bidPaise)}
                        </span>
                      ) : (
                        <span className="text-xs font-semibold tabular-nums text-[#A9ACA6]">
                          ▲ {item.upvotes}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </aside>
      </main>

      {/* Bottom Promo Strip + Corner Scannable QR Code */}
      <footer className="border-t border-[#34383C] bg-[#24272A] px-8 py-3">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-6">
          <div className="min-w-0 flex-1">
            {activePromo ? (
              <div className="flex flex-wrap items-baseline gap-3">
                {activePromo.badgeText ? (
                  <span className="font-mono text-xs font-bold uppercase tracking-widest text-[#87C38F]">
                    {activePromo.badgeText}
                  </span>
                ) : null}
                <p className="truncate font-display text-xl font-extrabold text-[#F6F7EB]">
                  {activePromo.title}
                </p>
                <p className="truncate text-sm text-[#C2C4BA]">{activePromo.subtitle}</p>
              </div>
            ) : (
              <p className="font-display text-lg font-bold text-[#C2C4BA]">
                WePlay Social Jukebox · Scan your table QR stand to queue, upvote &amp; battle for the aux.
              </p>
            )}
          </div>

          {/* Scannable Corner QR Code */}
          <div className="flex items-center gap-4 shrink-0">
            <div className="text-right">
              <p className="font-display text-base font-extrabold text-[#F6F7EB]">
                Scan to Play
              </p>
              <p className="font-mono text-xs text-[#068D9D]">{joinPath}</p>
            </div>
            <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl bg-white p-1.5 shadow-lg">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR code to join ${venueName}`}
                  className="h-full w-full object-contain"
                />
              ) : null}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
