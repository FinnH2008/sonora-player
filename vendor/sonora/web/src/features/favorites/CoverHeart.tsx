import './heart.css';
import { AnimatePresence, motion } from 'motion/react';
import { Cover } from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';
import { fillHeart, HEART_COLUMNS, HEART_ROWS } from './heart.js';

export interface HeartItem {
  id: string;
  title: string;
  src: string | null;
}

/** Aus welcher Richtung ein Cover ins Herz fliegt (fest je Feld). */
function scatter(row: number, column: number): { x: number; y: number } {
  return { x: (column - 4) * 70, y: (row - 3) * 60 + 90 };
}

/** Reine Dekoration: Alles, was hier zu sehen ist, steht auch in den Listen. */
export function CoverHeart({
  items,
  playingId,
  isPlaying,
}: {
  items: readonly HeartItem[];
  playingId: string | null;
  isPlaying: boolean;
}) {
  const isLive = isPlaying && items.some((item) => item.id === playingId);
  return (
    <div
      aria-hidden="true"
      className={`fv-heart ${isLive ? 'fv-heart--live' : ''}`}
    >
      <div className="st-pulse fv-heart__light" />
      <AnimatePresence>
        {fillHeart(items).map(({ key, item, cell }) => (
          <motion.div
            key={key}
            className="fv-heart__cell"
            initial={{
              ...scatter(cell.row, cell.column),
              opacity: 0,
              scale: 0.3,
              rotate: (cell.column - 4) * 14,
            }}
            animate={{
              x: 0,
              y: 0,
              opacity: 1,
              scale: 1,
              rotate: 0,
              left: `${((cell.column / HEART_COLUMNS) * 100).toFixed(3)}%`,
              top: `${((cell.row / HEART_ROWS) * 100).toFixed(3)}%`,
            }}
            exit={{
              y: 220,
              opacity: 0,
              rotate: 50,
              transition: { duration: 0.5, ease: 'easeIn' },
            }}
            transition={{ ...SPRING.soft, delay: cell.reach * 0.35 }}
          >
            <span
              className="st-pulse fv-heart__beat"
              data-now={isLive && item.id === playingId}
              style={{ ['--fv-reach' as string]: cell.reach.toFixed(2) }}
            >
              <Cover
                title={item.title}
                src={item.src}
                size="fill"
                className="rounded-none"
              />
            </span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
