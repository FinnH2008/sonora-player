import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { SPRING } from '../../studio/motion.js';

/** Abschnitt der Verwaltung: Erklärung links, Bedienung rechts. */
export function AdminBlock({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <motion.section
      aria-labelledby={id}
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING.glide}
      className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-12"
    >
      <div>
        <h2 id={id} className="st-display text-[24px] font-bold leading-tight">
          {title}
        </h2>
        <p className="mt-1 max-w-[44ch] text-[15px] text-[var(--st-text-2)]">
          {hint}
        </p>
      </div>
      <div className="min-w-0">{children}</div>
    </motion.section>
  );
}
