import type { PlayHistoryItem } from '@sonora/core';
import {
  animate,
  AnimatePresence,
  motion,
  type MotionValue,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import { useRef, useState } from 'react';
import { Cover } from '../../design-system/components.js';
import { useCoverPalette } from '../../studio/CatalogParts.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';
import { describeDay, describeTime, timeMachinePose } from './time-machine.js';

/** So weit wird um die vorderste Karte herum gezeichnet. */
const VISIBLE_AHEAD = 7;

function MachineCard({
  item,
  index,
  position,
  isFront,
  onTap,
}: {
  item: PlayHistoryItem;
  index: number;
  position: MotionValue<number>;
  isFront: boolean;
  onTap: () => void;
}) {
  const x = useTransform(
    position,
    (p) => `${timeMachinePose(index - p).x.toFixed(2)}%`,
  );
  const y = useTransform(
    position,
    (p) => `${timeMachinePose(index - p).y.toFixed(2)}%`,
  );
  const z = useTransform(position, (p) => timeMachinePose(index - p).z);
  const rotateY = useTransform(
    position,
    (p) => timeMachinePose(index - p).rotateY,
  );
  const opacity = useTransform(
    position,
    (p) => timeMachinePose(index - p).opacity,
  );
  return (
    <motion.div
      className="hs-machine__card"
      style={{ x, y, z, rotateY, opacity, zIndex: 500 - index }}
    >
      <motion.button
        type="button"
        tabIndex={isFront ? 0 : -1}
        aria-label={`${item.track.title} abspielen`}
        onTap={onTap}
        whileTap={{ scale: 0.95 }}
        transition={SPRING.bouncy}
        className="st-focus block h-full w-full cursor-pointer rounded-[18px]"
      >
        <span className="hs-machine__face">
          <Cover
            title={item.track.title}
            src={trackCoverUrl(item.track, '256')}
            size="fill"
            className="rounded-none"
          />
        </span>
      </motion.button>
    </motion.div>
  );
}

/** Zeitmaschine: Nach links ziehen führt Karte für Karte in die Vergangenheit. */
export function TimeMachine({
  items,
  artistOf,
  onPlay,
}: {
  items: readonly PlayHistoryItem[];
  artistOf: (item: PlayHistoryItem) => string;
  onPlay: (item: PlayHistoryItem) => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const last = items.length - 1;
  const position = useMotionValue(0);
  const [front, setFront] = useState(0);
  const panRef = useRef({ from: 0, movedAt: 0 });
  useMotionValueEvent(position, 'change', (value) => {
    const next = Math.max(0, Math.min(last, Math.round(value)));
    if (next !== front) {
      setFront(next);
      triggerHapticFeedback(4);
    }
  });
  const active = items[Math.min(front, last)];
  const palette = useCoverPalette(
    active ? trackCoverUrl(active.track, '256') : null,
    active?.track.title ?? '',
  );
  if (!active) return null;
  const playedAt = new Date(active.entry.playedAt);
  const dayLabel = describeDay(playedAt, new Date());

  function settle(target: number) {
    animate(
      position,
      Math.max(0, Math.min(last, Math.round(target))),
      reduceMotion ? { duration: 0 } : SPRING.soft,
    );
  }

  return (
    <section aria-label="Zeitmaschine" className="relative">
      <AnimatePresence>
        <motion.div
          key={`${palette.mesh1Hex}${palette.mesh2Hex}`}
          aria-hidden="true"
          className="hs-wash"
          initial={{ opacity: 0 }}
          animate={{ opacity: 0.6 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.9 }}
          style={{
            background: `radial-gradient(40% 55% at 42% 55%, ${palette.mesh1Hex}, transparent), radial-gradient(34% 50% at 66% 30%, ${palette.mesh2Hex}, transparent)`,
          }}
        />
      </AnimatePresence>
      <motion.div
        className="hs-machine"
        data-no-sheet-swipe="true"
        onDragStartCapture={(event) => {
          event.preventDefault();
        }}
        onPanStart={() => {
          position.stop();
          panRef.current.from = position.get();
        }}
        onPan={(_, info) => {
          panRef.current.movedAt = Date.now();
          const raw = panRef.current.from - info.offset.x / 90;
          position.set(
            raw < 0 ? raw * 0.2 : raw > last ? last + (raw - last) * 0.2 : raw,
          );
        }}
        onPanEnd={(_, info) => {
          settle(position.get() - info.velocity.x * 0.0035);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') settle(front - 1);
          if (event.key === 'ArrowRight') settle(front + 1);
        }}
      >
        {items.map((item, index) =>
          index >= front - 2 && index <= front + VISIBLE_AHEAD ? (
            <MachineCard
              key={item.entry.id}
              item={item}
              index={index}
              position={position}
              isFront={index === front}
              onTap={() => {
                if (Date.now() - panRef.current.movedAt < 200) return;
                if (index === front) onPlay(item);
                else settle(index);
              }}
            />
          ) : null,
        )}
      </motion.div>
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
        <div className="min-w-0">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.p
              key={dayLabel}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -14 }}
              transition={SPRING.snappy}
              className="text-[15px] font-medium text-[var(--st-text-2)]"
            >
              {dayLabel}
            </motion.p>
          </AnimatePresence>
          <p className="truncate text-[17px] font-semibold">
            {active.track.title}
          </p>
          <p className="truncate text-[14px] text-[var(--st-text-2)]">
            {artistOf(active)}
          </p>
        </div>
        <p className="st-display st-tabular text-[48px] font-bold leading-none sm:text-[64px]">
          {describeTime(playedAt)}
        </p>
      </div>
      {last > 0 ? (
        <input
          type="range"
          min={0}
          max={last}
          step={1}
          value={front}
          aria-label="Durch den Verlauf blättern"
          aria-valuetext={`${dayLabel}, ${describeTime(playedAt)}, ${active.track.title}`}
          onChange={(event) => {
            settle(Number(event.target.value));
          }}
          className="sn-slider st-tool-slider mt-3"
          style={{
            ['--sn-slider-pct' as string]: `${((front / last) * 100).toFixed(2)}%`,
          }}
        />
      ) : null}
    </section>
  );
}
