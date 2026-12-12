import { useEffect, useState } from 'react';

type LogoSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CLASSES: Record<LogoSize, string> = {
  sm: 'w-9 h-9 rounded-xl',
  md: 'w-11 h-11 rounded-xl',
  lg: 'w-14 h-14 rounded-2xl',
  xl: 'w-24 h-24 rounded-3xl',
};

export function AppLogoMark({
  logoUrl,
  alt = 'Logo Aplikasi FARMO HUB',
  size = 'md',
  className = '',
}: {
  logoUrl?: string;
  alt?: string;
  size?: LogoSize;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [logoUrl]);

  const cleanUrl = (logoUrl || '').trim();
  const boxClass = SIZE_CLASSES[size];

  if (cleanUrl && !imgFailed) {
    return (
      <div
        className={`${boxClass} overflow-hidden flex items-center justify-center bg-white/95 dark:bg-[#0D1F18] border border-white/20 shadow-sm shrink-0 ${className}`}
      >
        <img
          src={cleanUrl}
          alt={alt}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-contain p-1"
        />
      </div>
    );
  }

  return (
    <div
      className={`${boxClass} bg-[#6D9773] flex items-center justify-center text-[#07130F] shadow-sm shrink-0 ${className}`}
      aria-label={alt}
    >
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-[68%] h-[68%]"
        aria-hidden="true"
      >
        {/* Layered oyster mushroom canopy & stem */}
        <path
          d="M12 31C12 20.5 21 13 32 13C43 13 52 20.5 52 31C52 33.8 49.8 36 47 36H17C14.2 36 12 33.8 12 31Z"
          fill="#0C3B2E"
        />
        <path
          d="M20 29C20 22.8 25.4 18.2 32 18.2C38.6 18.2 44 22.8 44 29"
          stroke="#EDF4EF"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeOpacity="0.85"
        />
        <path
          d="M27 36H37L35.4 49.5C35.2 51 34 52 32.5 52H31.5C30 52 28.8 51 28.6 49.5L27 36Z"
          fill="#07130F"
        />
        <circle cx="48.5" cy="17.5" r="4.5" fill="#BB8A52" />
      </svg>
    </div>
  );
}
