import { motion } from 'motion/react';
import { SPRING, staggerDelay } from './motion.js';

/** Farbklang je Stimmung: warm und wach, kühl und ruhig, gedämpft, nächtlich. */
const MOOD_FIELDS: readonly { base: string; glow: string }[] = [
  { base: '#7a2414', glow: '#f07a3c' },
  { base: '#123c44', glow: '#5fb7b0' },
  { base: '#4a3a12', glow: '#d9b45a' },
  { base: '#231f4d', glow: '#7d7fe0' },
  { base: '#4a1a36', glow: '#d96f98' },
  { base: '#1c3d22', glow: '#86b86a' },
];

/** Feste Farben für die Stimmungen des Servers, unabhängig von der Reihenfolge. */
export const MOOD_FIELD_BY_ID: Readonly<Record<string, number>> = {
  energetic: 0,
  chill: 1,
  upbeat: 2,
  melancholic: 3,
};

/** Farbfeld für Stimmungen und Genres. Das Licht wandert beim Berühren. */
export function MoodTile({
  index,
  label,
  detail,
  disabled,
  onClick,
}: {
  index: number;
  label: string;
  detail: string;
  disabled?: boolean | undefined;
  onClick: () => void;
}) {
  const field = MOOD_FIELDS[index % MOOD_FIELDS.length] ?? {
    base: '#231f4d',
    glow: '#7d7fe0',
  };
  return (
    <motion.button
      type="button"
      disabled={disabled}
      onClick={onClick}
      initial="rest"
      whileInView="shown"
      whileTap="pressed"
      viewport={{ once: true }}
      variants={{
        rest: { opacity: 0, y: 16 },
        shown: { opacity: 1, y: 0, scale: 1 },
        pressed: { scale: 0.96 },
      }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
      className="st-focus relative flex h-[112px] min-w-0 cursor-pointer flex-col justify-end overflow-hidden rounded-[20px] p-3.5 text-left disabled:opacity-45 sm:h-[132px] sm:p-4"
      style={{ background: field.base, color: '#f4f4f2' }}
    >
      <motion.span
        aria-hidden="true"
        variants={{
          rest: { x: '18%', y: '-34%', scale: 0.8 },
          shown: { x: '34%', y: '-34%', scale: 1 },
          pressed: { x: '6%', y: '-6%', scale: 1.5 },
        }}
        transition={SPRING.soft}
        className="absolute inset-0 rounded-full"
        style={{
          background: `radial-gradient(closest-side, ${field.glow}, transparent)`,
        }}
      />
      <span className="relative line-clamp-2 text-[16px] font-semibold leading-tight">
        {label}
      </span>
      <span className="st-tabular relative mt-1 block text-[13px] opacity-80">
        {detail}
      </span>
    </motion.button>
  );
}
