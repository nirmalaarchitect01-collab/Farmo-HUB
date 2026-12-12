import type { Transition, Variants } from 'motion/react';

/**
 * Calibrated iOS Spring Physics (60fps compositor-first)
 * High stiffness with balanced damping: tiny organic settle, zero sluggishness.
 */
export const IOS_SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 480,
  damping: 32,
  mass: 0.8,
};

export const IOS_SPRING_SHEET: Transition = {
  type: 'spring',
  stiffness: 380,
  damping: 34,
  mass: 0.92,
};

export const IOS_SPRING_HERO: Transition = {
  type: 'spring',
  stiffness: 350,
  damping: 30,
  mass: 0.88,
};

export const IOS_SPRING_BOUNCE: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 24,
  mass: 0.78,
};

export const IOS_SPRING_TAB: Transition = {
  type: 'spring',
  stiffness: 500,
  damping: 34,
  mass: 0.75,
};

export const modalBackdropVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.18, ease: 'easeOut' } },
  exit: { opacity: 0, transition: { duration: 0.16, ease: 'easeIn' } },
};

export const desktopModalVariants: Variants = {
  hidden: { opacity: 0, scale: 0.94, y: 12 },
  visible: { opacity: 1, scale: 1, y: 0, transition: IOS_SPRING_SHEET },
  exit: { opacity: 0, scale: 0.96, y: 8, transition: { duration: 0.16, ease: 'easeIn' } },
};

export const mobileSheetVariants: Variants = {
  hidden: { opacity: 0, y: '100%' },
  visible: { opacity: 1, y: 0, transition: IOS_SPRING_SHEET },
  exit: { opacity: 0, y: '100%', transition: { duration: 0.2, ease: [0.32, 0.72, 0, 1] } },
};

export const pageTransitionVariants: Variants = {
  initial: { opacity: 0, y: 8, scale: 0.994 },
  animate: { opacity: 1, y: 0, scale: 1, transition: IOS_SPRING_SNAPPY },
  exit: { opacity: 0, y: -6, scale: 0.996, transition: { duration: 0.12, ease: 'easeOut' } },
};
