import { motion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { LAYOUT_ID, SPRING } from './motion.js';

export interface LibrarySegment<T extends string> {
  id: T;
  label: string;
  count?: string | undefined;
}

/**
 * Wischbare Segmentleiste der Mediathek. Die Pille gleitet zwischen den
 * Bereichen, der aktive Bereich scrollt automatisch in Sicht.
 */
export function LibrarySegments<T extends string>({
  segments,
  activeId,
  onSelect,
  ariaLabel = 'Mediathek-Bereiche',
}: {
  segments: readonly LibrarySegment<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  ariaLabel?: string;
}) {
  const navRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const nav = navRef.current;
    // Über das Attribut suchen: motion.button folgt einem wechselnden ref nicht.
    const el = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    // Nur die Leiste bewegen: scrollIntoView bricht ab, sobald die Seite
    // beim Bereichswechsel selbst scrollt.
    if (el && nav && typeof nav.scrollTo === 'function') {
      nav.scrollTo({
        left: el.offsetLeft - (nav.clientWidth - el.offsetWidth) / 2,
        behavior: 'smooth',
      });
    }
  }, [activeId]);

  return (
    <nav
      ref={navRef}
      aria-label={ariaLabel}
      data-no-sheet-swipe="true"
      className="-mx-4 mb-5 overflow-x-auto px-4 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 [&::-webkit-scrollbar]:hidden"
    >
      <div className="flex w-max gap-1">
        {segments.map((segment, index) => {
          const active = segment.id === activeId;
          return (
            <motion.button
              key={segment.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                onSelect(segment.id);
              }}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                ...SPRING.soft,
                delay: Math.min(0.24, index * 0.03),
              }}
              whileTap={{ scale: 0.94 }}
              className="relative flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold"
              style={{
                color: active ? 'var(--st-bg)' : 'var(--st-text-2)',
                transition: 'color 240ms ease',
              }}
            >
              {active ? (
                <motion.span
                  layoutId={LAYOUT_ID.segmentIndicator}
                  transition={SPRING.snappy}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-[var(--st-text)]"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full border border-[var(--st-hairline)]"
                />
              )}
              <span className="relative">{segment.label}</span>
              {segment.count ? (
                <span
                  className="st-tabular relative text-[11px] font-medium"
                  style={{ opacity: 0.6 }}
                >
                  {segment.count}
                </span>
              ) : null}
            </motion.button>
          );
        })}
      </div>
    </nav>
  );
}
