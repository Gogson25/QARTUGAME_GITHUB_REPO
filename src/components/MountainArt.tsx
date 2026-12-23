import mountainBannerDusk from '../assets/images/mountain_banner_dusk_1798047194756.jpg';
import mountainSidebarDusk from '../assets/images/mountain_sidebar_dusk_1798047194663.jpg';

export const MOUNTAIN_BANNER_SRC = mountainBannerDusk;
export const MOUNTAIN_SIDEBAR_SRC = mountainSidebarDusk;

interface MountainArtProps {
  variant: 'sidebar' | 'banner';
  className?: string;
}

/**
 * Renders the permanent QartuGame dusk mountain landscape artwork.
 * Intentionally never recolored or hue-shifted when users change accent themes.
 */
export function MountainArt({ variant, className = '' }: MountainArtProps) {
  const src = variant === 'sidebar' ? mountainSidebarDusk : mountainBannerDusk;
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`pointer-events-none select-none object-cover ${className}`}
    />
  );
}
