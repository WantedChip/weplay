import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Ban,
  Clock,
  Copy,
  Disc3,
  ExternalLink,
  Music2,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlink,
} from 'lucide-react';
import type { HostPlaybackStatus, RoomConfig } from '../../shared/types';
import { useRoomStore } from '../../stores/roomStore';

export interface CuratedPlaylistRow {
  id: string;
  spotify_playlist_id?: string;
  name: string;
  track_count: number;
  synced_at?: number;
}

export interface PlaylistScheduleRow {
  id: string;
  playlist_id: string;
  day_mask: number;
  start_minute: number;
  end_minute: number;
  is_active: number;
}

export interface SpotifyConnectionStatus {
  configured: boolean;
  connected: boolean;
  spotifyUserId: string | null;
  expiresAt: number | null;
  redirectUri: string;
}

interface SpotifyUserPlaylistItem {
  spotifyPlaylistId: string;
  name: string;
  trackCount: number;
  owner: string;
}

interface VibeControlPanelProps {
  venueSlug: string;
  venueTimezone: string;
  roomConfig: RoomConfig;
  hostPlayback?: HostPlaybackStatus;
  spotify?: SpotifyConnectionStatus;
  playlists: CuratedPlaylistRow[];
  schedules: PlaylistScheduleRow[];
  onRefreshOverview: () => Promise<void>;
  onCatalogChanged: () => void;
  onOpenHostPlayer: () => void;
}

function formatMinuteOfDay(minute: number): string {
  const clamped = ((minute % 1440) + 1440) % 1440;
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function parseClockInputToMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

export function VibeControlPanel({
  venueSlug,
  venueTimezone,
  roomConfig,
  hostPlayback,
  spotify,
  playlists,
  schedules,
  onRefreshOverview,
  onCatalogChanged,
  onOpenHostPlayer,
}: VibeControlPanelProps) {
  const liveHostPlayback = useRoomStore((s) => s.hostPlayback) ?? hostPlayback;
  const liveConfig = useRoomStore((s) => s.config) ?? roomConfig;
  const setInfoToast = useRoomStore((s) => s.setInfoToast);

  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Spotify OAuth popup & playlist picker state
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [spotifyPlaylists, setSpotifyPlaylists] = useState<SpotifyUserPlaylistItem[]>([]);
  const [loadingSpotifyLists, setLoadingSpotifyLists] = useState(false);

  // New schedule form
  const [schedPlaylistId, setSchedPlaylistId] = useState<string>(playlists[0]?.id ?? '');
  const [schedStart, setSchedStart] = useState('19:00');
  const [schedEnd, setSchedEnd] = useState('23:30');

  // Quick blocklist form
  const [blockType, setBlockType] = useState<'ARTIST' | 'TRACK'>('ARTIST');
  const [blockSpotifyId, setBlockSpotifyId] = useState('');
  const [blockLabel, setBlockLabel] = useState('');

  useEffect(() => {
    if (!schedPlaylistId && playlists[0]?.id) {
      setSchedPlaylistId(playlists[0].id);
    }
  }, [playlists, schedPlaylistId]);

  // Cleanup popup listener and timer on unmount
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      const data = event.data as { type?: string; error?: string } | null;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        if (pollTimerRef.current) {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        popupRef.current = null;
        setInfoToast('Spotify Host account connected and encrypted.');
        void onRefreshOverview();
      } else if (data.type === 'OAUTH_AUTH_ERROR') {
        if (pollTimerRef.current) {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        popupRef.current = null;
        setActionError(data.error ?? 'Spotify connection was declined or failed.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
      }
    };
  }, [onRefreshOverview, setInfoToast]);

  const sendAdminCommand = async (command: string, payload?: Record<string, unknown>) => {
    setActionError(null);
    const res = await fetch(`/api/admin/venues/${venueSlug}/command`, {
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
      setActionError(body.error?.message ?? `Command ${command} failed.`);
      return false;
    }
    return true;
  };

  const handleActivatePlaylist = async (playlistId: string, name: string) => {
    setBusyKey(`pl:${playlistId}`);
    try {
      const ok = await sendAdminCommand('SET_PLAYLIST', { playlistId });
      if (ok) {
        setInfoToast(`Active venue vibe switched to "${name}".`);
        onCatalogChanged();
        await onRefreshOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleExplicit = async () => {
    setBusyKey('explicit');
    try {
      const nextAllow = !liveConfig.allowExplicit;
      const ok = await sendAdminCommand('UPDATE_CONFIG', { allowExplicit: nextAllow });
      if (ok) {
        setInfoToast(
          nextAllow
            ? 'Explicit tracks are now permitted in guest requests and fallback.'
            : 'Explicit tracks are now blocked across guest requests and House Auto-Fallback.'
        );
        await onRefreshOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleHostTransport = async (command: 'HOST_PAUSE' | 'HOST_RESUME' | 'START_FALLBACK') => {
    setBusyKey(command);
    try {
      const ok = await sendAdminCommand(command);
      if (ok) {
        const label =
          command === 'HOST_PAUSE'
            ? 'Paused Host speaker playback.'
            : command === 'HOST_RESUME'
            ? 'Resumed Host speaker playback.'
            : 'Started House Auto-Fallback track on Host deck.';
        setInfoToast(label);
        await onRefreshOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleConnectSpotify = async () => {
    setActionError(null);
    setBusyKey('spotify-connect');
    try {
      const res = await fetch('/api/spotify/connect', { credentials: 'include' });
      const body = (await res.json()) as { url?: string; error?: { message?: string } };
      if (!res.ok || !body.url) {
        setActionError(
          body.error?.message ??
            'Spotify OAuth credentials are not set yet. Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in Settings > Secrets.'
        );
        return;
      }

      const popup = window.open(body.url, 'weplay_spotify_oauth', 'width=560,height=720');
      if (!popup) {
        setActionError('Popup blocked by browser. Allow popups for this tab to connect Spotify.');
        return;
      }

      popupRef.current = popup;
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      pollTimerRef.current = setInterval(() => {
        if (!popupRef.current || popupRef.current.closed) {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          popupRef.current = null;
          void onRefreshOverview();
        }
      }, 500);
    } catch {
      setActionError('Unable to initiate Spotify OAuth flow.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDisconnectSpotify = async () => {
    setBusyKey('spotify-disconnect');
    setActionError(null);
    try {
      const res = await fetch('/api/spotify/disconnect', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'WePlay' },
      });
      if (res.ok) {
        setSpotifyPlaylists([]);
        setInfoToast('Disconnected Spotify account and purged encrypted tokens.');
        await onRefreshOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleLoadSpotifyPlaylists = async () => {
    setLoadingSpotifyLists(true);
    setActionError(null);
    try {
      const res = await fetch('/api/spotify/playlists', { credentials: 'include' });
      const body = (await res.json()) as {
        playlists?: SpotifyUserPlaylistItem[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setActionError(body.error?.message ?? 'Could not fetch Spotify playlists.');
        return;
      }
      setSpotifyPlaylists(body.playlists ?? []);
    } catch {
      setActionError('Network error while fetching Spotify playlists.');
    } finally {
      setLoadingSpotifyLists(false);
    }
  };

  const handleSyncSpotifyPlaylist = async (pl: SpotifyUserPlaylistItem) => {
    setBusyKey(`sync:${pl.spotifyPlaylistId}`);
    setActionError(null);
    try {
      const res = await fetch(`/api/venues/${venueSlug}/playlists/sync`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'WePlay',
        },
        body: JSON.stringify({
          spotifyPlaylistId: pl.spotifyPlaylistId,
          name: pl.name,
          setActive: true,
        }),
      });
      const body = (await res.json()) as {
        playlist?: { name: string; trackCount: number };
        error?: { message?: string };
      };
      if (!res.ok) {
        setActionError(body.error?.message ?? 'Playlist sync failed.');
        return;
      }
      setInfoToast(`Synced "${body.playlist?.name ?? pl.name}" (${body.playlist?.trackCount ?? 0} tracks) and set active.`);
      onCatalogChanged();
      await onRefreshOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateSchedule = async (e: FormEvent) => {
    e.preventDefault();
    setActionError(null);
    const startMinute = parseClockInputToMinutes(schedStart);
    const endMinute = parseClockInputToMinutes(schedEnd);
    if (!schedPlaylistId || startMinute === null || endMinute === null || startMinute === endMinute) {
      setActionError('Pick a curated playlist and distinct start/end times.');
      return;
    }

    setBusyKey('sched-create');
    try {
      const res = await fetch(`/api/admin/venues/${venueSlug}/schedules`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'WePlay',
        },
        body: JSON.stringify({
          playlistId: schedPlaylistId,
          dayMask: 127,
          startMinute,
          endMinute,
          isActive: true,
        }),
      });
      const body = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setActionError(body.error?.message ?? 'Could not save schedule.');
        return;
      }
      setInfoToast(`Scheduled autopilot window ${schedStart}–${schedEnd}.`);
      await onRefreshOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleSchedule = async (row: PlaylistScheduleRow) => {
    setBusyKey(`sched-toggle:${row.id}`);
    try {
      const res = await fetch(`/api/admin/venues/${venueSlug}/schedules/${encodeURIComponent(row.id)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'WePlay',
        },
        body: JSON.stringify({ isActive: row.is_active === 0 }),
      });
      if (res.ok) {
        await onRefreshOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    setBusyKey(`sched-del:${id}`);
    try {
      const res = await fetch(`/api/admin/venues/${venueSlug}/schedules/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'X-Requested-With': 'WePlay' },
      });
      if (res.ok) {
        setInfoToast('Removed vibe schedule window.');
        await onRefreshOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleEvaluateAutopilot = async () => {
    setBusyKey('sched-eval');
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/venues/${venueSlug}/schedules/evaluate`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'WePlay' },
      });
      const body = (await res.json()) as {
        swapped?: boolean;
        activePlaylistId?: string | null;
        matchedScheduleId?: string | null;
      };
      if (res.ok) {
        if (body.swapped) {
          const matched = playlists.find((p) => p.id === body.activePlaylistId);
          setInfoToast(`Vibe Autopilot switched playlist to "${matched?.name ?? body.activePlaylistId}".`);
          onCatalogChanged();
          await onRefreshOverview();
        } else if (body.matchedScheduleId) {
          setInfoToast('Vibe Autopilot checked: current playlist already matches this time window.');
        } else {
          setInfoToast('No active autopilot schedule matches the current venue time.');
        }
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleQuickBlock = async (e: FormEvent) => {
    e.preventDefault();
    setActionError(null);
    const trimmedId = blockSpotifyId.trim();
    const trimmedLabel = blockLabel.trim();
    if (!trimmedId || !trimmedLabel) {
      setActionError('Enter both an ID (e.g. art_101 or track ID) and display label.');
      return;
    }

    setBusyKey('block-add');
    try {
      const res = await fetch(`/api/admin/venues/${venueSlug}/blocklist`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'WePlay',
        },
        body: JSON.stringify({
          entityType: blockType,
          spotifyId: trimmedId,
          label: trimmedLabel,
        }),
      });
      if (!res.ok) {
        setActionError('Could not add blocklist entry.');
        return;
      }
      setBlockSpotifyId('');
      setBlockLabel('');
      setInfoToast(`Blocked ${blockType.toLowerCase()} "${trimmedLabel}" across requests and fallback.`);
      await onRefreshOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const displayRedirectUri =
    spotify?.redirectUri || `${window.location.origin}/api/spotify/callback`;

  const handleCopyRedirectUri = async () => {
    try {
      await navigator.clipboard.writeText(displayRedirectUri);
      setInfoToast('Copied Spotify callback URI to clipboard.');
    } catch {
      setInfoToast(displayRedirectUri);
    }
  };

  const playlistNameMap = new Map(playlists.map((p) => [p.id, p.name]));

  return (
    <div className="space-y-6 border-t border-[var(--wp-border)] pt-5">
      {actionError ? (
        <p role="alert" className="rounded-xl border border-[var(--wp-accent)]/35 bg-[var(--wp-accent)]/10 px-3.5 py-2.5 text-xs font-medium text-[var(--wp-text-primary)]">
          {actionError}
        </p>
      ) : null}

      {/* 1. Host Player & Spotify Bridge */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--wp-text-primary)]">
              <Radio className="h-4 w-4 text-[var(--wp-accent)]" aria-hidden="true" />
              <span>Venue Host Deck &amp; Spotify</span>
            </h3>
            <p className="mt-0.5 text-xs text-[var(--wp-text-secondary)]">
              {liveHostPlayback?.connected
                ? `Host deck online · Status: ${liveHostPlayback.state}`
                : 'No dedicated Host tab connected yet — open /host to activate venue speakers.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenHostPlayer}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--wp-accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open Host Player</span>
            </button>

            {liveHostPlayback?.state === 'PLAYING' ? (
              <button
                type="button"
                disabled={busyKey === 'HOST_PAUSE'}
                onClick={() => void handleHostTransport('HOST_PAUSE')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pause</span>
              </button>
            ) : liveHostPlayback?.state === 'PAUSED' ? (
              <button
                type="button"
                disabled={busyKey === 'HOST_RESUME'}
                onClick={() => void handleHostTransport('HOST_RESUME')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Resume</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busyKey === 'START_FALLBACK'}
                onClick={() => void handleHostTransport('START_FALLBACK')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--wp-border-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Start Fallback</span>
              </button>
            )}
          </div>
        </div>

        {/* Spotify OAuth Box */}
        <div className="rounded-xl bg-[var(--wp-bg-canvas)] p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-[var(--wp-text-primary)]">
                Spotify Premium:{' '}
                <span className={spotify?.connected ? 'text-[var(--wp-positive)]' : 'text-[var(--wp-text-secondary)]'}>
                  {spotify?.connected
                    ? `Connected (${spotify.spotifyUserId ?? 'host'})`
                    : spotify?.configured
                    ? 'Ready to link'
                    : 'Simulated Audio active (keys optional)'}
                </span>
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--wp-text-secondary)]">
                <span>Callback URI:</span>
                <code className="break-all font-mono text-[var(--wp-text-primary)]">{displayRedirectUri}</code>
                <button
                  type="button"
                  onClick={() => void handleCopyRedirectUri()}
                  aria-label="Copy Spotify callback URI"
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--wp-border-strong)] px-1.5 py-0.5 text-[11px] text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer"
                >
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>Copy</span>
                </button>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {spotify?.connected ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleLoadSpotifyPlaylists()}
                    disabled={loadingSpotifyLists}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--wp-border-strong)] px-2.5 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingSpotifyLists ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Browse Spotify</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDisconnectSpotify()}
                    disabled={busyKey === 'spotify-disconnect'}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--wp-border-strong)] px-2.5 py-1.5 text-xs text-[var(--wp-text-secondary)] hover:text-[var(--wp-accent)] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Disconnect</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleConnectSpotify()}
                  disabled={busyKey === 'spotify-connect'}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Music2 className="h-3.5 w-3.5 text-[var(--wp-positive)]" aria-hidden="true" />
                  <span>Connect Spotify</span>
                </button>
              )}
            </div>
          </div>

          {spotifyPlaylists.length > 0 ? (
            <ul className="mt-3 divide-y divide-[var(--wp-border)] border-t border-[var(--wp-border)] pt-2">
              {spotifyPlaylists.map((pl) => (
                <li key={pl.spotifyPlaylistId} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[var(--wp-text-primary)]">{pl.name}</p>
                    <p className="text-[11px] text-[var(--wp-text-secondary)]">
                      {pl.trackCount} tracks · {pl.owner}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === `sync:${pl.spotifyPlaylistId}`}
                    onClick={() => void handleSyncSpotifyPlaylist(pl)}
                    className="inline-flex min-h-[34px] items-center rounded-lg bg-[var(--wp-accent)] px-3 py-1 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {busyKey === `sync:${pl.spotifyPlaylistId}` ? 'Syncing…' : 'Sync & Activate'}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      {/* 2. Curated Playlist Switcher */}
      <div className="border-t border-[var(--wp-border)] pt-4">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--wp-text-primary)]">
          <Disc3 className="h-4 w-4 text-[var(--wp-text-secondary)]" aria-hidden="true" />
          <span>Curated Playlists ({playlists.length})</span>
        </h3>
        <p className="mt-0.5 text-xs text-[var(--wp-text-secondary)]">
          Switching playlists immediately updates the guest catalog and House Auto-Fallback pool.
        </p>

        <ul className="mt-2.5 divide-y divide-[var(--wp-border)]">
          {playlists.map((pl) => {
            const isActive = liveConfig.activePlaylistId === pl.id;
            return (
              <li key={pl.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[var(--wp-text-primary)]">
                    {pl.name}
                  </p>
                  <p className="font-mono text-xs text-[var(--wp-text-secondary)]">
                    {pl.track_count} tracks
                    {isActive ? ' · Active catalog' : ''}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isActive || busyKey === `pl:${pl.id}`}
                  onClick={() => void handleActivatePlaylist(pl.id, pl.name)}
                  className={`inline-flex min-h-[36px] items-center rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? 'bg-[var(--wp-positive-bg)] text-[var(--wp-positive-ink)] cursor-default'
                      : 'border border-[var(--wp-border-strong)] text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] cursor-pointer'
                  }`}
                >
                  {isActive ? 'Active' : busyKey === `pl:${pl.id}` ? 'Switching…' : 'Activate'}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {/* 3. Time-Based Vibe Autopilot */}
      <div className="border-t border-[var(--wp-border)] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--wp-text-primary)]">
              <Clock className="h-4 w-4 text-[var(--wp-text-secondary)]" aria-hidden="true" />
              <span>Time-Based Vibe Autopilot</span>
            </h3>
            <p className="mt-0.5 text-xs text-[var(--wp-text-secondary)]">
              Automatic playlist swaps by local venue clock ({venueTimezone}).
            </p>
          </div>
          <button
            type="button"
            disabled={busyKey === 'sched-eval'}
            onClick={() => void handleEvaluateAutopilot()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--wp-border-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Apply Autopilot Now</span>
          </button>
        </div>

        {schedules.length > 0 ? (
          <ul className="mt-3 divide-y divide-[var(--wp-border)]">
            {schedules.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0">
                  <p className="font-mono font-semibold text-[var(--wp-text-primary)]">
                    {formatMinuteOfDay(row.start_minute)}–{formatMinuteOfDay(row.end_minute)}
                  </p>
                  <p className="truncate text-[var(--wp-text-secondary)]">
                    {playlistNameMap.get(row.playlist_id) ?? row.playlist_id} · Daily
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busyKey === `sched-toggle:${row.id}`}
                    onClick={() => void handleToggleSchedule(row)}
                    className={`inline-flex min-h-[34px] items-center rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                      row.is_active
                        ? 'bg-[var(--wp-positive-bg)] text-[var(--wp-positive-ink)]'
                        : 'border border-[var(--wp-border-strong)] text-[var(--wp-text-secondary)]'
                    }`}
                  >
                    {row.is_active ? 'Active' : 'Paused'}
                  </button>
                  <button
                    type="button"
                    disabled={busyKey === `sched-del:${row.id}`}
                    onClick={() => void handleDeleteSchedule(row.id)}
                    aria-label={`Delete ${formatMinuteOfDay(row.start_minute)} schedule`}
                    className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-[var(--wp-border-strong)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-accent)] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2.5 text-xs text-[var(--wp-text-secondary)]">
            No vibe windows scheduled yet. Add one below to swap playlists automatically.
          </p>
        )}

        <form onSubmit={handleCreateSchedule} className="mt-3 space-y-2">
          <div>
            <label htmlFor="sched-playlist" className="sr-only">
              Scheduled playlist
            </label>
            <select
              id="sched-playlist"
              value={schedPlaylistId}
              onChange={(e) => setSchedPlaylistId(e.target.value)}
              className="w-full min-h-[38px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3 text-xs text-[var(--wp-text-primary)]"
            >
              {playlists.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <div>
              <label className="sr-only" htmlFor="sched-start">
                Start time
              </label>
              <input
                id="sched-start"
                type="time"
                value={schedStart}
                onChange={(e) => setSchedStart(e.target.value)}
                className="w-full min-h-[38px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-2.5 font-mono text-xs text-[var(--wp-text-primary)]"
              />
            </div>
            <div>
              <label className="sr-only" htmlFor="sched-end">
                End time
              </label>
              <input
                id="sched-end"
                type="time"
                value={schedEnd}
                onChange={(e) => setSchedEnd(e.target.value)}
                className="w-full min-h-[38px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-2.5 font-mono text-xs text-[var(--wp-text-primary)]"
              />
            </div>
            <button
              type="submit"
              disabled={busyKey === 'sched-create'}
              className="col-span-2 inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-[var(--wp-border-strong)] px-3.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap sm:col-span-1 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add Window</span>
            </button>
          </div>
        </form>
      </div>

      {/* 4. Explicit Filter & Quick Blocklist Guardrails */}
      <div className="border-t border-[var(--wp-border)] pt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--wp-text-primary)]">
              <ShieldAlert className="h-4 w-4 text-[var(--wp-text-secondary)]" aria-hidden="true" />
              <span>Content Safety &amp; Blocklist</span>
            </h3>
            <p className="mt-0.5 text-xs text-[var(--wp-text-secondary)]">
              Enforced on both guest queue requests and House Auto-Fallback.
            </p>
          </div>

          <button
            type="button"
            disabled={busyKey === 'explicit'}
            onClick={() => void handleToggleExplicit()}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              liveConfig.allowExplicit
                ? 'border border-[var(--wp-border-strong)] text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)]'
                : 'bg-[var(--wp-positive-bg)] text-[var(--wp-positive-ink)]'
            }`}
          >
            <span>{liveConfig.allowExplicit ? 'Explicit: Allowed' : 'Explicit: Blocked'}</span>
          </button>
        </div>

        <form onSubmit={handleQuickBlock} className="grid gap-2 sm:grid-cols-12">
          <div className="sm:col-span-3">
            <label htmlFor="block-type" className="sr-only">
              Block type
            </label>
            <select
              id="block-type"
              value={blockType}
              onChange={(e) => setBlockType(e.target.value as 'ARTIST' | 'TRACK')}
              className="w-full min-h-[38px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-2.5 text-xs text-[var(--wp-text-primary)]"
            >
              <option value="ARTIST">Artist</option>
              <option value="TRACK">Track</option>
            </select>
          </div>
          <div className="sm:col-span-4">
            <label htmlFor="block-spotify-id" className="sr-only">
              Spotify Artist or Track ID
            </label>
            <input
              id="block-spotify-id"
              type="text"
              value={blockSpotifyId}
              onChange={(e) => setBlockSpotifyId(e.target.value)}
              placeholder="ID (e.g. art_101)"
              className="w-full min-h-[38px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-2.5 font-mono text-xs text-[var(--wp-text-primary)]"
            />
          </div>
          <div className="sm:col-span-3">
            <label htmlFor="block-label" className="sr-only">
              Label
            </label>
            <input
              id="block-label"
              type="text"
              value={blockLabel}
              onChange={(e) => setBlockLabel(e.target.value)}
              placeholder="Artist / Song name"
              className="w-full min-h-[38px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-2.5 text-xs text-[var(--wp-text-primary)]"
            />
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={busyKey === 'block-add'}
              className="inline-flex w-full min-h-[38px] items-center justify-center gap-1 rounded-xl border border-[var(--wp-border-strong)] px-3 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap cursor-pointer"
            >
              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Ban</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
