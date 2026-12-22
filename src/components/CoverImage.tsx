import { useState } from 'react';
import { Gamepad2 } from 'lucide-react';

interface CoverImageProps {
  src?: string;
  alt: string;
  title: string;
  className?: string;
}

export function CoverImage({ src, alt, title, className = '' }: CoverImageProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#172033] via-[#111724] to-[#0B0F17] p-4 text-center ${className}`}
      >
        <Gamepad2 className="h-8 w-8 text-[#38BDF8]/70 mb-2" />
        <span className="text-xs font-medium text-slate-300 line-clamp-2">{title}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}
