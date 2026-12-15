import { useMemo, useState } from 'react';
import { Plus, Search, Zap } from 'lucide-react';
import { formatPaiseToRupees } from '../../shared/constants';
import { fuzzySearchTracks } from '../../shared/fuzzySearch';
import { getEffectivePrice } from '../../shared/pricing';
import type { Track } from '../../shared/types';
import { useRoomStore } from '../../stores/roomStore';

interface CatalogPreviewProps {
  playlistName: string;
  tracks: Track[];
  loading: boolean;
}

function formatDuration(durationMs: number): string {
  const totalSec = Math.floor(durationMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function CatalogPreview({ playlistName, tracks, loading }: CatalogPreviewProps) {
  const role = useRoomStore((s) => s.role);
  const ticker = useRoomStore((s) => s.ticker);
  const sendEvent = useRoomStore((s) => s.sendEvent);
  const openPriorityModal = useRoomStore((s) => s.openPriorityModal);

  const [query, setQuery] = useState('');
  const [activeVibe, setActiveVibe] = useState<string>('All');

  const isGuest = role === 'guest';
  const effectivePricePaise = ticker
    ? getEffectivePrice(
        ticker.currentPricePaise,
        ticker.floorPaise,
        ticker.ceilingPaise,
        ticker.crashPaise,
        ticker.crashUntil,
        Date.now()
      )
    : 1900;

  const vibes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const track of tracks) {
      counts.set(track.vibeTag, (counts.get(track.vibeTag) ?? 0) + 1);
    }
    return ['All', ...Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([tag]) => tag)];
  }, [tracks]);

  const filtered = useMemo(() => {
    return fuzzySearchTracks(tracks, query, activeVibe);
  }, [tracks, query, activeVibe]);

  return (
    <section
      id="curated-catalog"
      aria-labelledby="catalog-heading"
      className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-6"
    >
      <div className="flex flex-col gap-4 border-b border-[var(--wp-border)] pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-xs font-medium text-[var(--wp-text-secondary)]">
            Curated Venue Catalog · {tracks.length} Tracks
            {!isGuest ? ' · Join a table to queue or priority-play songs' : ''}
          </p>
          <h2 id="catalog-heading" className="mt-1 text-xl font-bold text-[var(--wp-text-primary)]">
            {playlistName || 'Active Playlist'}
          </h2>
        </div>

        <div className="relative w-full md:w-72">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--wp-text-secondary)]"
            aria-hidden="true"
          />
          <label htmlFor="catalog-search" className="sr-only">
            Search curated tracks
          </label>
          <input
            id="catalog-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tracks or artists…"
            className="w-full min-h-[44px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] pl-10 pr-3.5 text-sm text-[var(--wp-text-primary)] placeholder:text-[var(--wp-text-secondary)]/70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--wp-accent)]"
          />
        </div>
      </div>

      {/* Interactive Vibe Filter Buttons */}
      <div className="mt-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by vibe">
        {vibes.map((vibe) => {
          const isSelected = activeVibe === vibe;
          return (
            <button
              key={vibe}
              type="button"
              onClick={() => setActiveVibe(vibe)}
              aria-pressed={isSelected}
              className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isSelected
                  ? 'bg-[var(--wp-accent)] text-[var(--wp-accent-ink)]'
                  : 'bg-[var(--wp-bg-subtle)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)]'
              }`}
            >
              {vibe}
            </button>
          );
        })}
      </div>

      {loading ? (
        <p className="py-10 text-sm text-[var(--wp-text-secondary)]">Loading curated tracks…</p>
      ) : filtered.length === 0 ? (
        <p className="py-10 text-sm text-[var(--wp-text-secondary)]">
          No curated tracks match “{query}”.
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--wp-border)]">
          {filtered.map((track, idx) => (
            <li
              key={track.spotifyTrackId}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="flex min-w-0 items-center gap-3.5">
                <span className="w-6 shrink-0 text-right font-mono text-xs tabular-nums text-[var(--wp-text-secondary)]">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                {/* Coded Geometric Vinyl Art Tile — zero external image URLs */}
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
                    {track.artist}
                    <span aria-hidden="true"> · </span>
                    {track.vibeTag}
                    {track.explicit ? (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span>Explicit</span>
                      </>
                    ) : null}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="hidden font-mono text-xs tabular-nums text-[var(--wp-text-secondary)] sm:inline">
                  {formatDuration(track.durationMs)}
                </span>
                {isGuest ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        sendEvent({
                          type: 'QUEUE_ADD_FREE',
                          payload: { spotifyTrackId: track.spotifyTrackId },
                        })
                      }
                      aria-label={`Queue ${track.title} for free`}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] transition-colors hover:border-[var(--wp-accent)] hover:text-[var(--wp-accent)] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Queue</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openPriorityModal(track)}
                      aria-label={`Priority play ${track.title} at ${formatPaiseToRupees(effectivePricePaise)}`}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[var(--wp-accent)] px-3 py-1.5 font-mono text-xs font-semibold tabular-nums text-[var(--wp-accent-ink)] transition-colors hover:bg-[var(--wp-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Priority {formatPaiseToRupees(effectivePricePaise)}</span>
                    </button>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
