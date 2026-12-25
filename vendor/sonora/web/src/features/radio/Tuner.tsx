import './radio.css';
import type { InternetRadioStation } from '@sonora/core';
import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { PlayPauseIcon } from '../../components/MotionPrimitives.js';
import { mixHex } from '../../studio/filter-worlds.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { describeStation, stationTint } from './radio-helpers.js';
import { SignalLine } from './SignalLine.js';

/** Abstand zweier Sender auf der Skala; steht auch in den Strichen (radio.css). */
const SPACING = 140;
const NO_SIGNAL = '#4a4a55';

/**
 * Empfänger mit Senderskala. Ziehen sucht, Loslassen rastet ein. Läuft schon
 * ein Sender, wechselt die Wiedergabe mit.
 */
export function Tuner({
  stations,
  activeId,
  isPlaying,
  onTune,
  onTogglePlay,
}: {
  stations: readonly InternetRadioStation[];
  /** Sender, der gerade im Player liegt. */
  activeId: string | null;
  isPlaying: boolean;
  /** Eingerastet auf einem anderen Sender. */
  onTune: (station: InternetRadioStation) => void;
  onTogglePlay: (station: InternetRadioStation) => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const last = Math.max(0, stations.length - 1);
  const activeIndex = stations.findIndex((item) => item.id === activeId);
  const position = useMotionValue(Math.max(0, activeIndex));
  const [index, setIndex] = useState(Math.max(0, activeIndex));
  const panRef = useRef({ from: 0, movedAt: 0 });
  const x = useTransform(position, (value) => -value * SPACING);
  const light = useTransform(position, (value) => {
    const low = Math.max(0, Math.min(last, Math.floor(value)));
    const from = stations[low];
    const to = stations[Math.min(last, low + 1)];
    if (!from || !to) return NO_SIGNAL;
    return mixHex(stationTint(from.name), stationTint(to.name), value - low);
  });
  useMotionValueEvent(position, 'change', (value) => {
    const next = Math.max(0, Math.min(last, Math.round(value)));
    if (next !== index) {
      setIndex(next);
      triggerHapticFeedback(5);
    }
  });

  function glideTo(target: number) {
    animate(
      position,
      target,
      reduceMotion ? { duration: 0 } : { ...SPRING.snappy },
    );
  }

  function settle(target: number) {
    const next = Math.max(0, Math.min(last, Math.round(target)));
    glideTo(next);
    const station = stations[next];
    if (station && station.id !== activeId) onTune(station);
  }

  // Startet ein Sender anderswo (Liste, Suche), folgt die Skala.
  useEffect(() => {
    if (activeIndex >= 0) glideTo(activeIndex);
  }, [activeIndex]);

  const station = stations[Math.min(index, last)];
  const isLive = Boolean(station && station.id === activeId && isPlaying);

  return (
    <section aria-label="Empfänger" className="rd-set">
      <motion.div
        aria-hidden="true"
        className="st-pulse rd-set__light"
        style={{ ['--rd-light' as string]: light }}
      />
      <div className="relative flex min-h-[132px] flex-col items-center justify-end px-5 pt-9 text-center">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={station?.id ?? 'leer'}
            initial={{ opacity: 0, y: 26, filter: 'blur(8px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -26, filter: 'blur(8px)' }}
            transition={SPRING.snappy}
            className="w-full"
          >
            <p className="st-display text-balance break-words text-[34px] font-bold leading-[1.06] sm:text-[52px]">
              {station?.name ?? 'Noch kein Sender'}
            </p>
            <p className="mt-2 text-[15px] text-[#c9c9d2]">
              {station
                ? describeStation(station)
                : 'Such dir unten einen aus oder trag einen eigenen ein.'}
            </p>
          </motion.div>
        </AnimatePresence>
      </div>
      <SignalLine
        position={position}
        count={stations.length}
        isPlaying={isLive}
      />
      {station ? (
        <>
          <div className="relative flex justify-center pb-7">
            <motion.button
              type="button"
              aria-label={
                isLive ? `${station.name} anhalten` : `${station.name} hören`
              }
              onClick={() => {
                onTogglePlay(station);
              }}
              whileTap={{ scale: 0.88 }}
              transition={SPRING.bouncy}
              className="st-focus flex h-[72px] w-[72px] cursor-pointer items-center justify-center rounded-full bg-[#f4f4f2] text-[#0b0b0d]"
            >
              <PlayPauseIcon isPlaying={isLive} className="h-7 w-7" />
            </motion.button>
          </div>
          <motion.div
            className="rd-dial"
            data-no-sheet-swipe="true"
            onPanStart={() => {
              position.stop();
              panRef.current.from = position.get();
            }}
            onPan={(_, info) => {
              panRef.current.movedAt = Date.now();
              const raw = panRef.current.from - info.offset.x / SPACING;
              position.set(
                raw < 0
                  ? raw * 0.3
                  : raw > last
                    ? last + (raw - last) * 0.3
                    : raw,
              );
            }}
            onPanEnd={(_, info) => {
              settle(position.get() - info.velocity.x * 0.0016);
            }}
          >
            <motion.div className="rd-dial__strip" style={{ x }}>
              <span
                aria-hidden="true"
                className="rd-dial__ticks"
                style={{ left: -SPACING * 6, width: (last + 12) * SPACING }}
              />
              {stations.map((item, at) => (
                <motion.button
                  key={item.id}
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  className="rd-dial__station"
                  style={{ left: at * SPACING }}
                  animate={{ opacity: at === index ? 1 : 0.55 }}
                  onClick={() => {
                    if (Date.now() - panRef.current.movedAt > 200) settle(at);
                  }}
                >
                  <span className="line-clamp-2 break-words">{item.name}</span>
                </motion.button>
              ))}
            </motion.div>
            <span aria-hidden="true" className="st-pulse rd-dial__needle" />
            <input
              type="range"
              className="sr-only"
              min={0}
              max={last}
              step={1}
              value={index}
              aria-label="Sender wählen"
              aria-valuetext={station.name}
              onChange={(event) => {
                settle(Number(event.target.value));
              }}
            />
          </motion.div>
        </>
      ) : null}
    </section>
  );
}
