import './collections.css';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { Cover } from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';
import { type CollectionCard, fanAngle } from './collection-helpers.js';

const EMPTY_CARDS: readonly CollectionCard[] = ['a', 'b', 'c'].map((id) => ({
  id,
  title: '',
  subtitle: '',
  src: null,
  round: false,
}));

/**
 * Karten einer Sammlung als Fächer. Er geht auf, sobald er zu sehen ist; mit
 * `onOpenCard` hebt sich die Karte unter dem Zeiger. Dekorativ: Alle Einträge
 * stehen auch als Liste auf der Seite.
 */
export function CollectionFan({
  cards,
  max,
  spread,
  onOpenCard,
}: {
  cards: readonly CollectionCard[];
  max: number;
  spread: number;
  onOpenCard?: ((id: string) => void) | undefined;
}) {
  const [raised, setRaised] = useState<string | null>(null);
  const isEmpty = cards.length === 0;
  const shown = isEmpty ? EMPTY_CARDS : cards.slice(0, max);
  // Wenige Karten brauchen keinen weiten Fächer.
  const width = Math.min(spread, shown.length * 14);
  return (
    <motion.div
      aria-hidden="true"
      className={`cl-fan ${isEmpty ? 'cl-fan--empty' : ''}`}
      initial="closed"
      whileInView="open"
      viewport={{ once: true, amount: 0.3 }}
      onPointerLeave={() => {
        setRaised(null);
      }}
    >
      <AnimatePresence>
        {shown.map((card, index) => (
          <motion.div
            key={card.id}
            className="cl-fan__card"
            variants={{
              closed: { rotate: 0, y: 60, scale: 0.7, opacity: 0 },
              open: {
                rotate: fanAngle(index, shown.length, width),
                y: raised === card.id ? '-16%' : 0,
                scale: raised === card.id ? 1.08 : 1,
                opacity: 1,
                transition: { ...SPRING.soft, delay: index * 0.045 },
              },
            }}
            exit={{ y: 120, opacity: 0, transition: { duration: 0.25 } }}
            style={{ zIndex: raised === card.id ? 20 : index }}
            onPointerEnter={() => {
              if (onOpenCard) setRaised(card.id);
            }}
            onClick={() => {
              onOpenCard?.(card.id);
            }}
          >
            <span
              className="st-pulse cl-fan__sway"
              style={{ ['--cl-i' as string]: String(index) }}
            >
              {isEmpty ? null : (
                <Cover
                  title={card.title}
                  src={card.src}
                  size="fill"
                  className="rounded-none"
                />
              )}
            </span>
          </motion.div>
        ))}
      </AnimatePresence>
    </motion.div>
  );
}
