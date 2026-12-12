import { AnimatePresence, motion } from 'motion/react';
import { IOS_SPRING_SHEET } from '../../lib/motion';
import { AppLogoMark } from './AppLogoMark';

export function SplashScreen({
  visible,
  exiting,
  logoUrl,
}: {
  visible: boolean;
  exiting: boolean;
  logoUrl?: string;
}) {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="presentation"
          aria-label="Memuat FARMO HUB"
          initial={{ opacity: 1, scale: 1 }}
          animate={exiting ? { opacity: 0, scale: 1.03 } : { opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 1.03 }}
          transition={IOS_SPRING_SHEET}
          className={`fixed inset-0 z-[100] flex items-center justify-center bg-[#0C3B2E] text-white ${
            exiting ? 'pointer-events-none' : ''
          }`}
        >
          {/* Subtle architectural botanical backdrop */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            <div className="absolute -top-32 -left-32 w-[420px] h-[420px] rounded-full bg-[#6D9773]/18 blur-3xl splash-halo-float" />
            <div className="absolute -bottom-36 -right-32 w-[460px] h-[460px] rounded-full bg-[#BB8A52]/14 blur-3xl splash-halo-float-delayed" />
          </div>

          <div className="relative flex flex-col items-center text-center px-6 max-w-md">
            {/* Animated Halo Ring + Application Logo */}
            <div className="relative flex items-center justify-center mb-7">
              <div
                aria-hidden="true"
                className="absolute w-32 h-32 rounded-[2rem] border border-[#6D9773]/45 splash-ring-expand"
              />
              <div
                aria-hidden="true"
                className="absolute w-36 h-36 rounded-[2.25rem] border border-[#BB8A52]/25 splash-ring-outer"
              />
              <div className="splash-emblem-reveal relative">
                <AppLogoMark
                  logoUrl={logoUrl}
                  alt="Logo Aplikasi FARMO HUB"
                  size="xl"
                  className="shadow-2xl ring-1 ring-white/25"
                />
              </div>
            </div>

            {/* Brand Wordmark */}
            <h1 className="splash-title-reveal font-display text-2xl sm:text-3xl font-extrabold tracking-[0.18em] text-white">
              FARMO HUB
            </h1>
            <p className="splash-subtitle-reveal mt-2.5 text-xs sm:text-sm font-medium tracking-[0.06em] text-[#D7E6DC]">
              Integrated Mushroom Management System
            </p>

            {/* Subtle progress bar accent */}
            <div
              aria-hidden="true"
              className="mt-7 w-36 h-0.5 rounded-full bg-white/15 overflow-hidden"
            >
              <div className="h-full w-full bg-[#BB8A52] origin-left splash-bar-sweep" />
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
