import { motion } from 'motion/react';
import { ForwardIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { starCss } from './galaxy-camera.js';
import './galaxy-door.css';

/** Zwei Spiralarme aus Sternen, außen lockerer als innen. */
const SPIRAL = Array.from({ length: 320 }, (_, i) => {
  const along = i / 320;
  const angle = along * 7.4 + (i % 2) * Math.PI + Math.sin(i * 12.9) * 0.34;
  const radius = 6 + along ** 0.8 * 90 + Math.sin(i * 7.7) * 5;
  return {
    x: Math.round(Math.cos(angle) * radius * 10) / 10,
    y: Math.round(Math.sin(angle) * radius * 10) / 10,
    r: Math.round((0.3 + Math.abs(Math.sin(i * 3.1)) * 0.75) * 10) / 10,
    color: starCss(0.5 + Math.cos(angle) * (0.15 + along * 0.4)),
  };
});

/** Eingang zur Musik-Galaxie auf der Startseite: Sie dreht sich schon. */
export function GalaxyDoor({ onOpen }: { onOpen: () => void }) {
  return (
    <motion.button
      type="button"
      onClick={onOpen}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      whileTap={{ scale: 0.98 }}
      transition={SPRING.soft}
      className="galaxy-door st-focus"
      data-theme="dark"
    >
      <span aria-hidden="true" className="st-pulse galaxy-door__sky">
        <svg viewBox="-100 -100 200 200">
          {SPIRAL.map((dot, i) => (
            <circle key={i} cx={dot.x} cy={dot.y} r={dot.r} fill={dot.color} />
          ))}
        </svg>
      </span>
      <span className="relative min-w-0">
        <span className="st-display block text-[24px] font-bold leading-tight sm:text-[30px]">
          Flieg durch deine Musik
        </span>
        <span className="mt-1 block text-[15px] text-white/75">
          Jeder Titel ist ein Stern
        </span>
      </span>
      <ForwardIcon size={22} className="relative ml-auto shrink-0" />
    </motion.button>
  );
}
