import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../lib/usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { canInstall, hasNativePrompt, isIOS, promptInstall } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (!canInstall) {
    return null;
  }

  const handleClick = async () => {
    if (hasNativePrompt) {
      await promptInstall();
      return;
    }
    if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label="Install WePlay app"
        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] transition-colors hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5 text-[var(--wp-accent)]" aria-hidden="true" />
        {!compact ? <span>Install</span> : <span className="sr-only">Install</span>}
      </button>

      {showIOSGuide ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowIOSGuide(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="w-full max-w-sm rounded-2xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id="ios-install-title"
                className="font-display text-lg font-bold text-[var(--wp-text-primary)]"
              >
                Add WePlay to Home Screen
              </h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Close install instructions"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--wp-border)] text-[var(--wp-text-secondary)] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <ol className="mt-4 space-y-2.5 text-sm text-[var(--wp-text-secondary)]">
              <li className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold text-[var(--wp-accent)]">01</span>
                <span>
                  Tap the <Share className="mx-0.5 inline h-3.5 w-3.5" aria-hidden="true" /> Share button in Safari.
                </span>
              </li>
              <li className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold text-[var(--wp-accent)]">02</span>
                <span>Select &ldquo;Add to Home Screen&rdquo;.</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold text-[var(--wp-accent)]">03</span>
                <span>Tap &ldquo;Add&rdquo; for instant full-screen venue access.</span>
              </li>
            </ol>
          </div>
        </div>
      ) : null}
    </>
  );
}
