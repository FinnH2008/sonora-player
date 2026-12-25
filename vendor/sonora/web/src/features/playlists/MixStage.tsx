import type { MixOrderMode } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { Cover } from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';

const MAX_ORBIT = 10;
const MAX_SPARKS = 20;
/** Verteilt die Funken gleichmäßig, egal wie viele es sind. */
const GOLDEN_ANGLE = 2.39996;

export interface OrbitSeed {
  id: string;
  name: string;
  coverSrc: string | null;
}

/** Bahnradius in Prozent der Bühnenhöhe: Jede Reihenfolge hat ihre eigene Form. */
export function orbitRadius(
  index: number,
  count: number,
  mode: MixOrderMode,
): number {
  if (mode === 'interleaved' && count > 1) return index % 2 === 0 ? 37 : 26;
  if (mode === 'high_energy' && count > 1) {
    return 38 - (index / (count - 1)) * 14;
  }
  return 33;
}

/**
 * Mischpult des Mixes: Gewählte Cover kreisen um die Platte, Funken stehen für
 * Entdeckungen. Beim Mischen stürzt alles in die Mitte und kommt neu heraus.
 */
export function MixStage({
  seeds,
  discovery,
  orderMode,
  busy,
}: {
  seeds: readonly OrbitSeed[];
  discovery: number;
  orderMode: MixOrderMode;
  busy: boolean;
}) {
  const shown = seeds.slice(-MAX_ORBIT);
  const sparks = Math.round((discovery / 0.8) * MAX_SPARKS);
  const size = shown.length > 6 ? 58 : shown.length > 3 ? 70 : 84;

  return (
    <div className="st-pulse ps-orbit" aria-hidden="true">
      <div className="ps-orbit__field">
        <div className="ps-orbit__spin">
          {Array.from({ length: MAX_SPARKS }, (_, index) => {
            const angle = index * GOLDEN_ANGLE;
            const radius = 44 + (index % 3) * 4;
            const visible = index < sparks;
            return (
              <motion.span
                key={index}
                initial={false}
                animate={{
                  x: busy
                    ? 0
                    : `${(Math.cos(angle) * radius * 3).toFixed(1)}px`,
                  y: busy
                    ? 0
                    : `${(Math.sin(angle) * radius * 3).toFixed(1)}px`,
                  scale: visible ? 1 : 0,
                }}
                transition={{
                  ...SPRING.soft,
                  delay: busy ? index * 0.02 : index * 0.012,
                }}
                className="absolute left-1/2 top-1/2 h-1.5 w-1.5 rounded-full bg-[#ffb27d]"
                style={{ boxShadow: '0 0 12px 2px rgba(255, 150, 90, 0.8)' }}
              />
            );
          })}
          <AnimatePresence>
            {shown.map((seed, index) => {
              const angle = (index / shown.length) * Math.PI * 2 - Math.PI / 2;
              const radius = orbitRadius(index, shown.length, orderMode) * 3.4;
              return (
                <motion.div
                  key={seed.id}
                  initial={{ x: 0, y: 260, scale: 0.4, opacity: 0 }}
                  animate={{
                    x: busy ? 0 : Math.cos(angle) * radius,
                    y: busy ? 0 : Math.sin(angle) * radius,
                    scale: busy ? 0.12 : 1,
                    rotate: busy ? 540 : 0,
                    opacity: 1,
                  }}
                  exit={{ x: 0, y: 0, scale: 0, opacity: 0 }}
                  transition={
                    busy
                      ? { duration: 0.7, ease: [0.6, 0, 0.8, 0.2] }
                      : { ...SPRING.soft, delay: index * 0.02 }
                  }
                  className="absolute left-1/2 top-1/2"
                  style={{
                    width: size,
                    height: size,
                    marginLeft: size / -2,
                    marginTop: size / -2,
                  }}
                >
                  <div
                    className="ps-orbit__upright overflow-hidden rounded-full"
                    style={{ boxShadow: '0 12px 30px -8px rgba(0,0,0,0.7)' }}
                  >
                    <Cover
                      title={seed.name}
                      src={seed.coverSrc}
                      size="fill"
                      className="rounded-none"
                    />
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
        <motion.div
          className="absolute inset-0"
          animate={{ scale: busy ? 1.7 : 1 }}
          transition={busy ? { duration: 0.7, delay: 0.35 } : SPRING.bouncy}
        >
          <div className="st-pulse ps-orbit__disc" />
        </motion.div>
      </div>
      <AnimatePresence>
        {shown.length === 0 && !busy ? (
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-x-6 bottom-6 text-center text-[15px]"
          >
            Tippe unten auf Cover, sie kommen in die Umlaufbahn.
          </motion.p>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
