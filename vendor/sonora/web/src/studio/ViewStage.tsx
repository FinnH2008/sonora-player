import { motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  type NavDirection,
  resolveNavDirection,
  SPRING,
  viewTransitionFrames,
} from './motion.js';

type StageDirection = NavDirection | 'fade';

/** So lange geht die alte Ansicht ab, bevor die neue auftritt. */
const EXIT_MS = 140;

const variants = {
  enter: (dir: StageDirection) =>
    dir === 'fade'
      ? { opacity: 0, x: 0, y: 0, scale: 1, filter: 'blur(0px)' }
      : { ...viewTransitionFrames(dir).initial, filter: 'blur(6px)' },
  center: {
    opacity: 1,
    x: 0,
    y: 0,
    scale: 1,
    filter: 'blur(0px)',
    transition: { ...SPRING.glide, opacity: { duration: 0.22 } },
  },
  exit: (dir: StageDirection) =>
    dir === 'fade'
      ? { opacity: 0, transition: { duration: 0.12 } }
      : {
          ...viewTransitionFrames(dir).exit,
          filter: 'blur(4px)',
          transition: {
            duration: EXIT_MS / 1000,
            ease: [0.4, 0, 1, 1] as const,
          },
        },
};

/**
 * Bühne für Ansichtswechsel: tiefer hinein gleitet von rechts, zurück von
 * links, zwischen gleichrangigen Bereichen steigt die Ansicht sanft auf.
 *
 * Den Wechsel bestimmt eine eigene Uhr. `AnimatePresence` wartet auf das Ende
 * der Animation, und blieb diese Meldung einmal aus, stand die alte Ansicht für
 * immer da.
 */
export function ViewStage({
  activeKey,
  depth,
  preferFade,
  children,
}: {
  activeKey: string;
  /** 0 = Bereich, 1 = Detailseite (Album, Künstler). */
  depth: number;
  /** Bei Cover-Flügen nur überblenden, damit das Cover führt. */
  preferFade: boolean;
  children: ReactNode;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [track, setTrack] = useState<{
    key: string;
    depth: number;
    direction: StageDirection;
  }>({ key: activeKey, depth, direction: 'lateral' });
  if (track.key !== activeKey) {
    setTrack({
      key: activeKey,
      depth,
      direction: preferFade ? 'fade' : resolveNavDirection(track.depth, depth),
    });
  }

  const [shown, setShown] = useState({ key: activeKey, isFirst: true });
  const isLeaving = shown.key !== activeKey;
  /** Zuletzt gezeigter Inhalt, der beim Abgang noch zu sehen ist. */
  const shownViewRef = useRef(children);
  const activeKeyRef = useRef(activeKey);

  useEffect(() => {
    activeKeyRef.current = activeKey;
    if (!isLeaving) shownViewRef.current = children;
  });

  useEffect(() => {
    if (!isLeaving) return undefined;
    // Wer schnell weiterklickt, landet gleich bei der letzten Ansicht.
    const timer = setTimeout(() => {
      setShown({ key: activeKeyRef.current, isFirst: false });
    }, EXIT_MS);
    return () => {
      clearTimeout(timer);
    };
    // `shown.key` gehört dazu: Fällt ein Wechsel genau auf das Ende der Uhr,
    // ist die gezeigte Ansicht schon wieder veraltet und braucht eine neue.
  }, [isLeaving, shown.key]);

  if (reduceMotion) return <div>{children}</div>;

  return (
    <motion.div
      key={shown.key}
      custom={track.direction}
      variants={variants}
      initial={shown.isFirst ? false : 'enter'}
      animate={isLeaving ? 'exit' : 'center'}
    >
      {isLeaving ? shownViewRef.current : children}
    </motion.div>
  );
}
