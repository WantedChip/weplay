import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { PromoBanner, Track, VenueSummary } from '../shared/types';

export interface CachedVenueCatalog {
  venueSlug: string;
  playlistId: string | null;
  playlistName: string;
  version: string;
  tracks: Track[];
  cachedAt: number;
}

export interface VenueBootstrapData {
  venue: VenueSummary;
  activePlaylist: {
    id: string;
    name: string;
    trackCount: number;
    version: string;
  } | null;
  promos: PromoBanner[];
  ticker: {
    currentPricePaise: number;
    floorPaise: number;
    ceilingPaise: number;
    crashUntil: number | null;
  };
}

interface WePlayCatalogDB extends DBSchema {
  catalogs: {
    key: string;
    value: CachedVenueCatalog;
  };
}

const DB_NAME = 'weplay-catalog';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<WePlayCatalogDB>> | null = null;

function getDb(): Promise<IDBPDatabase<WePlayCatalogDB>> | null {
  if (typeof indexedDB === 'undefined') {
    return null;
  }
  if (!dbPromise) {
    dbPromise = openDB<WePlayCatalogDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('catalogs')) {
          db.createObjectStore('catalogs', { keyPath: 'venueSlug' });
        }
      },
    });
  }
  return dbPromise;
}

export async function loadCachedCatalog(venueSlug: string): Promise<CachedVenueCatalog | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    const row = await db.get('catalogs', venueSlug);
    return row ?? null;
  } catch {
    return null;
  }
}

export async function saveCachedCatalog(entry: CachedVenueCatalog): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db.put('catalogs', entry);
  } catch {
    // Ignore storage quota or private-mode IDB errors gracefully
  }
}

export interface SyncedCatalogResult {
  bootstrap: VenueBootstrapData | null;
  playlistName: string;
  playlistVersion: string | null;
  tracks: Track[];
  source: 'network' | 'cache';
}

export async function syncVenueCatalog(
  venueSlug: string,
  opts?: { forceRefresh?: boolean }
): Promise<SyncedCatalogResult> {
  const cached = await loadCachedCatalog(venueSlug);

  try {
    const bootRes = await fetch(`/api/venues/${encodeURIComponent(venueSlug)}/bootstrap`);
    if (!bootRes.ok) {
      throw new Error(`Bootstrap HTTP ${bootRes.status}`);
    }
    const bootstrap = (await bootRes.json()) as VenueBootstrapData;
    const remoteVersion = bootstrap.activePlaylist?.version ?? 'none';

    if (
      !opts?.forceRefresh &&
      cached &&
      cached.version === remoteVersion &&
      cached.tracks.length > 0
    ) {
      return {
        bootstrap,
        playlistName: cached.playlistName || bootstrap.activePlaylist?.name || 'Active Playlist',
        playlistVersion: cached.version,
        tracks: cached.tracks,
        source: 'cache',
      };
    }

    const catRes = await fetch(`/api/venues/${encodeURIComponent(venueSlug)}/catalog`);
    if (!catRes.ok) {
      throw new Error(`Catalog HTTP ${catRes.status}`);
    }
    const cat = (await catRes.json()) as {
      playlistId: string | null;
      name: string;
      version: string;
      tracks: Track[];
    };

    const nextEntry: CachedVenueCatalog = {
      venueSlug,
      playlistId: cat.playlistId ?? bootstrap.activePlaylist?.id ?? null,
      playlistName: cat.name ?? bootstrap.activePlaylist?.name ?? 'Active Playlist',
      version: cat.version ?? remoteVersion,
      tracks: cat.tracks ?? [],
      cachedAt: Date.now(),
    };

    await saveCachedCatalog(nextEntry);

    return {
      bootstrap,
      playlistName: nextEntry.playlistName,
      playlistVersion: nextEntry.version,
      tracks: nextEntry.tracks,
      source: 'network',
    };
  } catch {
    if (cached) {
      return {
        bootstrap: null,
        playlistName: cached.playlistName,
        playlistVersion: cached.version,
        tracks: cached.tracks,
        source: 'cache',
      };
    }
    return {
      bootstrap: null,
      playlistName: 'Active Playlist',
      playlistVersion: null,
      tracks: [],
      source: 'cache',
    };
  }
}
