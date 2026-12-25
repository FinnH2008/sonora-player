import { AnimatePresence, motion } from 'motion/react';
import type { CSSProperties } from 'react';
import { Cover } from '../../design-system/components.js';
import { VoteIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';
import { columnHeight, type Contender, personColor } from './party-model.js';
import { PersonBadge } from './PartyParts.js';

const MAX_BADGES = 3;

function votesLabel(count: number): string {
  return count === 1 ? '1 Stimme' : `${String(count)} Stimmen`;
}

/** Stimme geben oder zurückziehen. Die Zahl rollt in die neue Richtung. */
export function VoteButton({
  title,
  count,
  isMine,
  color,
  onVote,
}: {
  title: string;
  count: number;
  isMine: boolean;
  /** Eigene Farbe, sobald die Stimme abgegeben ist. */
  color: string | null;
  onVote: (isOn: boolean) => void;
}) {
  return (
    <motion.button
      type="button"
      aria-pressed={isMine}
      aria-label={`Für „${title}“ stimmen, ${votesLabel(count)}`}
      onClick={() => {
        onVote(!isMine);
      }}
      initial={false}
      animate={{ scale: isMine ? [1, 1.18, 1] : 1 }}
      whileTap={{ scale: 0.84 }}
      transition={isMine ? { duration: 0.32 } : SPRING.snappy}
      className="st-focus flex h-11 min-w-[68px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full px-3 text-[16px] font-bold transition-colors duration-200"
      style={
        isMine && color
          ? { background: color, color: '#0b0b0e' }
          : { background: 'var(--st-fill)' }
      }
    >
      <motion.span
        aria-hidden="true"
        initial={false}
        animate={{ y: isMine ? -2 : 0 }}
        transition={SPRING.bouncy}
      >
        <VoteIcon size={18} />
      </motion.span>
      <span
        aria-hidden="true"
        className="st-tabular relative inline-block h-6 min-w-[1ch] overflow-hidden leading-6"
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={count}
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -20, opacity: 0 }}
            transition={SPRING.snappy}
            className="block"
          >
            {count}
          </motion.span>
        </AnimatePresence>
      </span>
    </motion.button>
  );
}

/** Wer schon gestimmt hat, als kleine Marken. */
export function VoterBadges({ voters }: { voters: Contender['voters'] }) {
  return (
    <span aria-hidden="true" className="hidden shrink-0 items-center sm:flex">
      <AnimatePresence initial={false} mode="popLayout">
        {voters.slice(-MAX_BADGES).map((voter, index) => (
          <motion.span
            key={voter.key}
            layout
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            exit={{ scale: 0 }}
            transition={SPRING.bouncy}
            style={{ marginLeft: index === 0 ? 0 : -8 }}
          >
            <PersonBadge name={voter.name} size={24} />
          </motion.span>
        ))}
      </AnimatePresence>
    </span>
  );
}

/**
 * Rennen auf dem Großbild. Jede Stimme ist ein Stück Licht in der Farbe der
 * Person und hebt das Cover an; wer überholt, tauscht den Platz.
 */
export function VoteRace({
  contenders,
  canVote,
}: {
  contenders: readonly Contender[];
  canVote: boolean;
}) {
  const highest = Math.max(0, ...contenders.map((item) => item.voters.length));
  return (
    <section aria-label="Abstimmung">
      <p className="text-[clamp(16px,1.5vw,22px)] text-[#f4f4f2]/75">
        {highest === 0 && canVote
          ? 'Was kommt als Nächstes? Stimmt am Handy ab.'
          : 'Was kommt als Nächstes?'}
      </p>
      <ol className="party-race">
        <AnimatePresence initial={false} mode="popLayout">
          {contenders.map(({ key, track, voters }, index) => (
            <motion.li
              key={key}
              layout
              aria-label={`${track.title}, ${votesLabel(voters.length)}`}
              initial={{ opacity: 0, y: 60 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -120, scale: 1.2 }}
              transition={SPRING.glide}
              className="party-race__lane"
            >
              <div className="party-race__shaft">
                <motion.div
                  className="party-race__cover"
                  animate={{ scale: index === 0 && highest > 0 ? 1.1 : 1 }}
                  transition={SPRING.bouncy}
                >
                  <Cover
                    title={track.title}
                    src={trackCoverUrl(track, '256')}
                    size="fill"
                  />
                </motion.div>
                <div
                  className="party-race__column"
                  style={
                    {
                      '--race-share': columnHeight(voters.length, highest),
                    } as CSSProperties
                  }
                >
                  <AnimatePresence initial={false}>
                    {[...voters].reverse().map((voter) => (
                      <motion.span
                        key={voter.key}
                        initial={{ flexGrow: 0, opacity: 0 }}
                        animate={{ flexGrow: 1, opacity: 1 }}
                        exit={{ flexGrow: 0, opacity: 0 }}
                        transition={SPRING.soft}
                        style={{ background: personColor(voter.name) }}
                      />
                    ))}
                  </AnimatePresence>
                </div>
              </div>
              <span className="party-race__title">{track.title}</span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
    </section>
  );
}
