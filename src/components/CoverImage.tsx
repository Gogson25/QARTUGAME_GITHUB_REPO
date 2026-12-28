import { useEffect, useState } from 'react';
import { Gamepad2, RefreshCw } from 'lucide-react';
import type { ArtworkSource } from '../shared/types';

interface CoverImageProps {
  src?: string;
  alt: string;
  title: string;
  source?: ArtworkSource;
  showBadge?: boolean;
  loading?: boolean;
  compact?: boolean;
  onRetry?: () => void;
  className?: string;
}

const SOURCE_LABELS: Partial<Record<ArtworkSource, string>> = {
  steam: 'Steam',
  igdb: 'IGDB',
  rawg: 'RAWG',
  official_site: 'Official',
  local_asset: 'Local',
  custom_upload: 'Custom',
};

export function CoverImage({
  src,
  alt,
  title,
  source,
  showBadge = false,
  loading = false,
  compact = false,
  onRetry,
  className = '',
}: CoverImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (loading && !src) {
    return (
      <div
        role="status"
        aria-label={`Loading cover artwork for ${title}`}
        className={`relative overflow-hidden bg-gradient-to-br from-[var(--qg-surface)] via-[var(--qg-elevated)] to-[var(--qg-rail)] ${className}`}
      >
        <div className="h-full w-full animate-pulse bg-[var(--qg-hover)]/60" />
      </div>
    );
  }

  if (!src || failed) {
    return (
      <div
        className={`relative flex flex-col items-center justify-center bg-gradient-to-br from-[var(--qg-surface)] via-[var(--qg-rail)] to-[var(--qg-canvas)] text-center ${
          compact ? 'p-1.5' : 'p-4'
        } ${className}`}
      >
        <Gamepad2 className={`${compact ? 'h-4 w-4' : 'mb-2 h-8 w-8'} text-[var(--qg-accent)]/70`} />
        {!compact && (
          <span className="line-clamp-2 text-xs font-medium text-[var(--qg-text-secondary)]">{title}</span>
        )}
        {!compact && onRetry && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRetry();
            }}
            className="mt-2 inline-flex items-center gap-1 rounded-md border border-[var(--qg-border-strong)] bg-[var(--qg-surface)] px-2 py-0.5 text-[10px] text-[var(--qg-text-secondary)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]"
          >
            <RefreshCw className="h-2.5 w-2.5" />
            <span>Retry</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden ${className}`}>
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
      {showBadge && source && SOURCE_LABELS[source] && (
        <span className="absolute bottom-1.5 left-1.5 rounded bg-[var(--qg-canvas)]/85 px-1.5 py-0.5 text-[10px] font-medium text-[var(--qg-text)] backdrop-blur-sm">
          {SOURCE_LABELS[source]}
        </span>
      )}
    </div>
  );
}
