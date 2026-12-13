interface VinylDiscMarkProps {
  size?: number;
  className?: string;
}

export function VinylDiscMark({ size = 36, className = '' }: VinylDiscMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="32" cy="32" r="28" fill="#2A2D2F" stroke="var(--wp-accent)" strokeWidth="3.5" />
      <circle cx="32" cy="32" r="21" stroke="rgba(246, 247, 235, 0.16)" strokeWidth="1.25" />
      <circle cx="32" cy="32" r="15" stroke="rgba(246, 247, 235, 0.12)" strokeWidth="1" />
      <circle cx="32" cy="32" r="10.5" fill="var(--wp-accent)" />
      <path d="M29.5 27.5L37.5 32L29.5 36.5V27.5Z" fill="#F6F7EB" />
    </svg>
  );
}
