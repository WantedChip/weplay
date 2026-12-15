import { useId } from 'react';
import { Coffee } from 'lucide-react';

export function SocialJukeboxIllustration() {
  const id = useId();
  const glowId = `vinyl-glow-${id}`;

  return (
    <svg
      viewBox="0 0 280 220"
      className="h-48 w-full max-w-[270px] select-none sm:h-52"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--wp-accent)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--wp-accent)" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Ambient warm backdrop */}
      <circle cx="140" cy="115" r="95" fill={`url(#${glowId})`} />

      {/* Hand-drawn sketch accents around the vinyl */}
      <path
        d="M48 74 L62 46 L76 58 L92 38 L86 64 L54 78 Z"
        stroke="var(--wp-accent)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M196 34 L214 54 L224 38 L234 58 L244 40 L236 72 L198 62 Z"
        stroke="var(--wp-accent)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M226 106 L252 102 L238 122 L254 134 L230 144 L236 164 L214 156"
        stroke="var(--wp-accent)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Vinyl Disc */}
      <circle cx="140" cy="118" r="72" fill="#232527" />
      {/* Terracotta partial outer ring matching illustration */}
      <circle
        cx="140"
        cy="118"
        r="72"
        stroke="var(--wp-accent)"
        strokeWidth="5"
        strokeDasharray="340 120"
        strokeDashoffset="-45"
        strokeLinecap="round"
      />
      {/* Vinyl grooves */}
      <circle cx="140" cy="118" r="61" stroke="rgba(246, 247, 235, 0.16)" strokeWidth="1.2" />
      <circle cx="140" cy="118" r="52" stroke="rgba(246, 247, 235, 0.12)" strokeWidth="1.2" />
      <circle cx="140" cy="118" r="43" stroke="rgba(246, 247, 235, 0.16)" strokeWidth="1.2" />
      <circle cx="140" cy="118" r="35" stroke="rgba(246, 247, 235, 0.1)" strokeWidth="1.2" />
      {/* Groove sheen */}
      <path
        d="M84 96 A60 60 0 0 1 132 58"
        stroke="rgba(255, 255, 255, 0.18)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M196 140 A60 60 0 0 1 148 178"
        stroke="rgba(255, 255, 255, 0.14)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />

      {/* Center Label & Play Triangle */}
      <circle cx="140" cy="118" r="24" fill="var(--wp-accent)" />
      <path
        d="M134 108 L151 118 L134 128 Z"
        fill="none"
        stroke="#232527"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DynamicMarketIllustration() {
  const id = useId();
  const frameGradId = `market-frame-${id}`;
  const lineGlowId = `market-glow-${id}`;

  return (
    <svg
      viewBox="0 0 280 220"
      className="h-48 w-full max-w-[270px] select-none sm:h-52"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={frameGradId} x1="25" y1="70" x2="235" y2="185" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--wp-accent)" />
          <stop offset="55%" stopColor="var(--wp-info)" />
          <stop offset="100%" stopColor="var(--wp-accent)" />
        </linearGradient>
        <linearGradient id={lineGlowId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#068D9D" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#068D9D" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Hand-drawn accent ticks */}
      <path
        d="M78 36 L86 58 M64 46 L76 62 M94 38 L94 56"
        stroke="var(--wp-accent)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M238 144 L224 176 M249 154 L238 176"
        stroke="var(--wp-positive)"
        strokeWidth="3"
        strokeLinecap="round"
      />

      {/* Tilted ticker screen */}
      <g transform="rotate(-7 132 130)">
        <rect
          x="42"
          y="74"
          width="176"
          height="110"
          rx="18"
          fill="var(--wp-bg-surface)"
          stroke={`url(#${frameGradId})`}
          strokeWidth="4.5"
        />
        {/* Subtle chart grid lines */}
        <line x1="58" y1="102" x2="202" y2="102" stroke="var(--wp-border)" strokeWidth="1.2" />
        <line x1="58" y1="128" x2="202" y2="128" stroke="var(--wp-border)" strokeWidth="1.2" />
        <line x1="58" y1="154" x2="202" y2="154" stroke="var(--wp-border)" strokeWidth="1.2" />

        {/* Area under sparkline */}
        <path
          d="M62 166 L86 136 L104 148 L128 122 L144 132 L176 98 L176 168 L62 168 Z"
          fill={`url(#${lineGlowId})`}
        />
        {/* Sparkline */}
        <path
          d="M62 166 L86 136 L104 148 L128 122 L144 132 L176 98"
          stroke="#068D9D"
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="176" cy="98" r="5" fill="#068D9D" />
      </g>

      {/* Speech bubble price badge */}
      <g transform="rotate(-6 190 54)">
        <rect x="142" y="28" width="96" height="44" rx="14" fill="#068D9D" />
        <path d="M174 71 L180 82 L189 71 Z" fill="#068D9D" />
        <text
          x="190"
          y="56"
          textAnchor="middle"
          fill="#FFFFFF"
          fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
          fontSize="19"
          fontWeight="800"
        >
          ↑ ₹42
        </text>
      </g>
    </svg>
  );
}

export function CafesBarsIllustration() {
  const id = useId();
  const beerLeftId = `beer-left-${id}`;
  const beerRightId = `beer-right-${id}`;

  return (
    <svg
      viewBox="0 0 280 220"
      className="h-48 w-full max-w-[270px] select-none sm:h-52"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={beerLeftId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#EA580C" />
        </linearGradient>
        <linearGradient id={beerRightId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FCD34D" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
      </defs>

      {/* Cheer burst rays */}
      <path
        d="M126 38 L124 22 M138 40 L146 24 M114 44 L102 32"
        stroke="var(--wp-accent)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M188 46 L202 24 M200 58 L224 44 M206 72 L230 70"
        stroke="var(--wp-accent)"
        strokeWidth="3.6"
        strokeLinecap="round"
      />

      {/* Left glass */}
      <g transform="rotate(7 104 126)">
        <path
          d="M84 74 L126 74 L120 166 C119.5 170 116 172 112 172 L98 172 C94 172 90.5 170 90 166 Z"
          fill="#FFFDF5"
          stroke="var(--wp-text-primary)"
          strokeWidth="2.5"
        />
        <path
          d="M87 102 L123 102 L118 164 L92 164 Z"
          fill={`url(#${beerLeftId})`}
        />
        <ellipse cx="105" cy="74" rx="22" ry="7" fill="#FFFBEB" stroke="var(--wp-text-primary)" strokeWidth="2" />
      </g>

      {/* Right glass */}
      <g transform="rotate(-8 178 128)">
        <path
          d="M158 78 L198 78 L192 168 C191.5 172 188 174 184 174 L172 174 C168 174 164.5 172 164 168 Z"
          fill="#FFFDF5"
          stroke="var(--wp-text-primary)"
          strokeWidth="2.5"
        />
        <path
          d="M161 106 L195 106 L190 166 L166 166 Z"
          fill={`url(#${beerRightId})`}
        />
        <ellipse cx="178" cy="78" rx="21" ry="7" fill="#FFFBEB" stroke="var(--wp-text-primary)" strokeWidth="2" />
      </g>

      {/* Left hand holding glass */}
      <path
        d="M28 148 L72 114 C78 110 92 112 96 118 L98 128 L108 128 C113 128 115 135 109 138 L98 142 L104 148 C108 152 103 159 96 158 L82 156 L42 180 Z"
        fill="#EA9A7D"
        stroke="var(--wp-text-primary)"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      {/* Right hand holding glass */}
      <path
        d="M252 156 L208 120 C202 116 188 118 184 124 L182 134 L172 134 C167 134 165 141 171 144 L182 148 L176 154 C172 158 177 165 184 164 L198 162 L238 186 Z"
        fill="#E18D70"
        stroke="var(--wp-text-primary)"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface VenueBannerArtProps {
  venueName: string;
  venueCity: string;
  tableCode?: string;
}

export function VenueBannerArt({ venueName, venueCity, tableCode }: VenueBannerArtProps) {
  const id = useId();
  const roomBgId = `venue-bg-${id}`;
  const lampGlowId = `lamp-glow-${id}`;

  return (
    <div className="relative h-44 w-full overflow-hidden rounded-2xl border border-[var(--wp-border)] bg-[#231B15] shadow-sm sm:h-48">
      <svg
        viewBox="0 0 400 200"
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={roomBgId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#1E251F" />
            <stop offset="52%" stopColor="#3B2A1E" />
            <stop offset="100%" stopColor="#1B1613" />
          </linearGradient>
          <radialGradient id={lampGlowId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FCD34D" stopOpacity="0.95" />
            <stop offset="35%" stopColor="#F59E0B" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
          </radialGradient>
        </defs>

        <rect width="400" height="200" fill={`url(#${roomBgId})`} />

        {/* Café interior shelves & frame silhouettes */}
        <rect x="278" y="34" width="102" height="106" rx="4" fill="rgba(255,255,255,0.04)" stroke="rgba(255,220,170,0.12)" />
        <line x1="278" y1="72" x2="380" y2="72" stroke="rgba(255,220,170,0.12)" strokeWidth="2" />
        <line x1="278" y1="108" x2="380" y2="108" stroke="rgba(255,220,170,0.12)" strokeWidth="2" />
        <rect x="130" y="54" width="96" height="86" rx="3" fill="rgba(255,255,255,0.03)" stroke="rgba(255,220,170,0.1)" />

        {/* Cozy foliage silhouettes on left */}
        <path d="M18 170 C10 110 26 60 56 32 C48 76 50 120 42 170 Z" fill="rgba(135, 195, 143, 0.22)" />
        <path d="M44 176 C44 128 66 88 94 64 C78 102 74 138 68 176 Z" fill="rgba(135, 195, 143, 0.16)" />

        {/* Glowing Edison pendant lamps */}
        {[
          { x: 105, y: 54, r: 44 },
          { x: 185, y: 42, r: 38 },
          { x: 256, y: 60, r: 46 },
          { x: 324, y: 38, r: 52 },
        ].map((lamp, idx) => (
          <g key={idx}>
            <line x1={lamp.x} y1="0" x2={lamp.x} y2={lamp.y - 8} stroke="rgba(255,235,200,0.35)" strokeWidth="1.5" />
            <circle cx={lamp.x} cy={lamp.y} r={lamp.r} fill={`url(#${lampGlowId})`} />
            <ellipse cx={lamp.x} cy={lamp.y} rx="13" ry="10" fill="rgba(255,228,160,0.28)" stroke="rgba(255,212,120,0.55)" strokeWidth="1.2" />
            <circle cx={lamp.x} cy={lamp.y + 1} r="4.5" fill="#FEF3C7" />
          </g>
        ))}
      </svg>

      {/* Gradient scrim for high-contrast overlay text */}
      <div
        className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/15"
        aria-hidden="true"
      />

      {tableCode ? (
        <span className="absolute top-3 right-3 rounded-full border border-white/20 bg-black/50 px-3 py-1 font-mono text-xs font-semibold text-white backdrop-blur-xs">
          Table {tableCode}
        </span>
      ) : null}

      <div className="absolute inset-x-0 bottom-0 flex items-center gap-3.5 p-4 sm:p-5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-black/40 text-white backdrop-blur-xs">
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
