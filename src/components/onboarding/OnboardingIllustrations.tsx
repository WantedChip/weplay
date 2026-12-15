import { Coffee } from 'lucide-react';

export function SocialJukeboxIllustration() {
  return (
    <div className="relative flex h-52 w-52 items-center justify-center sm:h-56 sm:w-56">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-4 rounded-full bg-[var(--wp-accent)]/15 blur-2xl"
      />
      <img
        src="/images/onboarding-jukebox.png"
        alt=""
        width={512}
        height={512}
        loading="eager"
        decoding="async"
        className="relative h-full w-full object-contain drop-shadow-md select-none"
      />
    </div>
  );
}

export function DynamicMarketIllustration() {
  return (
    <div className="relative flex h-52 w-56 items-center justify-center sm:h-56 sm:w-60">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-5 rounded-3xl bg-[var(--wp-ticker)]/15 blur-2xl"
      />
      <img
        src="/images/onboarding-market.png"
        alt=""
        width={512}
        height={512}
        loading="eager"
        decoding="async"
        className="relative h-full w-full object-contain drop-shadow-md select-none"
      />
    </div>
  );
}

export function CafesBarsIllustration() {
  return (
    <div className="relative flex h-52 w-56 items-center justify-center sm:h-56 sm:w-60">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-6 rounded-full bg-[var(--wp-accent)]/15 blur-2xl"
      />
      <img
        src="/images/onboarding-cheers.png"
        alt=""
        width={512}
        height={512}
        loading="eager"
        decoding="async"
        className="relative h-full w-full object-contain drop-shadow-md select-none"
      />
    </div>
  );
}

interface VenueBannerArtProps {
  venueName: string;
  venueCity: string;
  tableCode?: string;
}

export function VenueBannerArt({ venueName, venueCity, tableCode }: VenueBannerArtProps) {
  return (
    <div className="relative h-44 w-full overflow-hidden rounded-2xl border border-[var(--wp-border)] bg-[#231B15] shadow-sm sm:h-48">
      <img
        src="/images/venue-brew-room.jpg"
        alt={`${venueName} interior`}
        width={1280}
        height={720}
        loading="eager"
        decoding="async"
        className="h-full w-full object-cover object-center select-none"
      />

      {/* Gradient scrim for high-contrast overlay text */}
      <div
        className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/15"
        aria-hidden="true"
      />

      {tableCode ? (
        <span className="absolute top-3 right-3 rounded-full border border-white/25 bg-black/55 px-3 py-1 font-mono text-xs font-semibold text-white backdrop-blur-xs">
          Table {tableCode}
        </span>
      ) : null}

      <div className="absolute inset-x-0 bottom-0 flex items-center gap-3.5 p-4 sm:p-5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-black/45 text-white backdrop-blur-xs">
          <Coffee className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="truncate font-display text-lg font-extrabold tracking-tight text-white sm:text-xl">
            {venueName}
          </p>
          <p className="truncate text-xs font-medium text-white/85 sm:text-sm">
            {venueCity}
          </p>
        </div>
      </div>
    </div>
  );
}
