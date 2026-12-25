import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Transition,
  type Variants,
} from 'motion/react';
import type { ReactNode } from 'react';
import { PauseIcon, PlayIcon } from './StudioIcons.js';

/* ==========================================================================
   Bewegungssystem — eigene Kurven statt Standard-Easings.
   Gespiegelt in index.css (--sn-ease-*, --sn-duration-*). Es werden nur
   transform und opacity animiert; MotionConfig reducedMotion="user" in
   main.tsx schaltet Transformationen bei „Bewegung reduzieren“ ab.
   ========================================================================== */
export const MOTION = {
  /** Schnelles, sattes Ausklingen (Eintritte, Menüs). */
  easeOut: [0.22, 1, 0.36, 1] as const,
  /** Zügiges Wegziehen (Austritte). */
  easeIn: [0.5, 0, 0.75, 0] as const,
  /** Kräftiger Start, weiches Landen (Seitenwechsel). */
  easeGlide: [0.16, 1, 0.3, 1] as const,
  duration: { fast: 0.14, normal: 0.22, slow: 0.36 },
  /** Gleitende Markierungen (Linse, Unterstrich, Seitenleiste). */
  glide: {
    type: 'spring',
    stiffness: 520,
    damping: 40,
    mass: 0.9,
  } satisfies Transition,
  /** Federnde Eintritte mit leichtem Überschwingen (Menüs, Toasts). */
  pop: {
    type: 'spring',
    stiffness: 640,
    damping: 30,
    mass: 0.7,
  } satisfies Transition,
  /** Weiche, große Flächen (Vollbildplayer, Cover-Flug). */
  sheet: {
    type: 'spring',
    stiffness: 360,
    damping: 38,
    mass: 1,
  } satisfies Transition,
  /** Druckgefühl auf Bedienelementen. */
  press: { scale: 0.94 },
  stagger: 0.035,
} as const;

/* ==========================================================================
   Play/Pause-Morph
   ========================================================================== */
export interface PlayPauseIconProps {
  isPlaying: boolean;
  className?: string | undefined;
  playOffsetClassName?: string | undefined;
}

/** Play/Pause-Symbol mit kurzem Dreh-Morph; das Dreieck wird optisch zentriert. */
export function PlayPauseIcon({
  isPlaying,
  className = 'w-5 h-5',
  playOffsetClassName = 'ml-0.5',
}: PlayPauseIconProps) {
  return (
    <span className="relative inline-grid place-items-center shrink-0">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={isPlaying ? 'pause' : 'play'}
          className="inline-grid place-items-center"
          initial={{ opacity: 0, scale: 0.4, rotate: isPlaying ? -90 : 90 }}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          exit={{ opacity: 0, scale: 0.4, rotate: isPlaying ? 90 : -90 }}
          transition={{ duration: MOTION.duration.fast, ease: MOTION.easeOut }}
        >
          {isPlaying ? (
            <PauseIcon className={`${className} shrink-0`.trim()} />
          ) : (
            <PlayIcon
              className={`${className} ${playOffsetClassName} shrink-0`.trim()}
            />
          )}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/* ==========================================================================
   Seiten- und Tab-Wechsel mit Richtung
   ========================================================================== */
export type TransitionDirection = 'forward' | 'back' | 'fade' | 'none';

const PANEL_VARIANTS: Variants = {
  enter: (direction: TransitionDirection) => ({
    opacity: 0,
    x: direction === 'forward' ? 28 : direction === 'back' ? -28 : 0,
    y: direction === 'none' ? 8 : 0,
  }),
  center: {
    opacity: 1,
    x: 0,
    y: 0,
    transition: { duration: MOTION.duration.slow, ease: MOTION.easeGlide },
  },
  exit: (direction: TransitionDirection) => ({
    opacity: 0,
    x: direction === 'forward' ? -16 : direction === 'back' ? 16 : 0,
    transition: { duration: MOTION.duration.fast, ease: MOTION.easeIn },
  }),
};

export interface TabPanelTransitionProps {
  activeKey: string;
  children: ReactNode;
  className?: string | undefined;
  /** Vorwärts = von rechts herein, zurück = nach rechts hinaus. */
  direction?: TransitionDirection | undefined;
}

/** Wechsel von Ansichten: kurzes Ausblenden, gerichtetes Hereingleiten. */
export function TabPanelTransition({
  activeKey,
  children,
  className,
  direction = 'none',
}: TabPanelTransitionProps) {
  const prefersReducedMotion = useReducedMotion();
  const classProps = className ? { className } : {};

  if (prefersReducedMotion) {
    return <div {...classProps}>{children}</div>;
  }

  return (
    <AnimatePresence mode="wait" initial={false} custom={direction}>
      <motion.div
        key={activeKey}
        custom={direction}
        variants={PANEL_VARIANTS}
        initial="enter"
        animate="center"
        exit="exit"
        {...classProps}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
