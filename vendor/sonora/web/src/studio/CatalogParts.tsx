import type { AudioQuality } from '@sonora/core';
import {
  motion,
  type MotionStyle,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'motion/react';
import { type ReactNode, type Ref, useEffect, useState } from 'react';
import { launchCoverFlight } from '../components/CoverFlight.js';
import { Cover } from '../design-system/components.js';
import {
  type ExtractedCoverPalette,
  extractPaletteFromImageUrl,
  getFallbackCoverPalette,
} from '../features/player/cover-colors.js';
import { ForwardIcon, PlayIcon } from './icons.js';
import { SPRING, staggerDelay } from './motion.js';
import { QualitySeal } from './QualitySeal.js';

/** Cover-Farben eines Bildes, zuerst als ruhiger Ersatzton, dann aus dem Cover. */
export function useCoverPalette(
  src: string | null | undefined,
  seed: string,
): ExtractedCoverPalette {
  const [entry, setEntry] = useState<{
    key: string;
    palette: ExtractedCoverPalette;
  } | null>(null);
  const key = src ?? seed;

  useEffect(() => {
    const controller = new AbortController();
    void extractPaletteFromImageUrl(src, seed, controller.signal).then(
      (palette) => {
        if (!controller.signal.aborted) setEntry({ key, palette });
      },
    );
    return () => {
      controller.abort();
    };
  }, [key, seed, src]);

  return entry?.key === key ? entry.palette : getFallbackCoverPalette(seed);
}

/** Waagerechtes Regal, das bis an den Bildschirmrand läuft. */
export function Shelf({
  title,
  actionLabel,
  onAction,
  children,
}: {
  title: string;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <section>
      <ShelfHeading
        title={title}
        actionLabel={actionLabel}
        onAction={onAction}
      />
      <div className="st-shelf">{children}</div>
    </section>
  );
}

export function ShelfHeading({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="st-display min-w-0 truncate text-[22px] font-bold">
        {title}
      </h2>
      {actionLabel && onAction ? (
        <motion.button
          type="button"
          onClick={onAction}
          whileTap={{ scale: 0.94, x: 3 }}
          transition={SPRING.snappy}
          className="st-focus -mr-2 flex h-11 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 text-[14px] font-medium text-[var(--st-text-2)] hover:text-[var(--st-text)]"
        >
          {actionLabel}
          <ForwardIcon size={15} />
        </motion.button>
      ) : null}
    </div>
  );
}

export interface CoverTileProps {
  title: string;
  subtitle?: string | undefined;
  src: string | null;
  /** Eigenes Bild statt `src`, z. B. die Collage einer Playlist. */
  cover?: ReactNode;
  openLabel: string;
  onOpen: () => void;
  playLabel?: string | undefined;
  onPlay?: (() => void) | undefined;
  /** Schlüssel für den Cover-Flug zur Detailseite. */
  flightKey?: string | undefined;
  /** Position im Raster, für das gestaffelte Erscheinen. */
  index?: number | undefined;
  /** Farbiger Schein unter dem Cover (nur in Regalen, nicht in langen Rastern). */
  glow?: boolean | undefined;
  round?: boolean | undefined;
  isPlaying?: boolean | undefined;
  /** Klangqualität als Siegel unten links. */
  quality?: AudioQuality | null | undefined;
}

/** Cover-Kachel für Regale und Raster: gibt beim Drücken nach, Cover führt. */
export function CoverTile({
  title,
  subtitle,
  src,
  cover,
  openLabel,
  onOpen,
  playLabel,
  onPlay,
  flightKey,
  index = 0,
  glow = false,
  round = false,
  isPlaying = false,
  quality,
}: CoverTileProps) {
  const shape = round ? 'rounded-full' : 'rounded-[var(--st-radius-card)]';
  return (
    <motion.div
      initial={{ opacity: 0, y: 18, scale: 0.96 }}
      whileInView={{ opacity: 1, y: 0, scale: 1 }}
      viewport={{ once: true, margin: '0px 80px 0px 80px' }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index % 12) }}
      whileTap={{ scale: 0.965 }}
      className={`st-tile group ${index >= 12 ? 'sn-deferred-card' : ''}`}
    >
      <div className="relative aspect-square w-full">
        {glow && src ? (
          <img
            src={src}
            alt=""
            aria-hidden="true"
            loading="lazy"
            className={`st-tile-glow ${shape}`}
          />
        ) : null}
        <button
          type="button"
          aria-label={openLabel}
          onClick={(event) => {
            if (flightKey) launchCoverFlight(flightKey, event.currentTarget);
            onOpen();
          }}
          className={`st-focus relative block h-full w-full cursor-pointer overflow-hidden ${shape}`}
          style={{ boxShadow: 'var(--st-shadow-cover)' }}
        >
          {cover ?? (
            <Cover
              title={title}
              subtitle={subtitle}
              src={src}
              size="fill"
              className={round ? 'rounded-full' : 'rounded-none'}
            />
          )}
        </button>
        <QualitySeal quality={quality} />
        {onPlay ? (
          <motion.button
            type="button"
            aria-label={playLabel ?? `${title} abspielen`}
            onClick={onPlay}
            whileTap={{ scale: 0.84 }}
            transition={SPRING.bouncy}
            className="st-focus st-tile-play"
          >
            <PlayIcon size={18} />
          </motion.button>
        ) : null}
      </div>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onOpen}
        className={`mt-2.5 block w-full min-w-0 cursor-pointer ${
          round ? 'text-center' : 'text-left'
        }`}
      >
        <span
          className={`block truncate text-[15px] font-medium leading-tight ${
            isPlaying ? 'text-[var(--st-accent)]' : 'text-[var(--st-text)]'
          }`}
        >
          {title}
        </span>
        {subtitle ? (
          <span className="mt-1 block truncate text-[13px] leading-tight text-[var(--st-text-2)]">
            {subtitle}
          </span>
        ) : null}
      </button>
    </motion.div>
  );
}

/** Runder Hauptknopf „Abspielen“ plus Nebenaktionen auf Detailseiten. */
export function HeroPlayButton({
  label,
  onClick,
  disabled,
  icon,
  tone = 'solid',
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean | undefined;
  icon: ReactNode;
  tone?: 'solid' | 'soft';
}) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      disabled={disabled}
      whileTap={{ scale: 0.95 }}
      transition={SPRING.bouncy}
      className={`st-focus flex h-[50px] min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 text-[16px] [&>svg]:shrink-0 font-semibold disabled:opacity-40 sm:max-w-[190px] ${
        tone === 'solid'
          ? 'bg-[var(--st-text)] text-[var(--st-bg)]'
          : 'bg-[var(--st-fill)] text-[var(--st-text)]'
      }`}
    >
      {icon}
      <span>{label}</span>
    </motion.button>
  );
}

/** Runder Nebenknopf (Favorit, Radio, Mehr) auf Detailseiten. */
export function HeroRoundButton({
  label,
  onClick,
  active,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      whileTap={{ scale: 0.86 }}
      transition={SPRING.bouncy}
      className="st-focus flex h-[46px] w-[46px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--st-fill)] disabled:opacity-40"
      style={{ color: active ? 'var(--st-accent)' : 'var(--st-text)' }}
    >
      {children}
    </motion.button>
  );
}

export interface DetailHeroProps {
  title: string;
  /** Bild für die Farben und, ohne `cover`, auch für das Cover selbst. */
  coverSrc: string | null;
  cover?: ReactNode;
  coverSubtitle: string;
  coverRef?: Ref<HTMLDivElement> | undefined;
  round?: boolean | undefined;
  quality?: AudioQuality | null | undefined;
  /** Auflösung neben dem Siegel, z. B. „24 Bit, 96 kHz“. */
  resolution?: string | null | undefined;
  byline?: ReactNode;
  meta?: string | undefined;
  children?: ReactNode;
  actions: ReactNode;
}

/**
 * Kopf einer Detailseite: Die Cover-Farben fluten den oberen Bildschirmrand,
 * das Cover schrumpft beim Scrollen in Richtung Kopfleiste.
 */
export function DetailHero({
  title,
  coverSrc,
  cover,
  coverSubtitle,
  coverRef,
  round = false,
  quality,
  resolution,
  byline,
  meta,
  children,
  actions,
}: DetailHeroProps) {
  const palette = useCoverPalette(coverSrc, title);
  const reduceMotion = useReducedMotion() ?? false;
  const { scrollY } = useScroll();
  const coverScale = useTransform(scrollY, [0, 320], [1, 0.72]);
  const coverOpacity = useTransform(scrollY, [140, 340], [1, 0]);
  const washOpacity = useTransform(scrollY, [0, 420], [1, 0.25]);
  const coverMotion: MotionStyle = reduceMotion
    ? {}
    : {
        scale: coverScale,
        opacity: coverOpacity,
        transformOrigin: '50% 100%',
      };
  const shape = round ? 'rounded-full' : 'rounded-[18px]';

  return (
    <section className="relative">
      <motion.div
        aria-hidden="true"
        className="st-hero-wash"
        style={{
          opacity: washOpacity,
          background: `radial-gradient(90% 70% at 22% 0%, ${palette.mesh1Hex}, transparent 72%), radial-gradient(80% 70% at 88% 8%, ${palette.mesh2Hex}, transparent 70%)`,
        }}
      />
      <div className="relative flex flex-col items-center gap-6 sm:flex-row sm:items-end sm:gap-9">
        <motion.div style={coverMotion} className="shrink-0">
          <div
            ref={coverRef}
            data-flight="true"
            className={`relative aspect-square overflow-hidden ${shape} ${
              round
                ? 'w-[min(52vw,210px)] sm:w-[220px]'
                : 'w-[min(68vw,280px)] sm:w-[264px]'
            }`}
            style={{ boxShadow: 'var(--st-shadow-hero)' }}
          >
            {cover ?? (
              <Cover
                title={title}
                subtitle={coverSubtitle}
                src={coverSrc}
                size="fill"
                className={round ? 'rounded-full' : 'rounded-none'}
              />
            )}
            <QualitySeal quality={quality} detail={resolution} size="hero" />
          </div>
        </motion.div>
        <div className="w-full min-w-0 flex-1 text-center sm:text-left">
          <h1 className="st-display text-balance break-words text-[30px] font-bold leading-[1.08] sm:text-[46px]">
            {title}
          </h1>
          {byline ? (
            <div className="mt-1.5 text-[18px] font-medium">{byline}</div>
          ) : null}
          {meta ? (
            <p className="st-tabular mt-1.5 text-[13px] text-[var(--st-text-2)]">
              {meta}
            </p>
          ) : null}
          {children}
          <div className="mt-5 flex items-center justify-center gap-2 sm:justify-start">
            {actions}
          </div>
        </div>
      </div>
    </section>
  );
}
