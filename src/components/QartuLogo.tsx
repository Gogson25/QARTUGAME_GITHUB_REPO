interface QartuLogoProps {
  size?: number;
  className?: string;
}

/**
 * Original QartuGame emblem combining Latin Q and Georgian ქ.
 * Uses theme-aware accent variables while preserving its recognizable silhouette.
 */
export function QartuLogo({ size = 32, className = '' }: QartuLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="QartuGame Logo"
    >
      <defs>
        <linearGradient id="qg-logo-bg" x1="20" y1="16" x2="236" y2="240" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#262439" />
          <stop offset="55%" stopColor="#171625" />
          <stop offset="100%" stopColor="#101119" />
        </linearGradient>
        <linearGradient id="qg-logo-accent" x1="48" y1="44" x2="210" y2="210" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--qg-accent-soft, #C7A5DD)" />
          <stop offset="52%" stopColor="var(--qg-accent, #A86BD0)" />
          <stop offset="100%" stopColor="var(--qg-accent-dim, #7C48A3)" />
        </linearGradient>
        <radialGradient id="qg-logo-glow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(96 76) rotate(45) scale(140)">
          <stop stopColor="var(--qg-accent, #A86BD0)" stopOpacity="0.28" />
          <stop offset="1" stopColor="var(--qg-accent, #A86BD0)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="12" y="12" width="232" height="232" rx="54" fill="url(#qg-logo-bg)" stroke="#343448" strokeWidth="5" />
      <rect x="12" y="12" width="232" height="232" rx="54" fill="url(#qg-logo-glow)" />
      <path
        d="M128 54C87.131 54 54 87.131 54 128C54 168.869 87.131 202 128 202C145.6 202 161.76 195.85 174.46 185.59L196 204L210 189L188.62 170.73C197.08 158.62 202 143.89 202 128C202 87.131 168.869 54 128 54Z"
        stroke="url(#qg-logo-accent)"
        strokeWidth="18"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M99 102V130C99 146.016 111.984 159 128 159C144.016 159 157 146.016 157 130C157 113.984 144.016 101 128 101H116"
        stroke="#F2EFF7"
        strokeWidth="14"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M128 84V170" stroke="url(#qg-logo-accent)" strokeWidth="10" strokeLinecap="round" />
      <circle cx="99" cy="96" r="7.5" fill="var(--qg-accent-soft, #C7A5DD)" />
    </svg>
  );
}
