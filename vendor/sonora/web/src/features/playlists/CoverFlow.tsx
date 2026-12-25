import type { Track } from '@sonora/core';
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
import { type ReactNode, useRef, useState } from 'react';
import { launchCoverFlight } from '../../components/CoverFlight.js';
import { useCoverPalette } from '../../studio/CatalogParts.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { pickCollageTracks, trackCoverUrl } from './playlist-helpers.js';

export interface FlowItem {
  id: string;
  name: string;
  hint: string;
  tracks: readonly Track[];
  cover: ReactNode;
}

const CARD = 'min(54vw, 250px)';

/** Lage einer Karte je nach Abstand zur Mitte (in Karten, auch Bruchteile). */
export function flowPose(distance: number): {
  x: number;
  rotateY: number;
  z: number;
  opacity: number;
} {
  const near = Math.max(-1, Math.min(1, distance));
  const beyond = distance - near;
  return {
    x: near * 74 + beyond * 34,
    rotateY: near === 0 ? 0 : near * -58,
    z: Math.abs(near) * -130 - Math.abs(beyond) * 40,
    opacity: Math.max(0, 1 - Math.max(0, Math.abs(distance) - 2.5)),
  };
}

function FlowCard({
  item,
  index,
  position,
  isCenter,
  onTap,
}: {
  item: FlowItem;
  index: number;
  position: MotionValue<number>;
  isCenter: boolean;
  onTap: (element: HTMLElement) => void;
}) {
  const x = useTransform(
    position,
    (p) => `${flowPose(index - p).x.toFixed(2)}%`,
  );
  const rotateY = useTransform(position, (p) => flowPose(index - p).rotateY);
  const z = useTransform(position, (p) => flowPose(index - p).z);
  const opacity = useTransform(position, (p) => flowPose(index - p).opacity);
  const zIndex = useTransform(position, (p) =>
    Math.round(100 - Math.abs(index - p) * 10),
  );
  return (
    <motion.div
      className="ps-flow__card"
      style={{ x, rotateY, z, opacity, zIndex }}
    >
      <motion.button
        type="button"
        tabIndex={isCenter ? 0 : -1}
        aria-label={`${item.name} öffnen`}
        onTap={(event) => {
          const target = event.target;
          if (target instanceof Element) {
            const button = target.closest('button');
            if (button) onTap(button);
          }
        }}
        initial={{ y: 60, scale: 0.8, opacity: 0 }}
        animate={{ y: 0, scale: 1, opacity: 1 }}
        transition={{ ...SPRING.soft, delay: Math.min(0.4, index * 0.06) }}
        whileTap={{ scale: 0.95 }}
        className="st-focus block h-full w-full cursor-pointer rounded-[18px]"
      >
        <span className="ps-flow__face">{item.cover}</span>
      </motion.button>
    </motion.div>
  );
}

/** Coverregal: mit dem Finger durchschieben, die Mitte antippen öffnet. */
export function CoverFlow({
  items,
  onOpen,
}: {
  items: readonly FlowItem[];
  onOpen: (item: FlowItem) => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const start = Math.min(1, items.length - 1);
  const position = useMotionValue(start);
  const [center, setCenter] = useState(start);
  const panRef = useRef({ from: start, movedAt: 0 });
  useMotionValueEvent(position, 'change', (value) => {
    const next = Math.max(0, Math.min(items.length - 1, Math.round(value)));
    if (next !== center) {
      setCenter(next);
      triggerHapticFeedback(4);
    }
  });
  const active = items[Math.min(center, items.length - 1)];
  const lead = active ? pickCollageTracks(active.tracks)[0] : undefined;
  const palette = useCoverPalette(
    lead ? trackCoverUrl(lead, '256') : null,
    active?.name ?? '',
  );

  function settle(target: number) {
    const next = Math.max(0, Math.min(items.length - 1, Math.round(target)));
    animate(position, next, reduceMotion ? { duration: 0 } : SPRING.soft);
  }

  return (
    <section aria-label="Zuletzt geändert" className="relative">
      <AnimatePresence>
        <motion.div
          key={`${palette.mesh1Hex}${palette.mesh2Hex}`}
          aria-hidden="true"
          className="ps-aura"
          initial={{ opacity: 0 }}
          animate={{ opacity: 0.75 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.9 }}
          style={{
            background: `radial-gradient(48% 62% at 34% 40%, ${palette.mesh1Hex}, transparent), radial-gradient(44% 58% at 68% 48%, ${palette.mesh2Hex}, transparent)`,
          }}
        />
      </AnimatePresence>
      <motion.div
        className="ps-flow"
        style={{ ['--ps-card' as string]: CARD }}
        data-no-sheet-swipe="true"
        onDragStartCapture={(event) => {
          // Sonst zieht der Browser mit der Maus das Bild statt des Regals.
          event.preventDefault();
        }}
        onPanStart={() => {
          position.stop();
          panRef.current.from = position.get();
        }}
        onPan={(event, info) => {
          const width =
            event.target instanceof Element
              ? Math.min(window.innerWidth * 0.54, 250)
              : 250;
          panRef.current.movedAt = Date.now();
          const raw = panRef.current.from - info.offset.x / (width * 0.74);
          const last = items.length - 1;
          // Am Rand zäh werden.
          position.set(
            raw < 0 ? raw * 0.3 : raw > last ? last + (raw - last) * 0.3 : raw,
          );
        }}
        onPanEnd={(_, info) => {
          settle(position.get() - info.velocity.x * 0.0011);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') settle(center - 1);
          if (event.key === 'ArrowRight') settle(center + 1);
        }}
      >
        {items.map((item, index) => (
          <FlowCard
            key={item.id}
            item={item}
            index={index}
            position={position}
            isCenter={index === center}
            onTap={(element) => {
              if (Date.now() - panRef.current.movedAt < 200) return;
              if (index !== center) {
                settle(index);
                return;
              }
              launchCoverFlight(`playlist-${item.id}`, element);
              onOpen(item);
            }}
          />
        ))}
      </motion.div>
      <div className="relative -mt-3 h-14 text-center" aria-live="polite">
        <AnimatePresence mode="popLayout" initial={false}>
          {active ? (
            <motion.div
              key={active.id}
              initial={{ opacity: 0, y: 14, filter: 'blur(6px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -14, filter: 'blur(6px)' }}
              transition={SPRING.snappy}
            >
              <p className="st-display truncate text-[22px] font-bold">
                {active.name}
              </p>
              <p className="text-[13px] text-[var(--st-text-2)]">
                {active.hint}
              </p>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </section>
  );
}
