import React, { useEffect, useRef } from 'react';
import { animate, motion, useMotionValue, useReducedMotion } from 'motion/react';
import { IOS_SPRING_BOUNCE, IOS_SPRING_SNAPPY } from '../../lib/motion';

function applyRubberBand(delta: number, maxPull = 56, resistance = 140): number {
  const sign = delta < 0 ? -1 : 1;
  const abs = Math.abs(delta);
  return sign * maxPull * (1 - Math.exp(-abs / resistance));
}

/**
 * 60fps iOS Rubber-Banding / Elastic Overscroll Wrapper.
 * Uses MotionValue + GPU transform only (zero React re-renders during scroll/touch).
 */
export function ElasticScrollArea({
  children,
  mode = 'container',
  className = '',
  maxPull = 52,
}: {
  children: React.ReactNode;
  mode?: 'container' | 'window';
  className?: string;
  maxPull?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const y = useMotionValue(0);
  const prefersReduced = useReducedMotion();

  useEffect(() => {
    if (prefersReduced) {
      y.set(0);
      return;
    }

    const targetEl = containerRef.current;
    if (!targetEl) return;

    let touchStartY = 0;
    let isPulling = false;
    let wheelPull = 0;
    let wheelTimer: number | null = null;

    const getScrollBounds = () => {
      if (mode === 'window') {
        const docEl = document.documentElement;
        const scrollTop = window.scrollY || docEl.scrollTop;
        const atTop = scrollTop <= 1;
        const atBottom = scrollTop + window.innerHeight >= docEl.scrollHeight - 2;
        return { atTop, atBottom };
      }
      const atTop = targetEl.scrollTop <= 1;
      const atBottom = targetEl.scrollTop + targetEl.clientHeight >= targetEl.scrollHeight - 2;
      return { atTop, atBottom };
    };

    const snapBack = () => {
      isPulling = false;
      wheelPull = 0;
      if (Math.abs(y.get()) > 0.5) {
        animate(y, 0, IOS_SPRING_BOUNCE);
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      touchStartY = e.touches[0].clientY;
      isPulling = false;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const currentY = e.touches[0].clientY;
      const delta = currentY - touchStartY;
      const { atTop, atBottom } = getScrollBounds();

      if ((atTop && delta > 0) || (atBottom && delta < 0)) {
        isPulling = true;
        y.set(applyRubberBand(delta, maxPull, 150));
      } else if (isPulling) {
        snapBack();
      }
    };

    const handleWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      const { atTop, atBottom } = getScrollBounds();
      const pullingTop = atTop && e.deltaY < 0;
      const pullingBottom = atBottom && e.deltaY > 0;

      if (pullingTop || pullingBottom) {
        wheelPull = Math.max(-160, Math.min(160, wheelPull - e.deltaY * 0.45));
        y.set(applyRubberBand(wheelPull, Math.min(34, maxPull * 0.65), 110));
        if (wheelTimer !== null) window.clearTimeout(wheelTimer);
        wheelTimer = window.setTimeout(snapBack, 95);
      } else if (Math.abs(y.get()) > 0.5) {
        if (wheelTimer !== null) window.clearTimeout(wheelTimer);
        snapBack();
      }
    };

    targetEl.addEventListener('touchstart', handleTouchStart, { passive: true });
    targetEl.addEventListener('touchmove', handleTouchMove, { passive: true });
    targetEl.addEventListener('touchend', snapBack, { passive: true });
    targetEl.addEventListener('touchcancel', snapBack, { passive: true });
    targetEl.addEventListener('wheel', handleWheel, { passive: true });

    return () => {
      if (wheelTimer !== null) window.clearTimeout(wheelTimer);
      targetEl.removeEventListener('touchstart', handleTouchStart);
      targetEl.removeEventListener('touchmove', handleTouchMove);
      targetEl.removeEventListener('touchend', snapBack);
      targetEl.removeEventListener('touchcancel', snapBack);
      targetEl.removeEventListener('wheel', handleWheel);
    };
  }, [mode, maxPull, prefersReduced, y]);

  return (
    <div
      ref={containerRef}
      className={`ios-elastic-scroll ${mode === 'container' ? 'overflow-y-auto' : ''} ${className}`}
    >
      <motion.div style={{ y }}>{children}</motion.div>
    </div>
  );
}

/**
 * Tactile iOS Spring Button wrapper (scale 0.96 on tap + responsive spring release)
 */
export function SpringButton({
  children,
  className = '',
  disabled,
  ...props
}: React.ComponentPropsWithoutRef<typeof motion.button>) {
  return (
    <motion.button
      whileTap={disabled ? undefined : { scale: 0.96 }}
      transition={IOS_SPRING_SNAPPY}
      disabled={disabled}
      className={className}
      {...props}
    >
      {children}
    </motion.button>
  );
}

/**
 * iOS-style Spring Toggle Switch (60fps spring thumb + scale tap feedback)
 */
export function SpringSwitch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  id?: string;
}) {
  return (
    <motion.button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.93 }}
      transition={IOS_SPRING_SNAPPY}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0C3B2E]/50 disabled:opacity-50 ${
        checked
          ? 'bg-[#0C3B2E] dark:bg-[#6D9773]'
          : 'bg-[#CBD6CE] dark:bg-[#1E3D31]'
      }`}
    >
      <motion.span
        layout
        transition={IOS_SPRING_SNAPPY}
        className={`pointer-events-none block h-5 w-5 rounded-full bg-white dark:bg-[#07130F] shadow-sm ${
          checked ? 'ml-auto' : 'mr-auto'
        }`}
      />
    </motion.button>
  );
}

