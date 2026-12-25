import type { TrackLyrics } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { ChevronDownIcon, RefreshIcon } from '../../components/StudioIcons.js';
import { MicIcon, TimingIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';

export interface LyricsPanelProps {
  trackId: string;
  trackTitle: string;
  trackLyrics: TrackLyrics | null;
  isLoadingLyrics: boolean;
  activeLyricIndex: number;
  activeLyricLineRef: RefObject<HTMLButtonElement | null>;
  lyricsOffsetMs?: number | undefined;
  onAdjustLyricsOffset?: ((deltaMs: number | 'reset') => void) | undefined;
  onRefreshLyrics: () => void;
  onSeekToSeconds: (seconds: number) => void;
  /** Öffnet die Karaoke-Bühne, sobald es mitlaufenden Text gibt. */
  onOpenKaraoke?: (() => void) | undefined;
}

export function computeLyricLineSeekSeconds(
  timeMs: number,
  offsetMs = 0,
): number {
  return Math.max(0, (timeMs - offsetMs) / 1000 + 0.05);
}

export function LyricsPanel({
  trackId,
  trackTitle,
  trackLyrics,
  isLoadingLyrics,
  activeLyricIndex,
  activeLyricLineRef,
  lyricsOffsetMs = 0,
  onAdjustLyricsOffset,
  onRefreshLyrics,
  onSeekToSeconds,
  onOpenKaraoke,
}: LyricsPanelProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const userInteractedRef = useRef(false);
  const [toolsOpen, setToolsOpen] = useState(lyricsOffsetMs !== 0);
  const [isUserScrolledAway, setIsUserScrolledAway] = useState(false);

  const scrollActiveLineIntoViewport = () => {
    const viewport = viewportRef.current;
    const activeLine = activeLyricLineRef.current;
    if (!viewport || !activeLine) return;
    const viewportRect = viewport.getBoundingClientRect();
    const lineRect = activeLine.getBoundingClientRect();
    const targetTop =
      viewport.scrollTop +
      (lineRect.top - viewportRect.top) -
      viewport.clientHeight / 2 +
      lineRect.height / 2;
    if (typeof viewport.scrollTo === 'function') {
      viewport.scrollTo({
        top: Math.max(0, targetTop),
        behavior: 'smooth',
      });
    } else {
      viewport.scrollTop = Math.max(0, targetTop);
    }
  };

  // Reset scroll lock when switching tracks
  useEffect(() => {
    setIsUserScrolledAway(false);
    userInteractedRef.current = false;
  }, [trackId]);

  // Smooth auto-scroll inside the lyrics viewport only (never scroll parent containers)
  useEffect(() => {
    if (isUserScrolledAway || isLoadingLyrics) return;
    scrollActiveLineIntoViewport();
  }, [
    activeLyricIndex,
    activeLyricLineRef,
    isLoadingLyrics,
    isUserScrolledAway,
    trackLyrics,
  ]);

  const handleRecenter = () => {
    setIsUserScrolledAway(false);
    userInteractedRef.current = false;
    scrollActiveLineIntoViewport();
  };

  const formattedOffsetLabel =
    lyricsOffsetMs === 0
      ? '0,0 s'
      : `${lyricsOffsetMs > 0 ? '+' : ''}${(lyricsOffsetMs / 1000).toFixed(1).replace('.', ',')} s`;

  return (
    <div className="relative flex flex-col h-full min-h-0 flex-1">
      {/* Scrollable Lyrics Viewport */}
      <div
        ref={viewportRef}
        onWheel={() => {
          userInteractedRef.current = true;
          if (trackLyrics?.isSynced) {
            setIsUserScrolledAway(true);
          }
        }}
        onTouchMove={() => {
          userInteractedRef.current = true;
          if (trackLyrics?.isSynced) {
            setIsUserScrolledAway(true);
          }
        }}
        onScroll={() => {
          if (userInteractedRef.current && trackLyrics?.isSynced) {
            setIsUserScrolledAway(true);
          }
        }}
        className="sn-lyrics-viewport sn-lyrics-mask flex-1 overflow-y-auto px-2 sm:px-6 py-10 sm:py-14"
        role="region"
        aria-label="Synchronisierte Songtexte"
        data-tour="lyrics-lines"
      >
        {isLoadingLyrics ? (
          <div className="py-24 flex items-center justify-center gap-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--sn-text-muted)] animate-pulse" />
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--sn-text-muted)] animate-pulse [animation-delay:180ms]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--sn-text-muted)] animate-pulse [animation-delay:360ms]" />
          </div>
        ) : trackLyrics &&
          trackLyrics.isSynced &&
          trackLyrics.lines.length > 0 ? (
          <div className="space-y-6 sm:space-y-7 pb-24">
            {/* Instrumental / Intro dots before first sung line */}
            {activeLyricIndex < 0 ? (
              <div
                aria-label="Instrumental-Intro"
                className="flex items-center gap-2.5 py-2"
              >
                <span className="h-3 w-3 rounded-full bg-[var(--sn-text-primary)] animate-pulse" />
                <span className="h-3 w-3 rounded-full bg-[var(--sn-text-primary)] opacity-75 animate-pulse [animation-delay:180ms]" />
                <span className="h-3 w-3 rounded-full bg-[var(--sn-text-primary)] opacity-45 animate-pulse [animation-delay:360ms]" />
              </div>
            ) : null}

            {trackLyrics.lines.map((line, idx) => {
              const isActive = idx === activeLyricIndex;
              const distance =
                activeLyricIndex < 0
                  ? idx + 1
                  : Math.abs(idx - activeLyricIndex);
              const lineSec = computeLyricLineSeekSeconds(
                line.timeMs,
                lyricsOffsetMs,
              );
              const depthClass = isActive
                ? 'sn-lyric-active st-pulse st-lyric-now opacity-100 scale-[1.03] blur-0 transition-all duration-300'
                : distance === 1
                  ? 'text-[var(--sn-text-primary)] opacity-55 scale-[0.99] blur-[0.35px] hover:opacity-95 hover:blur-0 hover:scale-[1.01] transition-all duration-300'
                  : distance === 2
                    ? 'text-[var(--sn-text-primary)] opacity-35 scale-[0.98] blur-[0.75px] hover:opacity-95 hover:blur-0 hover:scale-[1.01] transition-all duration-300'
                    : 'text-[var(--sn-text-primary)] opacity-25 scale-[0.97] blur-[1.1px] hover:opacity-95 hover:blur-0 hover:scale-[1.01] transition-all duration-300';

              const isInstrumentalGap = !line.text.trim();

              return (
                <button
                  key={`${String(line.timeMs)}-${String(idx)}`}
                  ref={isActive ? activeLyricLineRef : null}
                  type="button"
                  onClick={() => {
                    setIsUserScrolledAway(false);
                    userInteractedRef.current = false;
                    onSeekToSeconds(lineSec);
                  }}
                  className={`sn-lyric-line block w-full rounded-xl px-2 -mx-2 py-1 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${depthClass}`}
                >
                  {isInstrumentalGap ? (
                    <span
                      aria-label="Instrumentalpause"
                      className="inline-flex items-center gap-2 py-1"
                    >
                      <span
                        className={`h-2.5 w-2.5 rounded-full bg-current ${isActive ? 'animate-pulse' : ''}`}
                      />
                      <span
                        className={`h-2.5 w-2.5 rounded-full bg-current opacity-70 ${isActive ? 'animate-pulse [animation-delay:180ms]' : ''}`}
                      />
                      <span
                        className={`h-2.5 w-2.5 rounded-full bg-current opacity-40 ${isActive ? 'animate-pulse [animation-delay:360ms]' : ''}`}
                      />
                    </span>
                  ) : (
                    <span className="st-display block text-[28px] font-bold leading-[1.16] sm:text-[34px]">
                      {line.text}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ) : trackLyrics?.rawLyrics ? (
          <div className="space-y-4 pb-20">
            <p className="text-[13px] text-[var(--st-text-2)]">
              Nur Text (ohne Zeitstempel)
            </p>
            {trackLyrics.rawLyrics.split(/\r?\n/).map((rawLine, idx) => {
              const trimmed = rawLine.trim();
              if (!trimmed) {
                return (
                  <div
                    key={`gap-${String(idx)}`}
                    className="h-5"
                    aria-hidden="true"
                  />
                );
              }
              return (
                <p
                  key={`line-${String(idx)}`}
                  className="text-xl sm:text-2xl lg:text-[28px] font-extrabold leading-[1.24] tracking-tight text-[var(--sn-text-primary)] opacity-85 hover:opacity-100 transition-opacity"
                >
                  {trimmed}
                </p>
              );
            })}
          </div>
        ) : (
          <div className="py-24 text-center space-y-2">
            <p className="text-xl font-bold text-[var(--sn-text-primary)]">
              Kein Songtext verfügbar
            </p>
            <p className="text-sm text-[var(--sn-text-muted)] max-w-sm mx-auto">
              Für „{trackTitle}“ wurden weder ein eingebetteter Songtext noch
              eine .lrc-Datei oder ein LRCLIB-Eintrag gefunden.
            </p>
          </div>
        )}
      </div>

      {trackLyrics?.isSynced && onOpenKaraoke && !isUserScrolledAway ? (
        <motion.button
          type="button"
          onClick={onOpenKaraoke}
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          whileTap={{ scale: 0.92 }}
          transition={SPRING.bouncy}
          className="st-focus absolute bottom-2 left-0 z-10 flex h-12 cursor-pointer items-center gap-2 rounded-full bg-[#f4f4f2] pl-4 pr-5 text-[15px] font-semibold text-[#0b0b0e]"
        >
          <MicIcon size={20} />
          Karaoke
        </motion.button>
      ) : null}

      {/* Werkzeuge liegen hinter einem Knopf, damit der Text allein steht */}
      <div className="absolute bottom-2 right-0 z-10 flex max-w-full items-center gap-1 st-glass rounded-full p-1">
        <AnimatePresence initial={false}>
          {toolsOpen ? (
            <motion.div
              key="tools"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 'auto', opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={SPRING.snappy}
              className="flex items-center overflow-hidden"
            >
              {trackLyrics?.isSynced && onAdjustLyricsOffset ? (
                <div
                  role="group"
                  aria-label="Songtext-Timing anpassen"
                  className="flex items-center text-[13px] font-medium"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onAdjustLyricsOffset(-500);
                    }}
                    aria-label="Songtext 0,5 Sekunden später"
                    className="h-10 cursor-pointer whitespace-nowrap rounded-full px-3"
                  >
                    −0,5 s
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onAdjustLyricsOffset('reset');
                    }}
                    disabled={lyricsOffsetMs === 0}
                    aria-label={`Timing zurücksetzen (aktuell ${formattedOffsetLabel})`}
                    className="st-tabular h-10 cursor-pointer whitespace-nowrap rounded-full px-2 disabled:opacity-60"
                  >
                    {formattedOffsetLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onAdjustLyricsOffset(500);
                    }}
                    aria-label="Songtext 0,5 Sekunden früher"
                    className="h-10 cursor-pointer whitespace-nowrap rounded-full px-3"
                  >
                    +0,5 s
                  </button>
                </div>
              ) : null}
              <button
                type="button"
                disabled={isLoadingLyrics}
                onClick={onRefreshLyrics}
                aria-label="Songtext neu suchen"
                className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full disabled:opacity-40"
              >
                <RefreshIcon
                  className={`h-4 w-4 ${isLoadingLyrics ? 'animate-spin' : ''}`}
                />
              </button>
            </motion.div>
          ) : null}
        </AnimatePresence>
        <motion.button
          type="button"
          aria-expanded={toolsOpen}
          aria-label="Songtext-Werkzeuge"
          onClick={() => {
            setToolsOpen((open) => !open);
          }}
          whileTap={{ scale: 0.86 }}
          transition={SPRING.bouncy}
          className="st-focus flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full"
          style={{ background: toolsOpen ? 'var(--st-fill)' : 'transparent' }}
        >
          <TimingIcon size={20} />
        </motion.button>
      </div>

      {/* Floating Re-Center Pill after manual scrolling */}
      {isUserScrolledAway && trackLyrics?.isSynced ? (
        <div className="pointer-events-none absolute bottom-2 left-0 flex">
          <button
            type="button"
            onClick={handleRecenter}
            className="pointer-events-auto sn-btn sn-btn-primary h-12 shadow-xl"
          >
            <ChevronDownIcon className="w-3.5 h-3.5" />
            <span>Zur aktuellen Zeile</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
