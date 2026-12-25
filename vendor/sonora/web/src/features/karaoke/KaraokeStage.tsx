import './karaoke.css';
import { getBuiltInAudioPresetEntry, type TrackLyrics } from '@sonora/core';
import {
  AnimatePresence,
  motion,
  type MotionStyle,
  useReducedMotion,
} from 'motion/react';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PlayPauseIcon } from '../../components/MotionPrimitives.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { readPulse, syntheticBreath } from '../../studio/audio-pulse.js';
import { CloseIcon, NextIcon, PreviousIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { useScreenAwake } from '../../utils/screen-awake.js';
import {
  ballHop,
  buildPhrases,
  type KaraokeMoment,
  karaokeMoment,
  type Phrase,
  wordProgress,
} from './karaoke-model.js';
import { buildCrowd, paintStage } from './stage-painter.js';

/** So viel Stimme bleibt am Anfang, damit man die Melodie noch findet. */
const START_VOICE_PERCENT = 15;
/** Unter dieser Absenkung schaltet der Klangfilter auf Mono um. */
const MIN_REDUCTION = 0.05;
const LONG_LINE = 34;
/** Licht ist weich: Mehr Bildpunkte kosten nur Akku. */
const MAX_PIXEL_RATIO = 1;

function reductionFor(voicePercent: number): number {
  return Math.max(MIN_REDUCTION, 1 - voicePercent / 100);
}

function sameMoment(a: KaraokeMoment, b: KaraokeMoment): boolean {
  return (
    a.index === b.index && a.countIn === b.countIn && a.isOver === b.isOver
  );
}

/** Senkt die Stimme, solange die Bühne offen ist. */
function useQuietVocals(voicePercent: number): void {
  const { borrowSound, updatePresetParameter } = usePlayer();
  const voiceRef = useRef(voicePercent);
  useEffect(() => {
    const { defaultDefinition } = getBuiltInAudioPresetEntry('mono-karaoke');
    return borrowSound({
      ...defaultDefinition,
      parameters: {
        ...defaultDefinition.parameters,
        vocalReduction: reductionFor(voiceRef.current),
      },
    });
  }, [borrowSound]);
  useEffect(() => {
    if (voiceRef.current === voicePercent) return;
    voiceRef.current = voicePercent;
    updatePresetParameter('vocalReduction', reductionFor(voicePercent));
  }, [voicePercent, updatePresetParameter]);
}

/** Eine Schleife für Bühne, Wörter und Lichtpunkt. */
function useStageLoop({
  phrases,
  canvasRef,
  lineRef,
  colors,
}: {
  phrases: readonly Phrase[];
  canvasRef: RefObject<HTMLCanvasElement | null>;
  lineRef: RefObject<HTMLParagraphElement | null>;
  colors: readonly [string, string, string];
}): KaraokeMoment {
  const { getPositionSec, isPlaying } = usePlayer();
  const reduceMotion = useReducedMotion() ?? false;
  const [moment, setMoment] = useState<KaraokeMoment>(() =>
    karaokeMoment(phrases, getPositionSec() * 1000),
  );
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  useEffect(() => {
    const canvas = canvasRef.current;
    const pen = canvas?.getContext('2d');
    if (!canvas || !pen) return undefined;
    let width = 0;
    let height = 0;
    let crowd = buildCrowd(1, 1);
    const measure = () => {
      const ratio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      crowd = buildCrowd(width, height);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    measure();

    const lastEnd = phrases.at(-1)?.endMs ?? 0;
    let cheer = 0;
    let frame = 0;
    const paint = (now: number) => {
      const positionMs = getPositionSec() * 1000;
      const current = karaokeMoment(phrases, positionMs);
      setMoment((before) => (sameMoment(before, current) ? before : current));

      const measured = readPulse('--st-level');
      const level = !isPlayingRef.current
        ? 0.08
        : measured > 0.02
          ? measured
          : syntheticBreath(now).level;
      cheer += ((current.isOver ? 1 : 0) - cheer) * 0.04;
      paintStage(
        pen,
        {
          width,
          height,
          time: reduceMotion ? 0.6 : now / 1000,
          level: reduceMotion ? 0.3 : level,
          beat:
            isPlayingRef.current && !reduceMotion ? readPulse('--st-beat') : 0,
          progress: lastEnd > 0 ? Math.min(1, positionMs / lastEnd) : 0,
          cheer: reduceMotion ? 0 : cheer,
          colors,
        },
        crowd,
      );
      lightWords(lineRef.current, phrases[current.index], positionMs);
      frame = window.requestAnimationFrame(paint);
    };
    frame = window.requestAnimationFrame(paint);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [phrases, canvasRef, lineRef, colors, getPositionSec, reduceMotion]);

  return moment;
}

/** Füllt die gesungenen Wörter und setzt den Lichtpunkt darüber. */
function lightWords(
  line: HTMLElement | null,
  phrase: Phrase | undefined,
  positionMs: number,
): void {
  // Beim Zeilenwechsel hängt kurz noch die vorige Zeile hier.
  if (!line || !phrase || line.dataset['start'] !== String(phrase.startMs)) {
    return;
  }
  const words = line.querySelectorAll<HTMLElement>('.kara__word');
  phrase.words.forEach((word, index) => {
    const share = wordProgress(word, positionMs).toFixed(3);
    const node = words[index];
    if (node && node.style.getPropertyValue('--sung') !== share) {
      node.style.setProperty('--sung', share);
    }
  });
  const ball = line.querySelector<HTMLElement>('.kara__ball');
  const hop = ballHop(phrase.words, positionMs);
  const from = words[hop.from];
  const to = words[hop.to];
  if (!ball || !from || !to) return;
  const centerX = (node: HTMLElement) => node.offsetLeft + node.offsetWidth / 2;
  const x = centerX(from) + (centerX(to) - centerX(from)) * hop.along;
  const y = from.offsetTop + (to.offsetTop - from.offsetTop) * hop.along;
  const lift = from.offsetHeight * (0.14 + hop.lift * 0.34);
  ball.style.transform = `translate(${x.toFixed(1)}px, ${(y - lift).toFixed(1)}px)`;
  ball.style.opacity = positionMs > phrase.endMs ? '0' : '1';
}

export interface KaraokeStageProps {
  trackLyrics: TrackLyrics | null;
  isLoadingLyrics: boolean;
  lyricsOffsetMs: number;
  onClose: () => void;
}

/** Bühne zum Mitsingen: große Zeilen, leise Stimme, Publikum mit Lichtern. */
export function KaraokeStage({
  trackLyrics,
  isLoadingLyrics,
  lyricsOffsetMs,
  onClose,
}: KaraokeStageProps) {
  const player = usePlayer();
  const { coverPalette, currentItem, isPlaying } = player;
  const reduceMotion = useReducedMotion() ?? false;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lineRef = useRef<HTMLParagraphElement | null>(null);
  const [voice, setVoice] = useState(START_VOICE_PERCENT);
  const track = currentItem?.track ?? null;
  const phrases = useMemo(
    () =>
      trackLyrics?.isSynced
        ? buildPhrases(
            trackLyrics.lines,
            track?.durationMs ?? 0,
            lyricsOffsetMs,
          )
        : [],
    [trackLyrics, track?.durationMs, lyricsOffsetMs],
  );
  const { mesh1Hex, mesh2Hex, accentHex } = coverPalette;
  const colors = useMemo(
    () => [mesh1Hex, accentHex, mesh2Hex] as const,
    [mesh1Hex, mesh2Hex, accentHex],
  );
  useScreenAwake();
  useQuietVocals(voice);
  const moment = useStageLoop({ phrases, canvasRef, lineRef, colors });

  useEffect(() => {
    const previous = document.activeElement;
    rootRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      } else if (event.key === 'Tab' && root) {
        const stops = [
          ...root.querySelectorAll<HTMLElement>('button, input'),
        ].filter((node) => !node.matches(':disabled'));
        const at = stops.findIndex((node) => node === document.activeElement);
        const step = event.shiftKey ? -1 : 1;
        event.preventDefault();
        event.stopImmediatePropagation();
        stops[(at + step + stops.length) % stops.length]?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [onClose]);

  /** Zurück an den Anfang der Zeile, beim zweiten Tippen eine weiter vor. */
  function repeatLine() {
    const positionMs = player.getPositionSec() * 1000;
    const started = phrases.filter((phrase) => phrase.startMs < positionMs);
    const last = started.at(-1);
    const target =
      last && positionMs - last.startMs < 1500 ? started.at(-2) : last;
    triggerHapticFeedback(8);
    // Ein kurzer Vorlauf, damit man den Einsatz bekommt
    player.seekToSeconds(Math.max(0, (target?.startMs ?? 0) - 700) / 1000);
  }

  const shown = [moment.index, moment.index + 1].flatMap((index) => {
    const phrase = phrases[index];
    return phrase ? [{ index, phrase }] : [];
  });
  const notice = isLoadingLyrics
    ? 'Songtext wird gesucht'
    : phrases.length === 0
      ? 'Für dieses Lied gibt es keinen mitlaufenden Text.'
      : null;

  return createPortal(
    <motion.div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Karaoke"
      tabIndex={-1}
      initial={{ opacity: 0, scale: 1.08 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 1.05 }}
      transition={SPRING.glide}
      className="kara outline-none"
      style={{ '--kara-glow': accentHex } as MotionStyle}
      // Der Player darunter lässt sich wegwischen, die Bühne nicht.
      onTouchStart={(event) => {
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
    >
      <canvas ref={canvasRef} aria-hidden="true" className="kara__stage" />
      <header className="kara__top">
        <p className="min-w-0 flex-1">
          <span className="block truncate text-[17px] font-semibold">
            {track?.title ?? 'Karaoke'}
          </span>
          <span className="block truncate text-[14px] text-[#f4f4f2]/75">
            {currentItem?.artistCredit ?? ''}
          </span>
        </p>
        <button
          type="button"
          aria-label="Karaoke beenden"
          onClick={onClose}
          className="kara__key"
        >
          <CloseIcon size={22} />
        </button>
      </header>

      <AnimatePresence>
        {moment.countIn > 0 && !notice ? (
          <motion.div
            key="count"
            initial={{ opacity: 0, scale: 0.5, x: '-50%' }}
            animate={{ opacity: 1, scale: 1, x: '-50%' }}
            exit={{ opacity: 0, scale: 1.8, x: '-50%' }}
            transition={SPRING.bouncy}
            className="absolute left-1/2 top-[17%]"
          >
            <motion.span
              key={moment.countIn}
              initial={
                reduceMotion ? false : { scale: moment.countIn <= 3 ? 1.7 : 1 }
              }
              animate={{ scale: 1 }}
              transition={SPRING.bouncy}
              className="st-display st-tabular block text-[64px] font-extrabold leading-none"
            >
              {moment.countIn}
            </motion.span>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div aria-live="off">
        {notice || moment.isOver ? (
          <motion.p
            key={notice ?? 'applause'}
            role="status"
            initial={{ opacity: 0, scale: 0.7, x: '-50%', y: '-50%' }}
            animate={{ opacity: 1, scale: 1, x: '-50%', y: '-50%' }}
            transition={SPRING.bouncy}
            className="kara__line st-display"
            data-length={notice ? 'long' : undefined}
            style={{ top: '42%' }}
          >
            {notice ?? 'Applaus!'}
          </motion.p>
        ) : (
          <AnimatePresence initial={false}>
            {shown.map(({ index, phrase }) => {
              const isNow = index === moment.index;
              const length = phrase.words.reduce(
                (sum, word) => sum + word.text.length + 1,
                0,
              );
              return (
                <motion.p
                  key={`${track?.id ?? ''}-${String(phrase.startMs)}`}
                  ref={isNow ? lineRef : undefined}
                  data-start={phrase.startMs}
                  data-length={length > LONG_LINE ? 'long' : undefined}
                  initial={{
                    opacity: 0,
                    scale: 0.3,
                    top: '78%',
                    x: '-50%',
                    y: '0%',
                  }}
                  animate={
                    isNow
                      ? {
                          opacity: 1,
                          scale: 1,
                          top: '42%',
                          x: '-50%',
                          y: '-50%',
                        }
                      : {
                          opacity: 1,
                          scale: 0.46,
                          top: '64%',
                          x: '-50%',
                          y: '0%',
                        }
                  }
                  exit={{ opacity: 0, scale: 1.14, top: '20%', y: '-50%' }}
                  transition={reduceMotion ? { duration: 0 } : SPRING.glide}
                  className="kara__line st-display"
                  style={{ transformOrigin: isNow ? '50% 50%' : '50% 0%' }}
                >
                  {phrase.words.map((word, at) => (
                    <span key={at}>
                      <span className="kara__word">{word.text}</span>{' '}
                    </span>
                  ))}
                  {isNow && !reduceMotion ? (
                    <span aria-hidden="true" className="kara__ball" />
                  ) : null}
                </motion.p>
              );
            })}
          </AnimatePresence>
        )}
      </div>

      <footer className="kara__bottom">
        <div className="kara__panel">
          <motion.button
            type="button"
            aria-label="Zeile noch mal"
            disabled={phrases.length === 0}
            onClick={repeatLine}
            whileTap={{ scale: 0.84, rotate: -12 }}
            transition={SPRING.bouncy}
            className="kara__key disabled:opacity-40"
          >
            <PreviousIcon size={24} />
          </motion.button>
          <motion.button
            type="button"
            aria-label={isPlaying ? 'Pause' : 'Abspielen'}
            onClick={player.togglePlayPause}
            whileTap={{ scale: 0.88 }}
            transition={SPRING.bouncy}
            className="kara__key kara__key--main"
          >
            <PlayPauseIcon isPlaying={isPlaying} className="h-6 w-6" />
          </motion.button>
          <motion.button
            type="button"
            aria-label="Nächstes Lied"
            onClick={player.nextTrack}
            whileTap={{ scale: 0.84 }}
            transition={SPRING.bouncy}
            className="kara__key"
          >
            <NextIcon size={24} />
          </motion.button>
          <label className="kara__voice">
            <span>Stimme</span>
            <span className="kara__rail">
              <span
                className="kara__fill block"
                style={{ transform: `scaleX(${String(voice / 100)})` }}
              />
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={voice}
              aria-valuetext={`${String(voice)} Prozent`}
              onChange={(event) => {
                setVoice(Number(event.target.value));
              }}
            />
          </label>
        </div>
      </footer>
    </motion.div>,
    document.body,
  );
}
