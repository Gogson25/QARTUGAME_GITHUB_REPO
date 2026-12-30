interface CircularProgressProps {
  value: number;
  size?: number;
  strokeWidth?: number;
  className?: string;
  showLabel?: boolean;
}

/**
 * Refined circular progress ring driven by the active Theme Studio accent.
 */
export function CircularProgress({
  value,
  size = 44,
  strokeWidth = 3.5,
  className = '',
  showLabel = true,
}: CircularProgressProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--qg-border)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--qg-accent)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 280ms var(--qg-ease), stroke 220ms var(--qg-ease)' }}
        />
      </svg>
      {showLabel && (
        <span className="absolute font-mono text-[10px] font-semibold tabular-nums text-[var(--qg-text)]">
          {Math.round(clamped)}%
        </span>
      )}
    </div>
  );
}
