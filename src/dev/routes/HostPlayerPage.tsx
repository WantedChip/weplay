import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Disc3,
  FastForward,
  Lock,
  Pause,
  Play,
  Radio,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react';
import { formatPaiseToRupees } from '../../shared/constants';
import type { Track } from '../../shared/types';
import { useRoomStore } from '../../stores/roomStore';
import { ThemeToggle } from '../../components/ThemeToggle';
import { VinylDiscMark } from '../../components/VinylDiscMark';
import {
  SimulatedVenueAudio,
  loadSpotifyWebPlaybackSdk,
  startSpotifyDevicePlayback,
  type SpotifyPlayerInstance,
} from '../../lib/hostAudioEngine';
import {
  ALL_SOUNDSCAPE_IDS,
  SOUNDSCAPE_PRESETS,
  type ResolvedTrackAudioProfile,
  type SoundscapeOverride,
} from '../../lib/simAudioProfiles';

interface HostPlayerPageProps {
  venueSlug: string;
  onNavigateHome: () => void;
}

interface SpotifyStatusData {
  configured: boolean;
  connected: boolean;
  spotifyUserId: string | null;
  redirectUri: string;
}

const SPECTRUM_BAR_COUNT = 12;

function formatClockMs(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function HostPlayerPage({ venueSlug, onNavigateHome }: HostPlayerPageProps) {
  const connectionState = useRoomStore((s) => s.connectionState);
  const nowPlaying = useRoomStore((s) => s.nowPlaying);
  const queue = useRoomStore((s) => s.queue);
  const config = useRoomStore((s) => s.config);
  const lastHostCommand = useRoomStore((s) => s.lastHostCommand);
  const toast = useRoomStore((s) => s.toast);
  const clearToast = useRoomStore((s) => s.clearToast);
  const connectRoom = useRoomStore((s) => s.connectRoom);
  const disconnectRoom = useRoomStore((s) => s.disconnectRoom);
  const sendEvent = useRoomStore((s) => s.sendEvent);
  const setInfoToast = useRoomStore((s) => s.setInfoToast);

  const [authLoading, setAuthLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [email, setEmail] = useState('admin@thebrewroom.in');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [venueName, setVenueName] = useState('The Brew Room');
  const [activePlaylistName, setActivePlaylistName] = useState('Curated Venue Playlist');
  const [spotifyStatus, setSpotifyStatus] = useState<SpotifyStatusData | null>(null);

  const [speakersActivated, setSpeakersActivated] = useState(false);
  const [engineMode, setEngineMode] = useState<'simulated' | 'spotify'>('simulated');
  const [spotifyDeviceId, setSpotifyDeviceId] = useState<string | null>(null);
  const [spotifyReadyMsg, setSpotifyReadyMsg] = useState<string | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [volume, setVolume] = useState(0.34);
  const [muted, setMuted] = useState(false);
  const [fastPreview, setFastPreview] = useState(false);

  // Simulated Audio v2 controls
  const [styleOverride, setStyleOverride] = useState<SoundscapeOverride>('auto');
  const [crossfadeEnabled, setCrossfadeEnabled] = useState(true);
  const [roomWarmthEnabled, setRoomWarmthEnabled] = useState(true);
  const [activeAudioProfile, setActiveAudioProfile] = useState<ResolvedTrackAudioProfile | null>(null);
  const [isCrossfading, setIsCrossfading] = useState(false);

  const simAudioRef = useRef<SimulatedVenueAudio | null>(null);
  const spotifyPlayerRef = useRef<SpotifyPlayerInstance | null>(null);
  const activeTrackIdRef = useRef<string | null>(null);
  const endedReportedForRef = useRef<string | null>(null);
  const catalogMetaRef = useRef<Map<string, Track>>(new Map());
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const crossfadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const buildTrackHint = useCallback((item: NonNullable<typeof nowPlaying>) => {
    const meta = catalogMetaRef.current.get(item.spotifyTrackId);
    return {
      spotifyTrackId: item.spotifyTrackId,
      title: item.title,
      artist: item.artist,
      vibeTag: meta?.vibeTag,
      bpm: meta?.bpm,
    };
  }, []);

  const triggerCrossfadeIndicator = useCallback(() => {
    if (!crossfadeEnabled) return;
    setIsCrossfading(true);
    if (crossfadeTimerRef.current) clearTimeout(crossfadeTimerRef.current);
    crossfadeTimerRef.current = setTimeout(() => {
      setIsCrossfading(false);
    }, 900);
  }, [crossfadeEnabled]);

  const loadCatalogMetadata = useCallback(async () => {
    try {
      const catRes = await fetch(`/api/venues/${encodeURIComponent(venueSlug)}/catalog`);
      if (!catRes.ok) return;
      const cat = (await catRes.json()) as { name?: string; tracks?: Track[] };
      if (cat.name) {
        setActivePlaylistName(cat.name);
      }
      if (Array.isArray(cat.tracks)) {
        const nextMap = new Map(catalogMetaRef.current);
        for (const t of cat.tracks) {
          nextMap.set(t.spotifyTrackId, t);
        }
        catalogMetaRef.current = nextMap;
      }
    } catch {
      // ignore catalog hint fetch failures
    }
  }, [venueSlug]);

  const refreshHostMetadata = useCallback(async () => {
    setAuthLoading(true);
    try {
      const [statusRes, bootRes] = await Promise.all([
        fetch('/api/auth/status', { credentials: 'include' }),
        fetch(`/api/venues/${encodeURIComponent(venueSlug)}/bootstrap`),
        loadCatalogMetadata(),
      ]);

      if (bootRes.ok) {
        const boot = (await bootRes.json()) as {
          venue: { name: string };
          activePlaylist: { name: string } | null;
        };
        setVenueName(boot.venue.name);
        if (boot.activePlaylist?.name) {
          setActivePlaylistName(boot.activePlaylist.name);
        }
      }

      if (statusRes.ok) {
        const s = (await statusRes.json()) as {
          authenticated: boolean;
          needsSetup: boolean;
          adminEmail: string;
        };
        setAuthenticated(s.authenticated);
        setNeedsSetup(s.needsSetup);
        setEmail(s.adminEmail);

        if (s.authenticated) {
          const spRes = await fetch('/api/spotify/status', { credentials: 'include' });
          if (spRes.ok) {
            const sp = (await spRes.json()) as SpotifyStatusData;
            setSpotifyStatus(sp);
            if (sp.connected) {
              setEngineMode('spotify');
            }
          }
        }
      }
    } finally {
      setAuthLoading(false);
    }
  }, [venueSlug, loadCatalogMetadata]);

  useEffect(() => {
    void refreshHostMetadata();
  }, [refreshHostMetadata]);

  // Connect WebSocket as authenticated `role=host` once Admin session is active
  useEffect(() => {
    if (!authenticated) return;
    connectRoom({ venueSlug, role: 'host' });
    return () => {
      disconnectRoom();
    };
  }, [authenticated, venueSlug, connectRoom, disconnectRoom]);

  // Refresh active playlist & track metadata whenever room config changes
  useEffect(() => {
    if (!config?.activePlaylistId) return;
    void loadCatalogMetadata();
  }, [config?.activePlaylistId, loadCatalogMetadata]);

  // Clean up audio, timers & Spotify player on unmount
  useEffect(() => {
    return () => {
      if (crossfadeTimerRef.current) clearTimeout(crossfadeTimerRef.current);
      simAudioRef.current?.destroy();
      simAudioRef.current = null;
      spotifyPlayerRef.current?.disconnect();
      spotifyPlayerRef.current = null;
    };
  }, []);

  // Real-time 12-bar audio spectrum animation via requestAnimationFrame (zero React re-renders)
  useEffect(() => {
    if (!speakersActivated || !nowPlaying) return;
    let rafId = 0;

    const animateBars = () => {
      const levels = isPaused
        ? Array.from({ length: SPECTRUM_BAR_COUNT }, () => 0.14)
        : simAudioRef.current
          ? simAudioRef.current.getFrequencyBars(SPECTRUM_BAR_COUNT)
          : Array.from({ length: SPECTRUM_BAR_COUNT }, (_, i) => 0.25 + ((i * 7) % 5) * 0.14);

      for (let i = 0; i < SPECTRUM_BAR_COUNT; i += 1) {
        const el = barRefs.current[i];
        if (el) {
          el.style.transform = `scaleY(${levels[i].toFixed(3)})`;
        }
      }
      rafId = window.requestAnimationFrame(animateBars);
    };

    rafId = window.requestAnimationFrame(animateBars);
    return () => window.cancelAnimationFrame(rafId);
  }, [speakersActivated, nowPlaying, isPaused]);

  const handledHostCommandRef = useRef<typeof lastHostCommand>(null);
  const positionMsRef = useRef(positionMs);
  positionMsRef.current = positionMs;

  // React to server-sent HOST_COMMAND (PLAY_URI, PAUSE, RESUME, SKIP)
  useEffect(() => {
    if (!lastHostCommand || !speakersActivated) return;
    if (handledHostCommandRef.current === lastHostCommand) return;
    handledHostCommandRef.current = lastHostCommand;

    if (lastHostCommand.action === 'PAUSE') {
      setIsPaused(true);
      simAudioRef.current?.pause();
      void spotifyPlayerRef.current?.pause().catch(() => {});
      return;
    }

    if (lastHostCommand.action === 'RESUME') {
      setIsPaused(false);
      if (engineMode === 'spotify') {
        void spotifyPlayerRef.current?.resume().catch(() => {});
      } else if (nowPlaying) {
        if (simAudioRef.current?.getActiveProfile()) {
          simAudioRef.current.resume();
        } else {
          const prof = simAudioRef.current?.playTrack(buildTrackHint(nowPlaying), {
            positionMs: positionMsRef.current,
            crossfade: false,
          });
          if (prof) setActiveAudioProfile(prof);
        }
      }
      return;
    }

    if (lastHostCommand.action === 'PLAY_URI' && lastHostCommand.spotifyUri) {
      setIsPaused(false);
      setPositionMs(lastHostCommand.positionMs ?? 0);
      if (engineMode === 'spotify' && spotifyDeviceId) {
        void fetch('/api/spotify/token', { credentials: 'include' })
          .then((r) => (r.ok ? r.json() : null))
          .then((tok: { accessToken?: string } | null) => {
            if (tok?.accessToken && lastHostCommand.spotifyUri) {
              return startSpotifyDevicePlayback({
                accessToken: tok.accessToken,
                deviceId: spotifyDeviceId,
                spotifyUri: lastHostCommand.spotifyUri,
                positionMs: lastHostCommand.positionMs ?? 0,
              });
            }
            return false;
          })
          .catch(() => {});
      }
    }
  }, [lastHostCommand, speakersActivated, engineMode, spotifyDeviceId, nowPlaying, buildTrackHint]);

  // Sync local simulated audio & timer whenever nowPlaying changes
  useEffect(() => {
    if (!speakersActivated) return;

    if (!nowPlaying) {
      activeTrackIdRef.current = null;
      setPositionMs(0);
      setActiveAudioProfile(null);
      simAudioRef.current?.pause();
      return;
    }

    if (activeTrackIdRef.current !== nowPlaying.id) {
      const hadPreviousTrack = activeTrackIdRef.current !== null;
      activeTrackIdRef.current = nowPlaying.id;
      endedReportedForRef.current = null;
      const initialPos = nowPlaying.startedAt
        ? Math.max(0, Math.min(nowPlaying.durationMs - 1000, Date.now() - nowPlaying.startedAt))
        : 0;
      setPositionMs(initialPos);
      setIsPaused(false);

      if (engineMode === 'simulated') {
        const audio = simAudioRef.current;
        if (audio) {
          const prof = audio.playTrack(buildTrackHint(nowPlaying), {
            positionMs: initialPos,
            isPriority: nowPlaying.tier === 'PRIORITY',
            crossfade: crossfadeEnabled,
          });
          setActiveAudioProfile(prof);
          if (hadPreviousTrack) {
            triggerCrossfadeIndicator();
          }
        }
      } else if (engineMode === 'spotify' && spotifyDeviceId) {
        void fetch('/api/spotify/token', { credentials: 'include' })
          .then((r) => (r.ok ? r.json() : null))
          .then((tok: { accessToken?: string } | null) => {
            if (tok?.accessToken) {
              return startSpotifyDevicePlayback({
                accessToken: tok.accessToken,
                deviceId: spotifyDeviceId,
                spotifyUri: `spotify:track:${nowPlaying.spotifyTrackId}`,
                positionMs: initialPos,
              });
            }
            return false;
          })
          .catch(() => {});
      }

      sendEvent({
        type: 'HOST_PLAYER_STATE',
        payload: {
          state: 'PLAYING',
          spotifyTrackId: nowPlaying.spotifyTrackId,
          positionMs: initialPos,
          durationMs: nowPlaying.durationMs,
        },
      });
    }
  }, [
    nowPlaying,
    speakersActivated,
    engineMode,
    spotifyDeviceId,
    sendEvent,
    buildTrackHint,
    crossfadeEnabled,
    triggerCrossfadeIndicator,
  ]);

  // Playback progress loop & automatic track-end reporting to VenueRoom
  useEffect(() => {
    if (!speakersActivated || !nowPlaying || isPaused) return;

    const tickMs = 500;
    const stepMs = fastPreview ? 12_000 : tickMs;

    const timer = window.setInterval(() => {
      setPositionMs((prev) => {
        const next = prev + stepMs;
        if (next >= nowPlaying.durationMs) {
          if (endedReportedForRef.current !== nowPlaying.id) {
            endedReportedForRef.current = nowPlaying.id;
            sendEvent({
              type: 'HOST_PLAYER_STATE',
              payload: {
                state: 'ENDED',
                spotifyTrackId: nowPlaying.spotifyTrackId,
                positionMs: nowPlaying.durationMs,
                durationMs: nowPlaying.durationMs,
              },
            });
          }
          return nowPlaying.durationMs;
        }
        return next;
      });
    }, tickMs);

    return () => window.clearInterval(timer);
  }, [speakersActivated, nowPlaying, isPaused, fastPreview, sendEvent]);

  const handleActivateSpeakers = async () => {
    const audio = simAudioRef.current ?? new SimulatedVenueAudio();
    simAudioRef.current = audio;
    audio.setVolume(volume);
    audio.setMuted(muted);
    audio.setStyleOverride(styleOverride);
    audio.setCrossfadeEnabled(crossfadeEnabled);
    audio.setRoomWarmthEnabled(roomWarmthEnabled);
    audio.unlock();

    if (engineMode === 'spotify' && spotifyStatus?.connected) {
      try {
        setSpotifyReadyMsg('Initializing Spotify Web Playback SDK…');
        await loadSpotifyWebPlaybackSdk();
        const player = new window.Spotify!.Player({
          name: `WePlay Host — ${venueName}`,
          volume,
          getOAuthToken: (cb) => {
            void fetch('/api/spotify/token', { credentials: 'include' })
              .then((r) => (r.ok ? r.json() : null))
              .then((tok: { accessToken?: string } | null) => {
                if (tok?.accessToken) cb(tok.accessToken);
              });
          },
        });
        player.addListener('ready', (payload) => {
          const id = typeof payload.device_id === 'string' ? payload.device_id : null;
          setSpotifyDeviceId(id);
          setSpotifyReadyMsg(id ? `Spotify Connect ready (${id.slice(0, 8)}…)` : 'Spotify Connect ready');
        });
        player.addListener('authentication_error', () => {
          setSpotifyReadyMsg('Spotify auth failed — switched to Simulated Venue Audio.');
          setEngineMode('simulated');
        });
        player.addListener('account_error', () => {
          setSpotifyReadyMsg('Spotify Premium required — switched to Simulated Venue Audio.');
          setEngineMode('simulated');
        });
        await player.connect();
        spotifyPlayerRef.current = player;
      } catch {
        setSpotifyReadyMsg('Spotify SDK unavailable here — running Simulated Venue Audio.');
        setEngineMode('simulated');
      }
    }

    setSpeakersActivated(true);
    setIsPaused(false);

    // If the queue is currently empty, immediately request House Auto-Fallback so the room never stays silent
    if (!nowPlaying) {
      const res = await fetch(`/api/admin/venues/${encodeURIComponent(venueSlug)}/command`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'WePlay',
        },
        body: JSON.stringify({ command: 'START_FALLBACK' }),
      });
      if (res.ok) {
        setInfoToast('Speakers activated — playing curated House Fallback.');
      }
    } else {
      const prof = audio.playTrack(buildTrackHint(nowPlaying), {
        positionMs,
        isPriority: nowPlaying.tier === 'PRIORITY',
        crossfade: crossfadeEnabled,
      });
      setActiveAudioProfile(prof);
      sendEvent({
        type: 'HOST_PLAYER_STATE',
        payload: {
          state: 'PLAYING',
          spotifyTrackId: nowPlaying.spotifyTrackId,
          positionMs,
          durationMs: nowPlaying.durationMs,
        },
      });
    }
  };

  const handleTogglePause = () => {
    if (!nowPlaying) return;
    const nextPaused = !isPaused;
    setIsPaused(nextPaused);
    if (nextPaused) {
      simAudioRef.current?.pause();
      void spotifyPlayerRef.current?.pause().catch(() => {});
    } else {
      if (engineMode === 'simulated') {
        if (simAudioRef.current?.getActiveProfile()) {
          simAudioRef.current.resume();
        } else {
          const prof = simAudioRef.current?.playTrack(buildTrackHint(nowPlaying), {
            positionMs,
            crossfade: false,
          });
          if (prof) setActiveAudioProfile(prof);
        }
      } else {
        void spotifyPlayerRef.current?.resume().catch(() => {});
      }
    }
    sendEvent({
      type: 'HOST_PLAYER_STATE',
      payload: {
        state: nextPaused ? 'PAUSED' : 'PLAYING',
        spotifyTrackId: nowPlaying.spotifyTrackId,
        positionMs,
        durationMs: nowPlaying.durationMs,
      },
    });
  };

  const handleSeek = (nextPositionMs: number) => {
    if (!nowPlaying) return;
    const clamped = Math.max(0, Math.min(nowPlaying.durationMs - 500, Math.round(nextPositionMs)));
    setPositionMs(clamped);
    if (engineMode === 'simulated') {
      simAudioRef.current?.seek(clamped);
    } else {
      void spotifyPlayerRef.current?.seek?.(clamped).catch(() => {});
    }
    sendEvent({
      type: 'HOST_PLAYER_STATE',
      payload: {
        state: isPaused ? 'PAUSED' : 'PLAYING',
        spotifyTrackId: nowPlaying.spotifyTrackId,
        positionMs: clamped,
        durationMs: nowPlaying.durationMs,
      },
    });
  };

  const handleStyleOverrideChange = (nextOverride: SoundscapeOverride) => {
    setStyleOverride(nextOverride);
    const updated = simAudioRef.current?.setStyleOverride(nextOverride);
    if (updated) {
      setActiveAudioProfile(updated);
    }
  };

  const handleToggleCrossfade = () => {
    const next = !crossfadeEnabled;
    setCrossfadeEnabled(next);
    simAudioRef.current?.setCrossfadeEnabled(next);
  };

  const handleToggleRoomWarmth = () => {
    const next = !roomWarmthEnabled;
    setRoomWarmthEnabled(next);
    simAudioRef.current?.setRoomWarmthEnabled(next);
  };

  const handleTrackCompleteOrSkip = () => {
    if (!nowPlaying) return;
    endedReportedForRef.current = nowPlaying.id;
    sendEvent({
      type: 'HOST_PLAYER_STATE',
      payload: {
        state: 'ENDED',
        spotifyTrackId: nowPlaying.spotifyTrackId,
        positionMs: nowPlaying.durationMs,
        durationMs: nowPlaying.durationMs,
      },
    });
  };

  const handleStartHouseFallback = async () => {
    const res = await fetch(`/api/admin/venues/${encodeURIComponent(venueSlug)}/command`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WePlay',
      },
      body: JSON.stringify({ command: 'START_FALLBACK' }),
    });
    if (!res.ok) {
      setInfoToast('No eligible tracks available in the active curated playlist.');
    }
  };

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!email.trim() || !password) {
      setAuthError('Enter your venue admin email and password.');
      return;
    }
    const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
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
      setAuthError(body.error?.message ?? 'Sign-in failed.');
      return;
    }
    setPassword('');
    await refreshHostMetadata();
  };

  const progressPct =
    nowPlaying && nowPlaying.durationMs > 0
      ? Math.min(100, Math.round((positionMs / nowPlaying.durationMs) * 100))
      : 0;

  return (
    <div className="min-h-screen bg-[var(--wp-bg-canvas)] text-[var(--wp-text-primary)] transition-colors duration-200">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[var(--wp-border)] bg-[var(--wp-bg-canvas)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-4 py-3.5 sm:px-6">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onNavigateHome();
            }}
            className="inline-flex items-center gap-2.5 font-display text-xl font-extrabold tracking-tight text-[var(--wp-text-primary)] whitespace-nowrap shrink-0"
          >
            <VinylDiscMark size={30} />
            <span>WePlay</span>
          </a>

          <nav
            aria-label="Host navigation"
            className="hidden items-center gap-6 text-sm font-medium text-[var(--wp-text-secondary)] md:flex"
          >
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onNavigateHome();
              }}
              className="inline-flex items-center gap-1.5 transition-colors hover:text-[var(--wp-text-primary)] whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Venue Console</span>
            </a>
            <span className="font-semibold text-[var(--wp-text-primary)] whitespace-nowrap shrink-0">
              Host Player
            </span>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onNavigateHome}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[var(--wp-border-strong)] px-2.5 py-1.5 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 md:hidden cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Console</span>
            </button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 lg:py-10">
        {authLoading ? (
          <section className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-8">
            <p className="text-sm text-[var(--wp-text-secondary)]">Checking venue host credentials…</p>
          </section>
        ) : !authenticated ? (
          <section
            aria-labelledby="host-auth-heading"
            className="mx-auto max-w-lg rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-6 sm:p-8"
          >
            <p className="text-xs font-medium text-[var(--wp-text-secondary)]">
              Venue Speaker Deck · {venueName}
            </p>
            <h1 id="host-auth-heading" className="mt-2 font-display text-2xl font-extrabold text-[var(--wp-text-primary)]">
              Sign in to activate the Host Player
            </h1>
            <p className="mt-2 text-sm text-[var(--wp-text-secondary)]">
              Only authenticated venue staff can bind the counter PC or tablet to the room speakers. Guests never log into Spotify.
            </p>

            <form onSubmit={handleSignIn} className="mt-5 space-y-4">
              <div>
                <label htmlFor="host-email" className="block text-sm font-medium text-[var(--wp-text-primary)]">
                  Admin Email
                </label>
                <input
                  id="host-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full min-h-[44px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3.5 text-sm text-[var(--wp-text-primary)]"
                />
              </div>
              <div>
                <label htmlFor="host-password" className="block text-sm font-medium text-[var(--wp-text-primary)]">
                  {needsSetup ? 'Create Owner Password' : 'Password'}
                </label>
                <input
                  id="host-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter venue password"
                  className="mt-1.5 w-full min-h-[44px] rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-canvas)] px-3.5 text-sm text-[var(--wp-text-primary)]"
                />
              </div>
              {authError ? (
                <p role="alert" className="text-sm font-medium text-[var(--wp-accent)]">
                  {authError}
                </p>
              ) : null}
              <button
                type="submit"
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--wp-accent)] px-5 py-2.5 text-sm font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] cursor-pointer"
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
                <span>{needsSetup ? 'Claim Admin & Connect Host' : 'Sign In & Connect Host'}</span>
              </button>
            </form>
          </section>
        ) : (
          <>
            {/* Host Deck Header & Engine Selector */}
            <section
              aria-labelledby="host-deck-heading"
              className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-6 sm:p-8"
            >
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--wp-border)] pb-5">
                <div>
                  <p className="text-xs font-medium text-[var(--wp-text-secondary)]">
                    {venueName} · Host Audio Deck · {connectionState === 'connected' ? 'Room synced' : `Socket ${connectionState}`}
                  </p>
                  <h1
                    id="host-deck-heading"
                    className="mt-1.5 font-display text-2xl font-extrabold tracking-tight text-[var(--wp-text-primary)] sm:text-3xl"
                  >
                    Venue Speaker Host
                  </h1>
                  <p className="mt-1 text-sm text-[var(--wp-text-secondary)]">
                    Active Vibe: <strong className="text-[var(--wp-text-primary)]">{activePlaylistName}</strong> · Watchdog &amp; House Auto-Fallback enabled
                  </p>
                </div>

                {/* Engine Mode Selector */}
                <div
                  className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl bg-[var(--wp-bg-subtle)] p-1"
                  role="group"
                  aria-label="Playback engine mode"
                >
                  <button
                    type="button"
                    onClick={() => setEngineMode('simulated')}
                    className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      engineMode === 'simulated'
                        ? 'bg-[var(--wp-bg-surface)] text-[var(--wp-text-primary)] shadow-xs'
                        : 'text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)]'
                    }`}
                  >
                    Simulated Audio
                  </button>
                  <button
                    type="button"
                    disabled={!spotifyStatus?.connected}
                    onClick={() => setEngineMode('spotify')}
                    title={
                      spotifyStatus?.connected
                        ? 'Use connected Spotify Premium account'
                        : 'Connect Spotify in Admin Console to enable'
                    }
                    className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer ${
                      engineMode === 'spotify'
                        ? 'bg-[var(--wp-bg-surface)] text-[var(--wp-text-primary)] shadow-xs'
                        : 'text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)]'
                    }`}
                  >
                    Spotify SDK {spotifyStatus?.connected ? '(Linked)' : '(Unlinked)'}
                  </button>
                </div>
              </div>

              {toast ? (
                <div
                  role="status"
                  className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-[var(--wp-positive-bg)] px-4 py-3 text-sm text-[var(--wp-positive-ink)]"
                >
                  <span>{toast.message}</span>
                  <button
                    type="button"
                    onClick={clearToast}
                    className="text-xs font-semibold underline cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}

              {spotifyReadyMsg ? (
                <p className="mt-3 text-xs font-medium text-[var(--wp-info-ink)]">{spotifyReadyMsg}</p>
              ) : null}

              {/* Browser Autoplay Activation Gate */}
              {!speakersActivated ? (
                <div className="mt-6 flex flex-col items-start justify-between gap-5 rounded-xl bg-[var(--wp-bg-canvas)] p-6 sm:flex-row sm:items-center">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[var(--wp-text-primary)]">
                      Ready to route audio to venue speakers
                    </h2>
                    <p className="mt-1 text-sm text-[var(--wp-text-secondary)]">
                      Tap Activate Speakers once to unlock browser playback, sync with the live queue, and start multi-genre Simulated Venue Audio (or Spotify Connect once linked).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleActivateSpeakers()}
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[var(--wp-accent)] px-6 py-3 text-sm font-semibold text-[var(--wp-accent-ink)] transition-colors hover:bg-[var(--wp-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Radio className="h-4 w-4" aria-hidden="true" />
                    <span>Activate Speakers</span>
                  </button>
                </div>
              ) : (
                /* Active Turntable Deck */
                <div className="mt-6 rounded-xl bg-[var(--wp-bg-canvas)] p-5 sm:p-6">
                  {nowPlaying ? (
                    <>
                      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex min-w-0 items-center gap-4">
                          <div
                            aria-hidden="true"
                            className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-accent)]/15"
                          >
                            <Disc3
                              className={`h-8 w-8 text-[var(--wp-accent)] ${isPaused ? '' : 'animate-spin'}`}
                              style={{ animationDuration: '6s' }}
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-[var(--wp-text-secondary)]">
                              {nowPlaying.tier === 'FALLBACK'
                                ? 'House Auto-Fallback'
                                : nowPlaying.tier === 'PRIORITY'
                                  ? `Priority · Table ${nowPlaying.tableCode} · ${formatPaiseToRupees(nowPlaying.bidPaise)}`
                                  : `Standard Queue · Table ${nowPlaying.tableCode}`}
                              <span aria-hidden="true"> · </span>
                              {isCrossfading
                                ? 'Crossfading…'
                                : isPaused
                                  ? 'Paused'
                                  : engineMode === 'spotify'
                                    ? 'Spotify Connect'
                                    : activeAudioProfile
                                      ? `${activeAudioProfile.preset.label} · ${activeAudioProfile.bpm} BPM`
                                      : 'Simulated Audio'}
                            </p>
                            <h2 className="mt-0.5 truncate font-display text-2xl font-extrabold text-[var(--wp-text-primary)]">
                              {nowPlaying.title}
                            </h2>
                            <p className="truncate text-sm text-[var(--wp-text-secondary)]">{nowPlaying.artist}</p>
                          </div>
                        </div>

                        {/* Live Audio-Reactive 12-Bar Spectrum Visualizer */}
                        <div className="flex h-10 items-end gap-1 shrink-0" aria-hidden="true">
                          {Array.from({ length: SPECTRUM_BAR_COUNT }, (_, i) => (
                            <span
                              key={i}
                              ref={(el) => {
                                barRefs.current[i] = el;
                              }}
                              className="w-1.5 rounded-full bg-[var(--wp-ticker)] will-change-transform"
                              style={{
                                height: '100%',
                                transform: 'scaleY(0.18)',
                                transformOrigin: 'bottom',
                              }}
                            />
                          ))}
                        </div>
                      </div>

                      {/* Interactive Scrubbable Seek Bar */}
                      <div className="mt-5">
                        <div className="relative flex h-5 items-center">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--wp-border)]">
                            <div
                              className="h-full bg-[var(--wp-accent)] transition-[width] duration-150"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                          <label htmlFor="host-seek" className="sr-only">
                            Seek track position
                          </label>
                          <input
                            id="host-seek"
                            type="range"
                            min={0}
                            max={Math.max(1000, nowPlaying.durationMs)}
                            step={1000}
                            value={Math.min(positionMs, nowPlaying.durationMs)}
                            onChange={(e) => handleSeek(Number(e.target.value))}
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                          />
                        </div>
                        <div className="mt-1 flex items-center justify-between font-mono text-xs tabular-nums text-[var(--wp-text-secondary)]">
                          <span>{formatClockMs(positionMs)}</span>
                          <span>{formatClockMs(nowPlaying.durationMs)}</span>
                        </div>
                      </div>

                      {/* Transport & Volume Controls */}
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--wp-border)] pt-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleTogglePause}
                            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wp-accent)] px-4 py-2 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {isPaused ? (
                              <Play className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Pause className="h-4 w-4" aria-hidden="true" />
                            )}
                            <span>{isPaused ? 'Resume' : 'Pause'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleTrackCompleteOrSkip}
                            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--wp-text-primary)] hover:bg-[var(--wp-bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <SkipForward className="h-4 w-4" aria-hidden="true" />
                            <span>Finish &amp; Next</span>
                          </button>

                          {engineMode === 'simulated' ? (
                            <button
                              type="button"
                              onClick={() => setFastPreview((f) => !f)}
                              aria-pressed={fastPreview}
                              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                fastPreview
                                  ? 'border-[var(--wp-ticker)] bg-[var(--wp-ticker)]/15 text-[var(--wp-ticker)]'
                                  : 'border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-primary)]'
                              }`}
                            >
                              <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{fastPreview ? '24x Demo Speed' : '1x Real Time'}</span>
                            </button>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              const nextMuted = !muted;
                              setMuted(nextMuted);
                              simAudioRef.current?.setMuted(nextMuted);
                            }}
                            aria-label={muted ? 'Unmute host audio' : 'Mute host audio'}
                            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] text-[var(--wp-text-primary)] cursor-pointer"
                          >
                            {muted ? (
                              <VolumeX className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Volume2 className="h-4 w-4" aria-hidden="true" />
                            )}
                          </button>
                          <label htmlFor="host-volume" className="sr-only">
                            Host output volume
                          </label>
                          <input
                            id="host-volume"
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={volume}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              setVolume(v);
                              simAudioRef.current?.setVolume(v);
                              void spotifyPlayerRef.current?.setVolume(v).catch(() => {});
                            }}
                            className="w-24 accent-[var(--wp-accent)] cursor-pointer"
                          />
                        </div>
                      </div>

                      {/* Simulated Audio Studio Soundscape & Mix Controls */}
                      {engineMode === 'simulated' ? (
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--wp-border)] pt-4 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--wp-text-secondary)]">
                              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Soundscape:</span>
                            </span>
                            <label htmlFor="host-soundscape" className="sr-only">
                              Simulated audio soundscape profile
                            </label>
                            <select
                              id="host-soundscape"
                              value={styleOverride}
                              onChange={(e) => handleStyleOverrideChange(e.target.value as SoundscapeOverride)}
                              className="min-h-[36px] rounded-lg border border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] px-2.5 text-xs font-semibold text-[var(--wp-text-primary)] cursor-pointer"
                            >
                              <option value="auto">
                                Auto ({activeAudioProfile ? activeAudioProfile.preset.shortLabel : 'Matches Track'})
                              </option>
                              {ALL_SOUNDSCAPE_IDS.map((id) => (
                                <option key={id} value={id}>
                                  {SOUNDSCAPE_PRESETS[id].label}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={handleToggleCrossfade}
                              aria-pressed={crossfadeEnabled}
                              className={`inline-flex min-h-[36px] items-center rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                crossfadeEnabled
                                  ? 'border-[var(--wp-positive)]/40 bg-[var(--wp-positive-bg)] text-[var(--wp-positive-ink)]'
                                  : 'border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] text-[var(--wp-text-secondary)]'
                              }`}
                            >
                              Crossfade: {crossfadeEnabled ? 'On' : 'Off'}
                            </button>
                            <button
                              type="button"
                              onClick={handleToggleRoomWarmth}
                              aria-pressed={roomWarmthEnabled}
                              className={`inline-flex min-h-[36px] items-center rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                roomWarmthEnabled
                                  ? 'border-[var(--wp-positive)]/40 bg-[var(--wp-positive-bg)] text-[var(--wp-positive-ink)]'
                                  : 'border-[var(--wp-border-strong)] bg-[var(--wp-bg-surface)] text-[var(--wp-text-secondary)]'
                              }`}
                            >
                              Room Warmth: {roomWarmthEnabled ? 'On' : 'Off'}
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-4 py-4">
                      <div>
                        <p className="font-semibold text-[var(--wp-text-primary)]">No track currently active</p>
                        <p className="mt-0.5 text-sm text-[var(--wp-text-secondary)]">
                          Start House Auto-Fallback from the active curated playlist or wait for a guest to queue a track.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleStartHouseFallback()}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wp-accent)] px-4 py-2 text-xs font-semibold text-[var(--wp-accent-ink)] hover:bg-[var(--wp-accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                        <span>Start House Fallback</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Up Next Queue Mirror for Counter Staff */}
            <section
              aria-labelledby="host-upnext-heading"
              className="rounded-2xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-6"
            >
              <div className="flex items-center justify-between gap-3 border-b border-[var(--wp-border)] pb-4">
                <div>
                  <h2 id="host-upnext-heading" className="text-lg font-bold text-[var(--wp-text-primary)]">
                    Up Next on Speakers ({queue.length})
                  </h2>
                  <p className="text-xs text-[var(--wp-text-secondary)]">
                    When this queue drains, the room automatically pulls the next unplayed track from {activePlaylistName}.
                  </p>
                </div>
                <Waves className="h-5 w-5 text-[var(--wp-text-secondary)]" aria-hidden="true" />
              </div>

              {queue.length === 0 ? (
                <p className="mt-4 text-sm text-[var(--wp-text-secondary)]">
                  Guest queue is currently empty — House Auto-Fallback will keep the room playing seamlessly.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-[var(--wp-border)]">
                  {queue.map((item, idx) => (
                    <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="w-6 shrink-0 text-right font-mono text-xs tabular-nums text-[var(--wp-text-secondary)]">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[var(--wp-text-primary)]">{item.title}</p>
                          <p className="truncate text-xs text-[var(--wp-text-secondary)]">
                            {item.artist} · Table {item.tableCode} ·{' '}
                            {item.tier === 'PRIORITY' ? `Priority ${formatPaiseToRupees(item.bidPaise)}` : 'Standard'}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-xs tabular-nums text-[var(--wp-text-secondary)] shrink-0">
                        {formatClockMs(item.durationMs)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
