import { useEffect, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Zap } from 'lucide-react';
import { formatPaiseToRupees } from '../../shared/constants';
import { getEffectivePrice, isMarketCrashActive } from '../../shared/pricing';
import type { TickerSnapshot } from '../../shared/types';

interface TickerSparklineProps {
  ticker: TickerSnapshot | null;
  fallbackPricePaise: number;
  fallbackFloorPaise: number;
  fallbackCeilingPaise: number;
}

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function TickerSparkline({
  ticker,
  fallbackPricePaise,
  fallbackFloorPaise,
  fallbackCeilingPaise,
}: TickerSparklineProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  const floorPaise = ticker?.floorPaise ?? fallbackFloorPaise;
  const ceilingPaise = ticker?.ceilingPaise ?? fallbackCeilingPaise;
  const crashPaise = ticker?.crashPaise ?? 1500;
  const crashUntil = ticker?.crashUntil ?? null;
  const crashActive = isMarketCrashActive(crashUntil, nowMs);

  useEffect(() => {
    if (!crashUntil || crashUntil <= Date.now()) {
      return;
    }
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [crashUntil]);

  const currentPricePaise = ticker
    ? getEffectivePrice(
        ticker.currentPricePaise,
        ticker.floorPaise,
        ticker.ceilingPaise,
        ticker.crashPaise,
        ticker.crashUntil,
        nowMs
      )
    : fallbackPricePaise;

  const ticks = ticker?.ticks ?? [];
  const prevPrice = ticks.length >= 2 ? ticks[ticks.length - 2].pricePaise : floorPaise;
  const deltaPaise = currentPricePaise - prevPrice;

  // Compute SVG polyline coordinates from live tick points
  const width = 280;
  const height = 64;
  const padX = 6;
  const padY = 8;
  const minVal = Math.min(crashPaise, floorPaise);
  const maxVal = Math.max(ceilingPaise, minVal + 100);

  const series =
    ticks.length >= 2
      ? ticks.slice(-24).map((t) => t.pricePaise)
      : [floorPaise, currentPricePaise];

  const toY = (val: number) => {
    const ratio = (val - minVal) / (maxVal - minVal);
    return height - padY - Math.max(0, Math.min(1, ratio)) * (height - padY * 2);
  };

  const points = series.map((val, idx) => {
    const x =
      series.length === 1
        ? width - padX
        : padX + (idx / (series.length - 1)) * (width - padX * 2);
    return { x, y: toY(val) };
  });

  const linePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${points[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`;

  const floorY = toY(floorPaise);
  const lastPt = points[points.length - 1];
  const strokeColor = crashActive ? 'var(--wp-positive)' : 'var(--wp-ticker)';

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--wp-text-secondary)]">
          Priority Skip Ticker
        </span>
        {crashActive && crashUntil ? (
          <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-[var(--wp-positive)]">
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Market Crash · {formatCountdown(crashUntil - nowMs)}</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-[var(--wp-ticker)]">
            {deltaPaise < 0 ? (
              <ArrowDownRight className="h-3.5 w-3.5 text-[var(--wp-positive)]" aria-hidden="true" />
            ) : (
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {deltaPaise > 0
                ? `+${formatPaiseToRupees(deltaPaise)}`
                : deltaPaise < 0
                  ? `-${formatPaiseToRupees(Math.abs(deltaPaise))}`
                  : 'At Floor'}
            </span>
          </span>
        )}
      </div>

      <div className="mt-3 flex items-baseline gap-3">
        <span
          className={`font-display text-4xl font-extrabold tabular-nums ${
            crashActive ? 'text-[var(--wp-positive)]' : 'text-[var(--wp-ticker)]'
          }`}
        >
          {formatPaiseToRupees(currentPricePaise)}
        </span>
        <span className="font-mono text-xs tabular-nums text-[var(--wp-text-secondary)]">
          Range {formatPaiseToRupees(floorPaise)} – {formatPaiseToRupees(ceilingPaise)}
        </span>
      </div>

      <div className="mt-5 rounded-xl bg-[var(--wp-bg-canvas)] px-4 py-3">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-14 w-full overflow-visible"
          role="img"
          aria-label={`Live Music Stock Exchange curve currently at ${formatPaiseToRupees(currentPricePaise)}`}
        >
          <line
            x1="0"
            y1={floorY.toFixed(1)}
            x2={width}
            y2={floorY.toFixed(1)}
            stroke="var(--wp-border-strong)"
            strokeDasharray="3 4"
            strokeWidth="1"
          />
          <path d={areaPath} fill={strokeColor} fillOpacity="0.12" />
          <path
            d={linePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx={lastPt.x.toFixed(1)} cy={lastPt.y.toFixed(1)} r="4" fill={strokeColor} />
        </svg>
        <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] tabular-nums text-[var(--wp-text-secondary)]">
          <span>Crash {formatPaiseToRupees(crashPaise)}</span>
          <span>Spike +₹5 / +₹8</span>
          <span>Decay -₹2/m</span>
        </div>
      </div>
    </div>
  );
}
