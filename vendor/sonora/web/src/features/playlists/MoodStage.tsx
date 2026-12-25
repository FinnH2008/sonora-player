import type { Album } from '@sonora/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useEffect, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { SPRING } from '../../studio/motion.js';

export interface MoodAura {
  colors: readonly [string, string, string];
  /** Sekunden für eine Bewegung: ruhige Worte bewegen das Licht langsam. */
  speedSeconds: number;
}

const DEFAULT_AURA: MoodAura = {
  colors: ['#8a2f5c', '#3a2a7a', '#5a2340'],
  speedSeconds: 11,
};

const MOODS: readonly { words: RegExp; aura: MoodAura }[] = [
  {
    words: /regen|regner|herbst|melanchol|traurig|einsam|winter|kalt/,
    aura: { colors: ['#2c5f8a', '#26406e', '#4a7f91'], speedSeconds: 15 },
  },
  {
    words: /treib|lauf|sport|party|tanz|energie|schnell|wild|power|club/,
    aura: { colors: ['#e0402a', '#c4247c', '#f08a24'], speedSeconds: 3.5 },
  },
  {
    words: /warm|akust|koch|gitarre|kamin|gemütlich|soul|kaffee/,
    aura: { colors: ['#c9772b', '#8f3d22', '#d9a441'], speedSeconds: 10 },
  },
  {
    words: /sommer|sonne|strand|fröhlich|gute laune|morgen|frühling/,
    aura: { colors: ['#e8b03a', '#3aa38f', '#e87a4a'], speedSeconds: 7 },
  },
  {
    words: /nacht|dunkel|düster|traum|schlaf|ambient|weltraum/,
    aura: { colors: ['#3b2a8c', '#16245c', '#6a3a9c'], speedSeconds: 18 },
  },
  {
    words: /ruhig|leise|klavier|sanft|entspann|konzentr|lernen/,
    aura: { colors: ['#3f7d74', '#2c4f7a', '#6a8f7a'], speedSeconds: 16 },
  },
];

/** Licht zur Beschreibung. Das zuletzt genannte Stimmungswort bestimmt die Farbe. */
export function resolveMoodAura(text: string): MoodAura {
  const lower = text.toLowerCase();
  let best: { at: number; aura: MoodAura } | null = null;
  for (const mood of MOODS) {
    for (const match of lower.matchAll(new RegExp(mood.words, 'g'))) {
      if (!best || match.index > best.at) {
        best = { at: match.index, aura: mood.aura };
      }
    }
  }
  return best?.aura ?? DEFAULT_AURA;
}

const BLOB_POSITIONS = [
  { left: '-18%', top: '-30%' },
  { left: '42%', top: '-10%' },
  { left: '8%', top: '30%' },
] as const;

/** Karten, die beim Aussuchen durchgeblättert werden. */
function RifflingCovers({ albums }: { albums: readonly Album[] }) {
  const reduceMotion = useReducedMotion() ?? false;
  const [turn, setTurn] = useState(0);
  const covers = albums.filter((album) => album.coverArtPath).slice(0, 24);
  useEffect(() => {
    if (reduceMotion) return;
    const timer = window.setInterval(() => {
      setTurn((prev) => prev + 1);
    }, 420);
    return () => {
      window.clearInterval(timer);
    };
  }, [reduceMotion]);
  const album = covers[turn % Math.max(1, covers.length)];
  if (!album) return null;
  return (
    <div
      aria-hidden="true"
      className="relative mx-auto h-[150px] w-[150px]"
      style={{ perspective: 700 }}
    >
      <AnimatePresence>
        <motion.img
          key={turn}
          src={sonoraApi.getCoverUrl(album.id, '256')}
          alt=""
          initial={{ x: 130, rotateY: -75, rotate: 10, opacity: 0, scale: 0.8 }}
          animate={{ x: 0, rotateY: 0, rotate: 0, opacity: 1, scale: 1 }}
          exit={{ x: -130, rotateY: 75, rotate: -10, opacity: 0, scale: 0.8 }}
          transition={SPRING.soft}
          className="absolute inset-0 h-full w-full rounded-[18px] object-cover"
          style={{ boxShadow: '0 24px 50px -16px rgba(0,0,0,0.8)' }}
        />
      </AnimatePresence>
    </div>
  );
}

/** Stimmungslicht: färbt und bewegt sich nach den Worten im Textfeld. */
export function MoodStage({
  text,
  busy,
  albums,
  children,
}: {
  text: string;
  busy: boolean;
  albums: readonly Album[];
  children: ReactNode;
}) {
  const aura = resolveMoodAura(text);
  return (
    <div
      className="ps-mood"
      style={{ ['--ps-speed' as string]: `${String(aura.speedSeconds)}s` }}
    >
      {aura.colors.map((color, index) => (
        <span
          key={index}
          aria-hidden="true"
          className="ps-mood__blob"
          style={{
            ...BLOB_POSITIONS[index],
            ['--ps-color' as string]: color,
            animationDelay: `${String(index * -2.3)}s`,
          }}
        />
      ))}
      <motion.div
        layout
        transition={SPRING.soft}
        className="relative p-5 sm:p-7"
      >
        <AnimatePresence mode="popLayout" initial={false}>
          {busy ? (
            <motion.div
              key="busy"
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 1.2 }}
              transition={SPRING.soft}
              className="py-3"
            >
              <RifflingCovers albums={albums} />
            </motion.div>
          ) : (
            <motion.div
              key="write"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              {children}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
