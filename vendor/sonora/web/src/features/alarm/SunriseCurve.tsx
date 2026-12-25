import { ALARM_START_VOLUME, alarmVolumeAt } from '@sonora/core';
import { motion, useReducedMotion } from 'motion/react';
import { SPRING } from '../../studio/motion.js';

const POINTS = 24;
const LONGEST = 30;
const WIDTH = 320;
const HEIGHT = 120;

/** Wie es lauter wird: Die Kurve wächst mit Dauer und Ziel, ein Licht läuft mit. */
export function SunriseCurve({
  volume,
  fadeMinutes,
}: {
  volume: number;
  fadeMinutes: number;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const reach = 26 + (Math.min(LONGEST, fadeMinutes) / LONGEST) * (WIDTH - 90);
  // Gestaucht, weil sich das Wecken im unteren Drittel abspielt.
  const y = (level: number) =>
    HEIGHT - 6 - Math.sqrt(level / 100) * (HEIGHT - 16);
  const rise = Array.from({ length: POINTS + 1 }, (_, i) => {
    const level = alarmVolumeAt(i, POINTS, volume);
    return `L${((i / POINTS) * reach).toFixed(1)} ${y(level).toFixed(1)}`;
  }).join('');
  const line = `M0 ${y(ALARM_START_VOLUME).toFixed(1)}${rise}L${String(WIDTH)} ${y(volume).toFixed(1)}`;
  const transition = reduceMotion ? { duration: 0 } : SPRING.soft;
  return (
    <svg
      viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
      aria-hidden="true"
      className="alarm-curve"
    >
      <defs>
        <linearGradient id="alarm-dawn" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#7a4a86" />
          <stop offset="0.5" stopColor="#ff8f63" />
          <stop offset="1" stopColor="#ffd98a" />
        </linearGradient>
      </defs>
      <motion.path
        initial={false}
        animate={{ d: `${line}V${String(HEIGHT)}H0z` }}
        transition={transition}
        fill="url(#alarm-dawn)"
        opacity={0.24}
      />
      <motion.path
        initial={false}
        animate={{ d: line }}
        transition={transition}
        fill="none"
        stroke="url(#alarm-dawn)"
        strokeWidth={4}
        strokeLinecap="round"
      />
      {reduceMotion ? null : (
        <circle r="6" fill="#fff6e0" className="alarm-curve__light">
          <animateMotion dur="5s" repeatCount="indefinite" path={line} />
        </circle>
      )}
    </svg>
  );
}
