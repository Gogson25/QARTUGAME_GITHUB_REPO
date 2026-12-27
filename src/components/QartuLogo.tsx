interface QartuLogoProps {
  size?: number;
  className?: string;
}

/**
 * Official QartuGame emblem combining Latin Q and Georgian ქ.
 * Matches build/icon.ico, public/favicon.svg, and public/logo.png across desktop, installer, and app UI.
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
        <linearGradient id="qg-logo-bg" x1="24" y1="20" x2="232" y2="236" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#172033" />
          <stop offset="100%" stopColor="#0B0F17" />
        </linearGradient>
        <linearGradient id="qg-logo-accent" x1="56" y1="52" x2="204" y2="204" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#8B5CF6" />
        </linearGradient>
      </defs>
      <rect x="12" y="12" width="232" height="232" rx="52" fill="url(#qg-logo-bg)" stroke="#26334D" strokeWidth="4" />
      <path
        d="M128 54C87.131 54 54 87.131 54 128C54 168.869 87.131 202 128 202C145.6 202 161.76 195.85 174.46 185.59L196 204L210 189L188.62 170.73C197.08 158.62 202 143.89 202 128C202 87.131 168.869 54 128 54Z"
        stroke="url(#qg-logo-accent)"
        strokeWidth="18"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M99 102V130C99 146.016 111.984 159 128 159C144.016 159 157 146.016 157 130C157 113.984 144.016 101 128 101H116"
        stroke="#F1F5F9"
        strokeWidth="14"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M128 84V170" stroke="#38BDF8" strokeWidth="10" strokeLinecap="round" />
      <circle cx="99" cy="96" r="7" fill="#38BDF8" />
    </svg>
  );
}
