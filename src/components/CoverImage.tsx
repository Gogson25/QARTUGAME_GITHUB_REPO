import { useEffect, useState } from 'react';
import { Gamepad2 } from 'lucide-react';
import type { ArtworkSource } from '../shared/types';

interface CoverImageProps {
  src?: string;
  alt: string;
  title: string;
  source?: ArtworkSource;
  showBadge?: boolean;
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
  className = '',
}: CoverImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[var(--qg-surface)] via-[var(--qg-rail)] to-[var(--qg-canvas)] p-4 text-center ${className}`}
      >
        <Gamepad2 className="mb-2 h-8 w-8 text-[var(--qg-accent)]/70" />
        <span className="line-clamp-2 text-xs font-medium text-[var(--qg-text-secondary)]">{title}</span>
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
