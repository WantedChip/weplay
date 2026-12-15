import { useEffect, useRef, useState } from 'react';
import { Download, Share2, Sparkles, X } from 'lucide-react';
import type { VibeCardData } from '../../shared/vibeCard';
import { renderVibeCardCanvas } from '../../lib/vibeCardCanvas';

interface VibeCardModalProps {
  open: boolean;
  venueSlug: string;
  sessionId?: string | null;
  onClose: () => void;
}

export function VibeCardModal({ open, venueSlug, sessionId, onClose }: VibeCardModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [card, setCard] = useState<VibeCardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setShareNote(null);

    const endpoint = sessionId
      ? `/api/venues/${encodeURIComponent(venueSlug)}/sessions/${encodeURIComponent(sessionId)}/vibe-card`
      : `/api/venues/${encodeURIComponent(venueSlug)}/vibe-card`;

    fetch(endpoint)
      .then(async (res) => {
        if (!res.ok) throw new Error('Unable to load Tonight’s Vibe recap.');
        const data = (await res.json()) as { card: VibeCardData };
        if (!cancelled) {
          setCard(data.card);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to generate Vibe Card.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, venueSlug, sessionId]);

  useEffect(() => {
    if (!open || !card || !canvasRef.current) return;
    renderVibeCardCanvas(canvasRef.current, card);
  }, [open, card]);

  if (!open) return null;

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas || !card) return;
    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `weplay-tonights-vibe-${card.tableCode ?? card.venueSlug}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setShareNote('Saved 1080×1920 Story PNG!');
  };

  const handleShare = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !card) return;
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (blob && typeof navigator.share === 'function') {
        const file = new File([blob], `weplay-vibe-${card.tableCode ?? card.venueSlug}.png`, {
          type: 'image/png',
        });
        if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: card.headline,
            text: `Tonight's Vibe at ${card.venueName} on WePlay!`,
            files: [file],
          });
          setShareNote('Shared Story card!');
          return;
        }
      }
      handleDownload();
    } catch {
      handleDownload();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-4 sm:items-center"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="vibe-card-title"
        className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--wp-border)] px-5 py-4">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--wp-ticker)]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>9:16 Instagram Story Card</span>
            </p>
            <h3
              id="vibe-card-title"
              className="mt-0.5 truncate font-display text-lg font-extrabold text-[var(--wp-text-primary)]"
            >
              Tonight&apos;s Vibe Recap
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Tonight's Vibe card"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--wp-border)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="flex aspect-[9/16] max-h-[54vh] mx-auto items-center justify-center rounded-2xl bg-[var(--wp-bg-canvas)] text-sm text-[var(--wp-text-secondary)]">
              Rendering 1080×1920 Story PNG…
            </div>
          ) : error ? (
            <p role="alert" className="rounded-xl bg-[var(--wp-accent)]/12 p-4 text-xs font-medium text-[var(--wp-accent)]">
              {error}
            </p>
          ) : (
            <div className="flex flex-col items-center">
              <canvas
                ref={canvasRef}
                data-testid="vibe-card-canvas"
                aria-label="Tonight's Vibe 1080 by 1920 story preview"
                className="aspect-[9/16] max-h-[56vh] w-auto rounded-2xl border border-[var(--wp-border-strong)] shadow-xl"
              />
              {shareNote ? (
                <p role="status" className="mt-2.5 text-xs font-semibold text-[var(--wp-positive-ink)]">
                  {shareNote}
                </p>
              ) : (
                <p className="mt-2.5 text-[11px] text-[var(--wp-text-secondary)]">
                  Exported at full 1080×1920 HD resolution for Instagram Stories &amp; WhatsApp Status.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5 border-t border-[var(--wp-border)] px-5 py-4">
          <button
            type="button"
            disabled={!card || loading}
            onClick={handleDownload}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--wp-accent)] px-4 py-2.5 text-sm font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Download PNG</span>
          </button>
          <button
            type="button"
            disabled={!card || loading}
            onClick={() => void handleShare()}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-4 py-2.5 text-sm font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] disabled:opacity-50 cursor-pointer"
          >
            <Share2 className="h-4 w-4" aria-hidden="true" />
            <span>Share</span>
          </button>
        </div>
      </div>
    </div>
  );
}
