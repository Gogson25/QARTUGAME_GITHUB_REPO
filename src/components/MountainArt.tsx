import { useState } from 'react';

const mountainAssets = import.meta.glob('../assets/images/mountain_*_dusk_*.jpg', {
  eager: true,
  import: 'default',
}) as Record<string, string>;

function pickMountainAsset(prefix: string): string {
  const hit = Object.entries(mountainAssets).find(([key]) => key.includes(prefix));
  return hit ? hit[1] : '';
}

export const MOUNTAIN_BANNER_SRC = pickMountainAsset('mountain_banner_dusk');
export const MOUNTAIN_SIDEBAR_SRC = pickMountainAsset('mountain_sidebar_dusk');

interface MountainArtProps {
  variant: 'sidebar' | 'banner';
  className?: string;
}

/**
 * Renders the permanent QartuGame dusk mountain landscape artwork.
 * Uses bundled JPG assets when present and falls back gracefully to vector dusk silhouettes
 * so clean checkouts without large binaries always build and render cleanly.
 */
export function MountainArt({ variant, className = '' }: MountainArtProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const src = variant === 'sidebar' ? MOUNTAIN_SIDEBAR_SRC : MOUNTAIN_BANNER_SRC;

  if (src && !imgFailed) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        draggable={false}
        onError={() => setImgFailed(true)}
        className={`pointer-events-none select-none object-cover ${className}`}
      />
    );
  }

  return (
    <svg
      viewBox={variant === 'sidebar' ? '0 0 320 180' : '0 0 1200 320'}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
    >
      <defs>
        <linearGradient id={`qg_mtn_sky_${variant}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#120c24" />
          <stop offset="55%" stopColor="#26174a" />
          <stop offset="100%" stopColor="#3b1f6e" stopOpacity="0.65" />
        </linearGradient>
        <linearGradient id={`qg_mtn_ridge1_${variant}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#4c2c85" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#17102a" stopOpacity="0.95" />
        </linearGradient>
        <linearGradient id={`qg_mtn_ridge2_${variant}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2b194d" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#0b0814" />
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill={`url(#qg_mtn_sky_${variant})`} />
      {variant === 'sidebar' ? (
        <>
          <path
            d="M0,125 L52,88 L98,108 L158,56 L220,98 L272,72 L320,104 L320,180 L0,180 Z"
            fill={`url(#qg_mtn_ridge1_${variant})`}
          />
          <path
            d="M0,148 L44,122 L106,138 L168,94 L232,130 L282,108 L320,132 L320,180 L0,180 Z"
            fill={`url(#qg_mtn_ridge2_${variant})`}
          />
        </>
      ) : (
        <>
          <path
            d="M0,230 L140,155 L270,198 L430,105 L590,185 L760,82 L940,175 L1085,128 L1200,192 L1200,320 L0,320 Z"
            fill={`url(#qg_mtn_ridge1_${variant})`}
          />
          <path
            d="M0,268 L180,210 L330,244 L510,164 L685,236 L855,154 L1020,224 L1200,182 L1200,320 L0,320 Z"
            fill={`url(#qg_mtn_ridge2_${variant})`}
          />
        </>
      )}
    </svg>
  );
}
