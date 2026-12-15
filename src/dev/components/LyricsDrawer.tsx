import { useEffect, useRef, useState } from 'react';
import { Mic2, Music2, X } from 'lucide-react';
import { getActiveLyricIndex, resolveTrackLyrics, type SyncedLyricLine } from '../../shared/lyrics';
import { useRoomStore } from '../../stores/roomStore';

interface LyricsDrawerProps {
  open: boolean;
  onClose: () => void;
  venueSlug: string;
}

export function LyricsDrawer({ open, onClose, venueSlug }: LyricsDrawerProps) {
  const nowPlaying = useRoomStore((s) => s.nowPlaying);
  const hostPlayback = useRoomStore((s) => s.hostPlayback);

  const [lines, setLines] = useState<SyncedLyricLine[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    if (!open || !nowPlaying) {
      setLines([]);
      return;
    }

    // Immediate offline-ready fallback hydration
    const fallback = resolveTrackLyrics({
      spotifyTrackId: nowPlaying.spotifyTrackId,
      title: nowPlaying.title,
      artist: nowPlaying.artist,
      durationMs: nowPlaying.durationMs,
    });
    setLines(fallback.lines);

    let cancelled = false;
    async function fetchLyrics() {
      try {
        const res = await fetch(
          `/api/venues/${encodeURIComponent(venueSlug)}/tracks/${encodeURIComponent(
            nowPlaying!.spotifyTrackId
          )}/lyrics`
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { lines?: SyncedLyricLine[] };
        if (!cancelled && Array.isArray(data.lines) && data.lines.length > 0) {
          setLines(data.lines);
        }
      } catch {
        // Keep local fallback seamlessly when offline
      }
    }

    void fetchLyrics();
    return () => {
      cancelled = true;
    };
  }, [open, nowPlaying?.spotifyTrackId, nowPlaying?.title, nowPlaying?.artist, venueSlug]);

  useEffect(() => {
    if (!open) return;
    setNowMs(Date.now());
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => clearInterval(id);
  }, [open]);

  const elapsedMs = (() => {
    if (!nowPlaying) return 0;
    if (
      hostPlayback &&
      hostPlayback.spotifyTrackId === nowPlaying.spotifyTrackId &&
      hostPlayback.updatedAt > 0
    ) {
      const drift = hostPlayback.state === 'PLAYING' ? Math.max(0, nowMs - hostPlayback.updatedAt) : 0;
      return Math.min(nowPlaying.durationMs, hostPlayback.positionMs + drift);
    }
    if (nowPlaying.startedAt) {
      return Math.max(0, Math.min(nowPlaying.durationMs, nowMs - nowPlaying.startedAt));
    }
    return 0;
  })();

  const activeIdx = getActiveLyricIndex(lines, elapsedMs);

  useEffect(() => {
    if (open && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [open, activeIdx]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lyrics-drawer-title"
        className="flex max-h-[82vh] w-full max-w-lg flex-col rounded-t-2xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--wp-border)] px-5 py-4">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--wp-accent)]">
              <Mic2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Synced Sing-Along Lyrics</span>
            </p>
            <h2
              id="lyrics-drawer-title"
              className="mt-1 truncate font-display text-lg font-bold text-[var(--wp-text-primary)]"
            >
              {nowPlaying ? nowPlaying.title : 'Waiting for Next Track'}
            </h2>
            {nowPlaying ? (
              <p className="truncate text-xs text-[var(--wp-text-secondary)]">
                {nowPlaying.artist}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close lyrics"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--wp-border)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-6">
          {!nowPlaying ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <Music2 className="h-8 w-8 text-[var(--wp-text-secondary)]" aria-hidden="true" />
              <p className="mt-3 text-sm text-[var(--wp-text-secondary)]">
                Queue a song to follow live time-synced lyrics right from your table.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {lines.map((line, index) => {
                const isActive = index === activeIdx;
                const isPast = index < activeIdx;
                return (
                  <p
                    key={`${line.timeMs}-${index}`}
                    ref={isActive ? activeLineRef : null}
                    className={`font-display transition-colors duration-200 ${
                      isActive
                        ? 'text-xl font-extrabold text-[var(--wp-text-primary)]'
                        : isPast
                          ? 'text-base font-semibold text-[var(--wp-text-secondary)]/55'
                          : 'text-base font-semibold text-[var(--wp-text-secondary)]'
                    }`}
                  >
                    {line.text}
                  </p>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
