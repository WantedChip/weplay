import { RefreshCw, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import { useRoomStore } from '../stores/roomStore';

export function ConnectionBanner() {
  const isOnline = useOnlineStatus();
  const connectionState = useRoomStore((s) => s.connectionState);

  if (isOnline && connectionState === 'connected') {
    return null;
  }

  if (!isOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="border-b border-[var(--wp-accent)]/40 bg-[var(--wp-accent)]/12 px-4 py-2 text-xs font-medium text-[var(--wp-text-primary)]"
      >
        <div className="mx-auto flex max-w-6xl items-center justify-center gap-2">
          <WifiOff className="h-3.5 w-3.5 shrink-0 text-[var(--wp-accent)]" aria-hidden="true" />
          <span>
            Offline mode — cached venue catalog search still works. Live queue actions resume automatically when back online.
          </span>
        </div>
      </div>
    );
  }

  if (connectionState === 'reconnecting') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="border-b border-[var(--wp-info)]/35 bg-[var(--wp-info-bg)] px-4 py-2 text-xs font-medium text-[var(--wp-info-ink)]"
      >
        <div className="mx-auto flex max-w-6xl items-center justify-center gap-2">
          <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          <span>Reconnecting to live venue room…</span>
        </div>
      </div>
    );
  }

  return null;
}
