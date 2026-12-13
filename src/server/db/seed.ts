import type Database from 'better-sqlite3';
import type { Track } from '../../shared/types';
import { hashPassword } from '../auth/crypto';

export const DEMO_VENUE_ID = 'venue_the_brew_room';
export const DEMO_VENUE_SLUG = 'the-brew-room';
export const DEMO_ADMIN_ID = 'admin_brew_owner';
export const DEMO_ADMIN_EMAIL = 'admin@thebrewroom.in';
export const DEMO_PLAYLIST_CHILL_ID = 'pl_brew_indie_chill';
export const DEMO_PLAYLIST_NIGHT_ID = 'pl_brew_friday_rush';

export const SANDBOX_VENUE_ID = 'venue_demo_sandbox';
export const SANDBOX_VENUE_SLUG = 'demo-lounge';
export const SANDBOX_PLAYLIST_ID = 'pl_demo_rush_hour';

export const SEED_TRACKS_CHILL: Track[] = [
  { spotifyTrackId: 'trk_01', title: 'Kasoor', artist: 'Prateek Kuhad', artistId: 'art_pk', album: 'Kasoor', albumArtUrl: '', accentHue: '#E94F37', durationMs: 198000, explicit: false, bpm: 108, vibeTag: 'Indie Acoustic' },
  { spotifyTrackId: 'trk_02', title: 'Choo Lo', artist: 'The Local Train', artistId: 'art_tlt', album: 'Aalas Ka Pedh', albumArtUrl: '', accentHue: '#6D9DC5', durationMs: 234000, explicit: false, bpm: 118, vibeTag: 'Hindi Rock' },
  { spotifyTrackId: 'trk_03', title: 'Kho Gaye Hum Kahan', artist: 'Jasleen Royal, Prateek Kuhad', artistId: 'art_jr', album: 'Baar Baar Dekho', albumArtUrl: '', accentHue: '#87C38F', durationMs: 213000, explicit: false, bpm: 96, vibeTag: 'Café Chill' },
  { spotifyTrackId: 'trk_04', title: 'Baarishein', artist: 'Anuv Jain', artistId: 'art_aj', album: 'Baarishein', albumArtUrl: '', accentHue: '#068D9D', durationMs: 207000, explicit: false, bpm: 92, vibeTag: 'Indie Acoustic' },
  { spotifyTrackId: 'trk_05', title: 'Udd Gaye', artist: 'Ritviz', artistId: 'art_rv', album: 'Udd Gaye', albumArtUrl: '', accentHue: '#B26E63', durationMs: 181000, explicit: false, bpm: 124, vibeTag: 'Indietronica' },
  { spotifyTrackId: 'trk_06', title: 'Alag Aasmaan', artist: 'Anuv Jain', artistId: 'art_aj', album: 'Alag Aasmaan', albumArtUrl: '', accentHue: '#6D9DC5', durationMs: 212000, explicit: false, bpm: 98, vibeTag: 'Indie Acoustic' },
  { spotifyTrackId: 'trk_07', title: 'cold/mess', artist: 'Prateek Kuhad', artistId: 'art_pk', album: 'cold/mess', albumArtUrl: '', accentHue: '#E94F37', durationMs: 256000, explicit: false, bpm: 88, vibeTag: 'Indie Acoustic' },
  { spotifyTrackId: 'trk_08', title: 'Sage', artist: 'Ritviz', artistId: 'art_rv', album: 'Ved', albumArtUrl: '', accentHue: '#87C38F', durationMs: 242000, explicit: false, bpm: 112, vibeTag: 'Indietronica' },
  { spotifyTrackId: 'trk_09', title: 'Shaam', artist: 'Amit Trivedi, Nikhil D’Souza', artistId: 'art_at', album: 'Aisha', albumArtUrl: '', accentHue: '#B26E63', durationMs: 279000, explicit: false, bpm: 102, vibeTag: 'Acoustic Lounge' },
  { spotifyTrackId: 'trk_10', title: 'Ilahi', artist: 'Pritam, Arijit Singh', artistId: 'art_pr', album: 'Yeh Jawaani Hai Deewani', albumArtUrl: '', accentHue: '#068D9D', durationMs: 229000, explicit: false, bpm: 120, vibeTag: 'Roadtrip Pop' },
  { spotifyTrackId: 'trk_11', title: 'Riha', artist: 'Anuv Jain', artistId: 'art_aj', album: 'Riha', albumArtUrl: '', accentHue: '#6D9DC5', durationMs: 288000, explicit: false, bpm: 85, vibeTag: 'Indie Acoustic' },
  { spotifyTrackId: 'trk_12', title: 'Liggi', artist: 'Ritviz', artistId: 'art_rv', album: 'Dev', albumArtUrl: '', accentHue: '#E94F37', durationMs: 182000, explicit: false, bpm: 126, vibeTag: 'Indietronica' },
  { spotifyTrackId: 'trk_13', title: 'Aaoge Tum Kabhi', artist: 'The Local Train', artistId: 'art_tlt', album: 'Aalas Ka Pedh', albumArtUrl: '', accentHue: '#87C38F', durationMs: 313000, explicit: false, bpm: 110, vibeTag: 'Hindi Rock' },
  { spotifyTrackId: 'trk_14', title: 'Khaabon Ke Parinday', artist: 'Alyssa Mendonsa, Mohit Chauhan', artistId: 'art_mc', album: 'Zindagi Na Milegi Dobara', albumArtUrl: '', accentHue: '#068D9D', durationMs: 253000, explicit: false, bpm: 116, vibeTag: 'Acoustic Lounge' },
  { spotifyTrackId: 'trk_15', title: 'Gul', artist: 'Anuv Jain', artistId: 'art_aj', album: 'Gul', albumArtUrl: '', accentHue: '#B26E63', durationMs: 217000, explicit: false, bpm: 94, vibeTag: 'Indie Acoustic' },
  { spotifyTrackId: 'trk_16', title: 'Iktara', artist: 'Amit Trivedi, Kavita Seth', artistId: 'art_at', album: 'Wake Up Sid', albumArtUrl: '', accentHue: '#6D9DC5', durationMs: 253000, explicit: false, bpm: 90, vibeTag: 'Café Chill' },
  { spotifyTrackId: 'trk_17', title: 'Tera Zikr', artist: 'Darshan Raval', artistId: 'art_dr', album: 'Tera Zikr', albumArtUrl: '', accentHue: '#E94F37', durationMs: 208000, explicit: false, bpm: 100, vibeTag: 'Pop Ballad' },
  { spotifyTrackId: 'trk_18', title: 'Tu Kisi Rail Si', artist: 'Swanand Kirkire', artistId: 'art_sk', album: 'Masaan', albumArtUrl: '', accentHue: '#87C38F', durationMs: 221000, explicit: false, bpm: 105, vibeTag: 'Indie Folk' },
  { spotifyTrackId: 'trk_19', title: 'Dil Mere', artist: 'The Local Train', artistId: 'art_tlt', album: 'Aalas Ka Pedh', albumArtUrl: '', accentHue: '#068D9D', durationMs: 211000, explicit: false, bpm: 115, vibeTag: 'Hindi Rock' },
  { spotifyTrackId: 'trk_20', title: 'Waqt Ki Baatein', artist: 'Dream Note', artistId: 'art_dn', album: 'Waqt Ki Baatein', albumArtUrl: '', accentHue: '#B26E63', durationMs: 244000, explicit: false, bpm: 96, vibeTag: 'Indie Acoustic' },
  { spotifyTrackId: 'trk_21', title: 'Heat Waves', artist: 'Glass Animals', artistId: 'art_ga', album: 'Dreamland', albumArtUrl: '', accentHue: '#E94F37', durationMs: 238000, explicit: false, bpm: 81, vibeTag: 'Alt Pop' },
  { spotifyTrackId: 'trk_22', title: 'Electric Feel', artist: 'MGMT', artistId: 'art_mgmt', album: 'Oracular Spectacular', albumArtUrl: '', accentHue: '#068D9D', durationMs: 229000, explicit: false, bpm: 103, vibeTag: 'Indie Synth' },
  { spotifyTrackId: 'trk_23', title: 'Redbone', artist: 'Childish Gambino', artistId: 'art_cg', album: 'Awaken, My Love!', albumArtUrl: '', accentHue: '#B26E63', durationMs: 326000, explicit: true, bpm: 80, vibeTag: 'Neo Soul' },
  { spotifyTrackId: 'trk_24', title: 'Sunset Lover', artist: 'Petit Biscuit', artistId: 'art_pb', album: 'Petit Biscuit', albumArtUrl: '', accentHue: '#87C38F', durationMs: 237000, explicit: false, bpm: 91, vibeTag: 'Chill Electronic' },
  { spotifyTrackId: 'trk_25', title: 'Tadow', artist: 'Masego, FKJ', artistId: 'art_mf', album: 'Lady Lady', albumArtUrl: '', accentHue: '#6D9DC5', durationMs: 301000, explicit: false, bpm: 122, vibeTag: 'Nu Jazz' },
  { spotifyTrackId: 'trk_26', title: 'Levitating', artist: 'Dua Lipa', artistId: 'art_dl', album: 'Future Nostalgia', albumArtUrl: '', accentHue: '#E94F37', durationMs: 203000, explicit: false, bpm: 103, vibeTag: 'Nu Disco' },
  { spotifyTrackId: 'trk_27', title: 'Blinding Lights', artist: 'The Weeknd', artistId: 'art_tw', album: 'After Hours', albumArtUrl: '', accentHue: '#068D9D', durationMs: 200000, explicit: false, bpm: 171, vibeTag: 'Synth Pop' },
  { spotifyTrackId: 'trk_28', title: 'Badtameez Dil', artist: 'Pritam, Benny Dayal', artistId: 'art_pr', album: 'Yeh Jawaani Hai Deewani', albumArtUrl: '', accentHue: '#B26E63', durationMs: 252000, explicit: false, bpm: 136, vibeTag: 'Restobar Anthems' },
  { spotifyTrackId: 'trk_29', title: 'Kala Chashma', artist: 'Prem & Hardeep, Badshah', artistId: 'art_bd', album: 'Baar Baar Dekho', albumArtUrl: '', accentHue: '#87C38F', durationMs: 187000, explicit: false, bpm: 124, vibeTag: 'Restobar Anthems' },
  { spotifyTrackId: 'trk_30', title: 'Brown Munde', artist: 'AP Dhillon, Gurinder Gill', artistId: 'art_ap', album: 'Brown Munde', albumArtUrl: '', accentHue: '#6D9DC5', durationMs: 254000, explicit: false, bpm: 97, vibeTag: 'Punjabi Club' },
];

export const SEED_TRACKS_NIGHT: Track[] = SEED_TRACKS_CHILL.slice(18).concat(SEED_TRACKS_CHILL.slice(0, 6));

export function seedGlobalDatabase(db: Database.Database): void {
  const now = Date.now();
  const configuredAdminPassword = process.env.WEPLAY_ADMIN_PASSWORD?.trim();
  const initialPasswordHash = configuredAdminPassword ? hashPassword(configuredAdminPassword) : null;

  const seedTx = db.transaction(() => {
    db.prepare(
      `INSERT OR IGNORE INTO venues (id, slug, name, city, timezone, is_demo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(DEMO_VENUE_ID, DEMO_VENUE_SLUG, 'The Brew Room', 'Andheri, Mumbai', 'Asia/Kolkata', 1, now);

    db.prepare(
      `INSERT OR IGNORE INTO admins (id, venue_id, email, password_hash, role, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(DEMO_ADMIN_ID, DEMO_VENUE_ID, DEMO_ADMIN_EMAIL, initialPasswordHash, 'OWNER', now);

    // If WEPLAY_ADMIN_PASSWORD is set via environment secret, keep hash synchronized
    if (initialPasswordHash) {
      db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(initialPasswordHash, DEMO_ADMIN_ID);
    }

    db.prepare(
      `INSERT OR IGNORE INTO curated_playlists
       (id, venue_id, spotify_playlist_id, name, track_count, tracks_json, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      DEMO_PLAYLIST_CHILL_ID,
      DEMO_VENUE_ID,
      'spotify:playlist:brew_afternoon_indie',
      'Afternoon Indie & Acoustic',
      SEED_TRACKS_CHILL.length,
      JSON.stringify(SEED_TRACKS_CHILL),
      now
    );

    db.prepare(
      `INSERT OR IGNORE INTO curated_playlists
       (id, venue_id, spotify_playlist_id, name, track_count, tracks_json, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      DEMO_PLAYLIST_NIGHT_ID,
      DEMO_VENUE_ID,
      'spotify:playlist:brew_friday_restobar',
      'Friday Night Restobar',
      SEED_TRACKS_NIGHT.length,
      JSON.stringify(SEED_TRACKS_NIGHT),
      now
    );

    db.prepare(
      `INSERT OR IGNORE INTO playlist_schedules
       (id, venue_id, playlist_id, day_mask, start_minute, end_minute, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    ).run('sched_afternoon', DEMO_VENUE_ID, DEMO_PLAYLIST_CHILL_ID, 127, 12 * 60, 19 * 60);

    db.prepare(
      `INSERT OR IGNORE INTO playlist_schedules
       (id, venue_id, playlist_id, day_mask, start_minute, end_minute, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    ).run('sched_evening', DEMO_VENUE_ID, DEMO_PLAYLIST_NIGHT_ID, 127, 19 * 60, 23 * 60 + 59);

    db.prepare(
      `INSERT OR IGNORE INTO promo_banners
       (id, venue_id, title, subtitle, badge_text, expires_at, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    ).run(
      'promo_happy_hour',
      DEMO_VENUE_ID,
      'Happy Hour · 2-for-1 Craft Brews',
      'Order directly from your server before 8:00 PM',
      'Happy Hour',
      null
    );

    // Isolated Portfolio Sandbox Venue (/demo) — never collides with the-brew-room
    db.prepare(
      `INSERT OR IGNORE INTO venues (id, slug, name, city, timezone, is_demo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      SANDBOX_VENUE_ID,
      SANDBOX_VENUE_SLUG,
      'The Brew Room · Live Sandbox',
      'Indiranagar, Bengaluru',
      'Asia/Kolkata',
      1,
      now
    );

    db.prepare(
      `INSERT OR IGNORE INTO curated_playlists
       (id, venue_id, spotify_playlist_id, name, track_count, tracks_json, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      SANDBOX_PLAYLIST_ID,
      SANDBOX_VENUE_ID,
      'spotify:playlist:weplay_demo_rush',
      'Friday Rush Hour Mix',
      SEED_TRACKS_CHILL.length,
      JSON.stringify(SEED_TRACKS_CHILL),
      now
    );

    db.prepare(
      `INSERT OR IGNORE INTO promo_banners
       (id, venue_id, title, subtitle, badge_text, expires_at, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    ).run(
      'promo_demo_rush',
      SANDBOX_VENUE_ID,
      'Friday Rush Hour · Live Aux Wars Sandbox',
      'Toggle Rush Hour bots or trigger a Market Crash across all 3 synced screens',
      'Live Demo',
      null
    );
  });

  seedTx();
}
