# WePlay — The Social Jukebox

QR-activated venue jukebox with Music Stock Exchange dynamic pricing, Aux Wars bidding, live table billing, Spotify Host playback (with a built-in procedural Web Audio fallback), and big-screen TV sync.

## Prerequisites

- Node.js (v20+ recommended)
- npm

## Getting Started

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure any optional environment variables (`APP_URL`, `WEPLAY_ADMIN_PASSWORD`, `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY`).
3. Start the development server:
   ```bash
   npm run dev
   ```

## Scripts

- `npm run dev` — Run Express + Vite middleware + WebSocket server via `tsx`
- `npm run build` — Build client assets with Vite into `dist/`
- `npm start` — Serve production build (`NODE_ENV=production`)
- `npm run lint` — Typecheck with `tsc --noEmit`
- `npm test` — Run all unit and integration test suites

## Key Routes

- `/` — Venue overview (`the-brew-room`)
- `/:venueSlug/t/:tableCode` — Guest table session & queue bidding
- `/admin/:venueSlug` — Venue admin console
- `/host/:venueSlug` — Host audio player (Spotify Web Playback SDK + procedural Web Audio engine)
- `/tv/:venueSlug` (or `/screen/:venueSlug`) — Big-screen TV display & spectrum visualizer
- `/demo` — Interactive Rush Hour sandbox showcase
