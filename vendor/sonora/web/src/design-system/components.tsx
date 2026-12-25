import { resolveAudioQuality } from '@sonora/core';
import {
  type AriaAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent,
  memo,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MOTION } from '../components/MotionPrimitives.js';
import {
  ChevronDownIcon,
  HeartIcon,
  MoreHorizontalIcon,
  PlayIcon,
  PlusIcon,
} from '../components/StudioIcons.js';
import { loadUiPrefs, type TrackSwipeAction } from '../prefs.js';
import { triggerHapticFeedback } from '../utils/gestures.js';
import { SPRING } from '../studio/motion.js';
import { SheetShell } from './Sheet.js';
import { clampSliderValue, formatDurationSeconds } from './theme.js';

export { Select, Sheet } from './Sheet.js';

/* ==========================================================================
   1. Button
   ========================================================================== */
export interface ButtonProps extends AriaAttributes {
  children: ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | undefined;
  fullWidth?: boolean | undefined;
  disabled?: boolean | undefined;
  type?: 'button' | 'submit' | 'reset' | undefined;
  onClick?: (() => void) | undefined;
  ariaLabel?: string | undefined;
  title?: string | undefined;
  className?: string | undefined;
  'data-autofocus'?: string;
}

export function Button({
  children,
  variant = 'primary',
  fullWidth = false,
  disabled = false,
  type = 'button',
  onClick,
  ariaLabel,
  title,
  className = '',
  ...ariaRest
}: ButtonProps) {
  const variantClass =
    variant === 'primary'
      ? 'sn-btn-primary'
      : variant === 'secondary'
        ? 'sn-btn-secondary'
        : variant === 'danger'
          ? 'sn-btn-danger'
          : 'sn-btn-ghost';

  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      title={title}
      {...ariaRest}
      {...(ariaLabel ? { 'aria-label': ariaLabel } : {})}
      className={`sn-btn ${variantClass} ${fullWidth ? 'w-full' : ''} ${className}`.trim()}
    >
      {children}
    </button>
  );
}

/* ==========================================================================
   2. IconButton (>= 44x44px touch target + mandatory aria-label)
   ========================================================================== */
export interface IconButtonProps {
  label?: string | undefined;
  ariaLabel?: string | undefined;
  children: ReactNode;
  variant?: 'ghost' | 'surface' | undefined;
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  onClick?: (() => void) | undefined;
  className?: string | undefined;
}

export function IconButton({
  label,
  ariaLabel,
  children,
  variant = 'ghost',
  active = false,
  disabled = false,
  onClick,
  className = '',
}: IconButtonProps) {
  const baseVariant =
    variant === 'surface' ? 'sn-icon-btn-surface' : 'sn-icon-btn-ghost';
  const activeClass = active ? 'sn-icon-btn-active' : '';
  const resolvedLabel = label ?? ariaLabel ?? 'Schaltfläche';

  return (
    <button
      type="button"
      aria-label={resolvedLabel}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`sn-icon-btn ${baseVariant} ${activeClass} ${className}`.trim()}
    >
      {children}
    </button>
  );
}

/* ==========================================================================
   3. Input
   ========================================================================== */
export interface InputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'className'
> {
  label: string;
  hint?: string | undefined;
  helperText?: string | undefined;
  error?: string | undefined;
  rightSlot?: ReactNode | undefined;
  /** Label nur für Screenreader (Suchfelder in Werkzeugleisten). */
  hideLabel?: boolean | undefined;
  wrapperClassName?: string | undefined;
}

export function Input({
  label,
  hideLabel = false,
  wrapperClassName = '',
  hint,
  helperText,
  error,
  rightSlot,
  id: providedId,
  ...rest
}: InputProps) {
  const generatedId = useId();
  const inputId = providedId ?? generatedId;
  const descId = `${inputId}-desc`;
  const resolvedHint = hint ?? helperText;

  return (
    <div className={`flex flex-col gap-1.5 ${wrapperClassName}`.trim()}>
      <label
        htmlFor={inputId}
        className={
          hideLabel ? 'sr-only' : 'sn-text-secondary text-sm font-medium'
        }
      >
        {label}
      </label>
      <div className="relative flex items-center gap-2">
        <input
          id={inputId}
          aria-invalid={Boolean(error)}
          {...(resolvedHint || error ? { 'aria-describedby': descId } : {})}
          className="sn-input"
          {...rest}
        />
        {rightSlot}
      </div>
      {error ? (
        <p id={descId} role="alert" className="sn-text-danger text-xs">
          {error}
        </p>
      ) : resolvedHint ? (
        <p id={descId} className="sn-text-muted text-xs">
          {resolvedHint}
        </p>
      ) : null}
    </div>
  );
}

/* ==========================================================================
   4. Slider (Seek & Volume Scrubber with Tabular Readouts)
   ========================================================================== */
export interface SliderProps {
  label: string;
  value: number;
  min?: number | undefined;
  max: number;
  step?: number | undefined;
  onChange: (nextValue: number) => void;
  leadingLabel?: string | undefined;
  trailingLabel?: string | undefined;
  valueLabel?: string | undefined;
  valueText?: string | undefined;
  ariaValueText?: string | undefined;
}

export function Slider({
  label,
  value,
  min = 0,
  max,
  step = 1,
  onChange,
  leadingLabel,
  trailingLabel,
  valueLabel,
  valueText,
  ariaValueText,
}: SliderProps) {
  const sliderId = useId();
  const safeValue = clampSliderValue(value, min, max);
  const resolvedTrailing = trailingLabel ?? valueLabel;
  const resolvedValueText = valueText ?? ariaValueText;
  const pct = max > min ? ((safeValue - min) / (max - min)) * 100 : 0;

  return (
    <div className="flex w-full items-center gap-3">
      {leadingLabel !== undefined && (
        <span className="sn-tabular sn-text-secondary min-w-[3.25rem] text-right text-xs">
          {leadingLabel}
        </span>
      )}
      <input
        id={sliderId}
        type="range"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={safeValue}
        aria-valuetext={resolvedValueText}
        min={min}
        max={max}
        step={step}
        value={safeValue}
        onChange={(e) => {
          onChange(clampSliderValue(Number(e.target.value), min, max));
        }}
        style={{
          ['--sn-slider-pct' as string]: `${pct.toFixed(2)}%`,
        }}
        className="sn-slider flex-1"
      />
      {resolvedTrailing !== undefined && (
        <span className="sn-tabular sn-text-muted min-w-[3.25rem] text-xs">
          {resolvedTrailing}
        </span>
      )}
    </div>
  );
}

/* ==========================================================================
   5. Tabs (ARIA Tablist mit Pfeiltasten-Navigation)
   ========================================================================== */
export interface TabItem {
  id: string;
  label: string;
  badge?: string | undefined;
  icon?: ReactNode | undefined;
}

export interface TabsProps {
  ariaLabel: string;
  items: readonly TabItem[];
  activeId: string;
  onChange: (id: string) => void;
}

export function Tabs({ ariaLabel, items, activeId, onChange }: TabsProps) {
  const resolvedTabs = items;
  const underlineId = useId();

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (resolvedTabs.length === 0) return;
    const currentIndex = resolvedTabs.findIndex((t) => t.id === activeId);
    if (currentIndex === -1) return;

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = resolvedTabs[(currentIndex + 1) % resolvedTabs.length];
      if (next) onChange(next.id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev =
        resolvedTabs[
          (currentIndex - 1 + resolvedTabs.length) % resolvedTabs.length
        ];
      if (prev) onChange(prev.id);
    } else if (e.key === 'Home') {
      e.preventDefault();
      const first = resolvedTabs[0];
      if (first) onChange(first.id);
    } else if (e.key === 'End') {
      e.preventDefault();
      const last = resolvedTabs[resolvedTabs.length - 1];
      if (last) onChange(last.id);
    }
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className="sn-tablist"
    >
      {resolvedTabs.map((tab) => {
        const selected = tab.id === activeId;
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              onChange(tab.id);
            }}
            className="sn-tab"
          >
            {tab.icon ? (
              <span className="flex items-center shrink-0">{tab.icon}</span>
            ) : null}
            <span>{tab.label}</span>
            {tab.badge ? (
              <span className="sn-tabular sn-text-muted text-xs font-normal">
                {tab.badge}
              </span>
            ) : null}
            {selected ? (
              <motion.span
                aria-hidden="true"
                layoutId={`sn-tab-underline-${underlineId}`}
                className="sn-tab-underline"
                transition={MOTION.glide}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* ==========================================================================
   6. Cover (1:1 Artwork mit ruhigem Ersatzbild aus Farbfläche & Initialen)
   ========================================================================== */
export interface CoverProps {
  title: string;
  subtitle?: string | undefined;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'fill' | undefined;
  src?: string | null | undefined;
  className?: string | undefined;
}

/** Gedeckte, druckfarbenähnliche Töne für Ersatz-Cover (weiße Initialen ≥ 4.5:1). */
export const FALLBACK_COVER_COLORS: readonly string[] = [
  '#3f5245', // Moos
  '#523f57', // Pflaume
  '#5c4630', // Umbra
  '#2f4a5c', // Schieferblau
  '#5e3636', // Ochsenblut
  '#355651', // Petrol
  '#55512e', // Oliv
  '#40405a', // Indigo
];

export function computeTitleHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

/** Bis zu zwei Initialen aus einem Titel, z. B. „Low Orbit II“ → „LO“. */
export function computeCoverInitials(title: string): string {
  const words = title
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !/^[IVX]+$/.test(w));
  const first = words[0]?.[0] ?? title.trim()[0] ?? '♪';
  const second = words[1]?.[0] ?? '';
  return `${first}${second}`.toUpperCase();
}

function localizeUnknown(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'unknown album') return 'Unbekanntes Album';
  if (normalized === 'unknown artist') return 'Unbekannter Künstler';
  return value;
}

export const Cover = memo(function Cover({
  title,
  subtitle,
  size = 'md',
  src,
  className = '',
}: CoverProps) {
  const displayTitle = localizeUnknown(title);
  const displaySubtitle =
    subtitle === undefined ? undefined : localizeUnknown(subtitle);
  const sizeClasses =
    size === 'sm'
      ? 'w-10 h-10 rounded-md'
      : size === 'md'
        ? 'w-16 h-16 rounded-md'
        : size === 'lg'
          ? 'w-36 h-36 rounded-lg'
          : size === 'fill'
            ? 'w-full h-full rounded-lg'
            : 'w-64 h-64 sm:w-72 sm:h-72 rounded-lg';

  const seed = computeTitleHash(`${displayTitle}:${displaySubtitle ?? ''}`);
  const color =
    FALLBACK_COVER_COLORS[seed % FALLBACK_COVER_COLORS.length] ?? '#40405a';
  const initials = computeCoverInitials(displayTitle);
  const isCircular = className.includes('rounded-full');

  const resolvedSrc = src ? src : undefined;
  const [useFallback, setUseFallback] = useState(false);

  useEffect(() => {
    setUseFallback(false);
  }, [resolvedSrc]);

  return (
    <div
      className={`sn-cover relative shrink-0 select-none overflow-hidden bg-studio-elevated ${sizeClasses} ${className}`.trim()}
      aria-label={
        displaySubtitle
          ? `${displayTitle} von ${displaySubtitle} Cover`
          : `${displayTitle} Cover`
      }
      role="img"
      data-cover-src={resolvedSrc}
    >
      {resolvedSrc && !useFallback ? (
        <img
          src={resolvedSrc}
          alt={displayTitle}
          className="h-full w-full object-cover"
          loading="lazy"
          decoding="async"
          onError={() => {
            setUseFallback(true);
          }}
        />
      ) : (
        <svg
          viewBox="0 0 100 100"
          className="sn-cover-fallback block h-full w-full"
          aria-hidden="true"
          preserveAspectRatio="xMidYMid slice"
        >
          <rect width="100" height="100" fill={color} />
          {isCircular ? (
            <text
              x="50"
              y="50"
              dy="0.35em"
              textAnchor="middle"
              fill="#ffffff"
              fillOpacity="0.9"
              fontSize="34"
              fontWeight="600"
              fontFamily="system-ui, sans-serif"
            >
              {initials}
            </text>
          ) : (
            <>
              <circle
                cx="74"
                cy="26"
                r="14"
                fill="none"
                stroke="#ffffff"
                strokeOpacity="0.16"
                strokeWidth="1.5"
              />
              <circle
                cx="74"
                cy="26"
                r="2.5"
                fill="#ffffff"
                fillOpacity="0.2"
              />
              <text
                x="10"
                y="88"
                fill="#ffffff"
                fillOpacity="0.92"
                fontSize="30"
                fontWeight="600"
                letterSpacing="-1"
                fontFamily="system-ui, sans-serif"
              >
                {initials}
              </text>
            </>
          )}
        </svg>
      )}
    </div>
  );
});

/* ==========================================================================
   7. List & TrackRow (Titelzeile mit Hover-Play und Wischgesten)
   ========================================================================== */
export function HiResBadge({
  active = false,
  label = 'Hi-Res',
  detail,
}: {
  active?: boolean | undefined;
  label?: string | undefined;
  detail?: string | undefined;
}) {
  return (
    <span
      title={detail ?? 'Verlustfreie Wiedergabe in hoher Auflösung'}
      className={`inline-flex items-center gap-1 rounded-[0.3rem] px-1.5 py-px text-[10px] font-semibold sn-tabular shrink-0 border ${
        active ? 'sn-hires-badge--active' : 'sn-hires-badge'
      }`}
    >
      {active ? (
        <span
          className="sn-hires-dot inline-flex h-1.5 w-1.5 rounded-full shrink-0"
          aria-hidden="true"
        />
      ) : null}
      <span>{label}</span>
    </span>
  );
}

export interface TrackRowProps {
  index?: number | undefined;
  title: string;
  artist: string;
  album?: string | undefined;
  coverSrc?: string | null | undefined;
  codec?: string | undefined;
  isHiRes?: boolean | undefined;
  sampleRateHz?: number | null | undefined;
  bitsPerSample?: number | null | undefined;
  showInlineQualityBadge?: boolean | undefined;
  showFormatChip?: boolean | undefined;
  variant?: 'default' | 'album' | undefined;
  subtitleSlot?: ReactNode | undefined;
  badgeSlot?: ReactNode | undefined;
  durationSeconds: number;
  isPlaying?: boolean | undefined;
  isFavorite?: boolean | undefined;
  onPlay?: (() => void) | undefined;
  onToggleFavorite?: (() => void) | undefined;
  onAddToQueue?: (() => void) | undefined;
  onPlayNext?: (() => void) | undefined;
  onOpenMenu?: (() => void) | undefined;
  menuLabel?: string | undefined;
  trailingSlot?: ReactNode | undefined;
  className?: string | undefined;
}

/** So weit rückt die Zeile höchstens; die Beschriftung passt daneben. */
const SWIPE_REVEAL_PX = 124;
const SWIPE_COMMIT_PX = 64;

export const TrackRow = memo(function TrackRow({
  index,
  title,
  artist,
  album,
  coverSrc,
  codec,
  isHiRes,
  sampleRateHz,
  bitsPerSample,
  showInlineQualityBadge = false,
  showFormatChip = false,
  variant = 'default',
  subtitleSlot,
  badgeSlot,
  durationSeconds,
  isPlaying = false,
  isFavorite = false,
  onPlay,
  onToggleFavorite,
  onAddToQueue,
  onPlayNext,
  onOpenMenu,
  menuLabel,
  trailingSlot,
  className = '',
}: TrackRowProps) {
  const isAlbumVariant = variant === 'album';
  const resolvedNum = index ?? 1;
  const resolvedQualityChip =
    showFormatChip && codec
      ? sampleRateHz && sampleRateHz > 0
        ? `${codec.toUpperCase()} · ${String(Math.round(sampleRateHz / 1000))} kHz`
        : codec.toUpperCase()
      : null;
  const resolvedHiRes =
    isHiRes ??
    resolveAudioQuality({ codec, sampleRateHz, bitsPerSample }) === 'hires';

  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const lastSwipeAtRef = useRef(0);
  const swipeTouchRef = useRef<{
    startX: number;
    startY: number;
    locked: 'horizontal' | 'vertical' | null;
    rightAction: TrackSwipeAction;
    leftAction: TrackSwipeAction;
    offset: number;
  } | null>(null);

  const canRunSwipeAction = (action: TrackSwipeAction): boolean => {
    if (action === 'off') return false;
    if (action === 'favorite') return Boolean(onToggleFavorite);
    if (action === 'playlist') return Boolean(onOpenMenu);
    if (action === 'queue_next') {
      return Boolean(onPlayNext || onAddToQueue || onOpenMenu);
    }
    return Boolean(onAddToQueue || onOpenMenu);
  };

  const runSwipeAction = (action: TrackSwipeAction) => {
    if (action === 'favorite') {
      onToggleFavorite?.();
    } else if (action === 'playlist') {
      onOpenMenu?.();
    } else if (action === 'queue_next') {
      if (onPlayNext) {
        onPlayNext();
      } else if (onAddToQueue) {
        onAddToQueue();
      } else {
        onOpenMenu?.();
      }
    } else if (action === 'queue_end') {
      if (onAddToQueue) {
        onAddToQueue();
      } else {
        onOpenMenu?.();
      }
    }
  };

  const getSwipeHintLabel = (action: TrackSwipeAction): string => {
    if (action === 'favorite') return isFavorite ? 'Entfernen' : 'Favorit';
    if (action === 'queue_next') return 'Als Nächstes';
    if (action === 'queue_end') return 'Warteschlange';
    if (action === 'playlist') return 'Playlist';
    return '';
  };

  const beginSwipe = (x: number, y: number) => {
    const prefs = loadUiPrefs();
    swipeTouchRef.current =
      canRunSwipeAction(prefs.swipeRightAction) ||
      canRunSwipeAction(prefs.swipeLeftAction)
        ? {
            startX: x,
            startY: y,
            locked: null,
            rightAction: prefs.swipeRightAction,
            leftAction: prefs.swipeLeftAction,
            offset: 0,
          }
        : null;
  };

  const moveSwipe = (x: number, y: number) => {
    const state = swipeTouchRef.current;
    if (!state) return;
    const dx = x - state.startX;
    const dy = y - state.startY;
    if (state.locked === null) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
        state.locked = 'vertical';
        return;
      }
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        state.locked = 'horizontal';
      } else {
        return;
      }
    }
    if (state.locked !== 'horizontal') return;
    const activeAction = dx > 0 ? state.rightAction : state.leftAction;
    if (!canRunSwipeAction(activeAction)) {
      state.offset = 0;
      setSwipeOffsetX(0);
      return;
    }
    const clamped = Math.max(
      -SWIPE_REVEAL_PX,
      Math.min(SWIPE_REVEAL_PX, dx * 0.85),
    );
    state.offset = clamped;
    setSwipeOffsetX(clamped);
  };

  const endSwipe = () => {
    const state = swipeTouchRef.current;
    swipeTouchRef.current = null;
    if (!state) return;
    if (state.locked === 'horizontal') {
      lastSwipeAtRef.current = Date.now();
    }
    if (Math.abs(state.offset) >= SWIPE_COMMIT_PX) {
      const action = state.offset > 0 ? state.rightAction : state.leftAction;
      triggerHapticFeedback(12);
      runSwipeAction(action);
    }
    setSwipeOffsetX(0);
  };

  const cancelSwipe = () => {
    swipeTouchRef.current = null;
    setSwipeOffsetX(0);
  };

  /** Mit der Maus: gedrückt halten und ziehen, auch über den Rand hinaus. */
  const startMouseSwipe = (event: ReactPointerEvent<HTMLLIElement>) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    beginSwipe(event.clientX, event.clientY);
    if (!swipeTouchRef.current) return;
    const listening = new AbortController();
    const { signal } = listening;
    window.addEventListener(
      'pointermove',
      (move) => {
        moveSwipe(move.clientX, move.clientY);
      },
      { signal },
    );
    window.addEventListener(
      'pointerup',
      () => {
        listening.abort();
        endSwipe();
      },
      { signal },
    );
    window.addEventListener(
      'pointercancel',
      () => {
        listening.abort();
        cancelSwipe();
      },
      { signal },
    );
  };

  const activeSwipeHint =
    swipeOffsetX > 14
      ? getSwipeHintLabel(
          swipeTouchRef.current?.rightAction ?? loadUiPrefs().swipeRightAction,
        )
      : swipeOffsetX < -14
        ? getSwipeHintLabel(
            swipeTouchRef.current?.leftAction ?? loadUiPrefs().swipeLeftAction,
          )
        : '';

  return (
    <li
      data-track-row="true"
      onTouchStart={(event) => {
        const touch = event.touches[0];
        if (touch) beginSwipe(touch.clientX, touch.clientY);
      }}
      onTouchMove={(event) => {
        const touch = event.touches[0];
        if (touch) moveSwipe(touch.clientX, touch.clientY);
      }}
      onTouchEnd={endSwipe}
      onTouchCancel={cancelSwipe}
      onPointerDown={startMouseSwipe}
      onClickCapture={(e) => {
        if (Date.now() - lastSwipeAtRef.current < 350) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      className={`relative overflow-hidden group rounded-md transition-colors hover:bg-[var(--sn-bg-hover)] ${className}`.trim()}
    >
      {swipeOffsetX !== 0 && activeSwipeHint ? (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 flex items-center px-4 text-[13px] font-semibold text-brand ${
            swipeOffsetX > 0 ? 'justify-start' : 'justify-end'
          }`}
          style={{
            background: 'color-mix(in srgb, var(--sn-accent) 16%, transparent)',
          }}
        >
          <span>{activeSwipeHint}</span>
        </div>
      ) : null}
      <div
        className="relative flex items-center justify-between gap-2 sm:gap-3 px-2 sm:px-3 py-1.5 sm:py-2 text-[13px]"
        style={{
          transform:
            swipeOffsetX !== 0
              ? `translate3d(${String(swipeOffsetX)}px, 0, 0)`
              : undefined,
          transition:
            swipeOffsetX === 0
              ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
              : undefined,
        }}
      >
        <button
          type="button"
          onClick={onPlay}
          aria-label={isPlaying ? `${title} pausieren` : `${title} abspielen`}
          className="sn-row-btn flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 sm:gap-3 rounded-lg py-0.5 text-left"
        >
          <span
            className={`sn-tabular w-6 shrink-0 text-center text-xs text-studio-muted ${
              isAlbumVariant
                ? 'inline-block align-middle'
                : 'hidden sm:inline-block align-middle'
            }`}
          >
            {isPlaying ? (
              <span
                className="inline-flex h-3.5 items-end gap-[2px]"
                aria-hidden="true"
              >
                <span className="eq-bar-1 w-[2.5px] rounded-full bg-brand" />
                <span className="eq-bar-2 w-[2.5px] rounded-full bg-brand" />
                <span className="eq-bar-3 w-[2.5px] rounded-full bg-brand" />
                <span className="eq-bar-4 w-[2.5px] rounded-full bg-brand" />
              </span>
            ) : (
              <>
                <span className="group-hover:hidden">
                  {String(resolvedNum)}
                </span>
                <span
                  className="hidden group-hover:inline-flex items-center justify-center text-[var(--sn-text-primary)]"
                  aria-hidden="true"
                >
                  <PlayIcon className="w-3.5 h-3.5" />
                </span>
              </>
            )}
          </span>

          {!isAlbumVariant ? (
            <Cover
              title={album ?? title}
              subtitle={artist}
              src={coverSrc ?? null}
              size="sm"
            />
          ) : null}

          <div
            className={`min-w-0 flex-1 grid grid-cols-1 items-center gap-0.5 sm:gap-2 ${
              isAlbumVariant
                ? 'sm:grid-cols-[1.6fr_1fr]'
                : 'sm:grid-cols-[1.5fr_1fr_1fr]'
            }`}
          >
            <div className="min-w-0 flex items-center gap-1.5 sm:gap-2">
              <p
                className={`truncate font-medium transition-colors ${
                  isPlaying
                    ? 'text-brand font-semibold'
                    : 'text-[var(--sn-text-primary)]'
                }`}
              >
                {title}
              </p>
              {badgeSlot}
              {showInlineQualityBadge && resolvedHiRes ? (
                <HiResBadge
                  active={isPlaying}
                  detail={
                    codec
                      ? `Hi-Res, verlustfrei (${codec})`
                      : 'Hi-Res, verlustfrei'
                  }
                />
              ) : null}
            </div>
            <p className="truncate text-studio-muted text-xs sm:text-[13px]">
              {artist}
              {subtitleSlot ? (
                <span className="ml-1.5 text-[11px] sn-text-muted sm:hidden">
                  {subtitleSlot}
                </span>
              ) : null}
            </p>
            {!isAlbumVariant ? (
              <p className="hidden truncate text-studio-muted sm:block">
                {album ?? '—'}
              </p>
            ) : null}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          {resolvedQualityChip ? (
            <span className="sn-chip hidden sm:inline-flex">
              {resolvedQualityChip}
            </span>
          ) : null}

          {onToggleFavorite ? (
            <button
              type="button"
              aria-label={
                isFavorite
                  ? `${title} aus Favoriten entfernen`
                  : `${title} favorisieren`
              }
              aria-pressed={isFavorite}
              onClick={onToggleFavorite}
              className={`sn-icon-btn sn-icon-btn-ghost ${
                onOpenMenu ? 'hidden sm:inline-flex ' : ''
              }${
                isFavorite
                  ? 'text-brand hover:bg-brand/10'
                  : 'sn-hover-reveal text-studio-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
              }`}
            >
              <HeartIcon
                filled={isFavorite}
                className={`w-4 h-4 ${isFavorite ? 'sn-heart-pop' : ''}`}
              />
            </button>
          ) : null}

          <span className="sn-tabular w-9 sm:w-11 text-right text-[11px] sm:text-xs text-studio-muted">
            {formatDurationSeconds(durationSeconds)}
          </span>

          {onAddToQueue ? (
            <IconButton
              label={`${title} in die Warteschlange`}
              onClick={onAddToQueue}
              className={onOpenMenu ? 'hidden sm:inline-flex' : ''}
            >
              <PlusIcon className="w-3.5 h-3.5" />
            </IconButton>
          ) : null}

          {onOpenMenu ? (
            <IconButton
              label={menuLabel ?? `Optionen für ${title}`}
              onClick={onOpenMenu}
            >
              <MoreHorizontalIcon className="w-4 h-4" />
            </IconButton>
          ) : null}

          {trailingSlot}
        </div>
      </div>
    </li>
  );
});

export function List({
  ariaLabel,
  children,
}: {
  ariaLabel: string;
  children: ReactNode;
}) {
  return (
    <ul aria-label={ariaLabel} className="sn-list-reveal space-y-0.5">
      {children}
    </ul>
  );
}

/* ==========================================================================
   9. Toast (eigene Datei)
   ========================================================================== */
export * from './toast.js';

/* ==========================================================================
   10. Skeleton (Calm Loading Placeholders)
   ========================================================================== */
export interface SkeletonProps {
  variant?: 'line' | 'title' | 'cover' | 'row' | undefined;
  count?: number | undefined;
  className?: string | undefined;
}

export function Skeleton({
  variant = 'row',
  count = 3,
  className,
}: SkeletonProps) {
  if (className) {
    return (
      <div
        aria-busy="true"
        aria-label="Inhalt wird geladen"
        className={`sn-skeleton ${className}`}
      />
    );
  }

  const items = Array.from({ length: Math.max(1, count) }, (_, i) => i);

  if (variant === 'cover') {
    return (
      <div
        aria-busy="true"
        aria-label="Cover wird geladen"
        className="sn-skeleton h-36 w-36 rounded-xl"
      />
    );
  }

  if (variant === 'title') {
    return (
      <div
        aria-busy="true"
        aria-label="Überschrift wird geladen"
        className="sn-skeleton h-7 w-48"
      />
    );
  }

  if (variant === 'line') {
    return (
      <div
        aria-busy="true"
        aria-label="Text wird geladen"
        className="space-y-2"
      >
        {items.map((idx) => (
          <div key={idx} className="sn-skeleton h-4 w-full" />
        ))}
      </div>
    );
  }

  return (
    <div
      aria-busy="true"
      aria-label="Titelliste wird geladen"
      className="space-y-2.5"
    >
      {items.map((idx) => (
        <div
          key={idx}
          className="sn-surface-interactive flex items-center gap-3 px-3 py-2"
        >
          <div className="sn-skeleton h-11 w-11 shrink-0 rounded-md" />
          <div className="flex-1 space-y-2">
            <div className="sn-skeleton h-3.5 w-2/5" />
            <div className="sn-skeleton h-3 w-3/5" />
          </div>
          <div className="sn-skeleton h-3.5 w-10" />
        </div>
      ))}
    </div>
  );
}

/* ==========================================================================
   11. EmptyState & ErrorState (Consistent Zero-Data and Failure Panels)
   ========================================================================== */
export interface StateAction {
  label: string;
  onClick: () => void;
}

export interface EmptyStateProps {
  title: string;
  description?: string | undefined;
  icon?: ReactNode | undefined;
  action?: StateAction | undefined;
  className?: string | undefined;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      role="status"
      className={`sn-surface rounded-xl flex flex-col items-center gap-2.5 p-8 text-center ${className ?? ''}`.trim()}
    >
      {icon ? (
        <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-lg text-[var(--sn-text-muted)]">
          {icon}
        </div>
      ) : null}
      <p className="text-sm font-semibold">{title}</p>
      {description ? (
        <p className="sn-text-secondary max-w-md text-xs leading-relaxed">
          {description}
        </p>
      ) : null}
      {action ? (
        <div className="pt-2">
          <Button variant="secondary" onClick={action.onClick}>
            {action.label}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export interface ErrorStateProps {
  title?: string | undefined;
  message?: string | undefined;
  onRetry?: (() => void) | undefined;
  className?: string | undefined;
}

export function ErrorState({
  title = 'Etwas ist schiefgelaufen',
  message,
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={`flex flex-col items-center gap-2 rounded-xl border border-[var(--sn-danger)]/35 bg-[var(--sn-danger)]/10 p-8 text-center ${className ?? ''}`}
    >
      <p className="sn-text-danger text-sm font-semibold">{title}</p>
      {message ? (
        <p className="sn-text-secondary max-w-md text-xs leading-relaxed">
          {message}
        </p>
      ) : null}
      {onRetry ? (
        <div className="pt-2">
          <Button variant="secondary" onClick={onRetry}>
            Erneut versuchen
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/* ==========================================================================
   12. SectionHeader (Abschnittstitel mit optionalem „Alle anzeigen“)
   ========================================================================== */
export interface SectionHeaderProps {
  title: string;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
  level?: 'title' | 'headline' | undefined;
}

export function SectionHeader({
  title,
  actionLabel = 'Alle anzeigen',
  onAction,
  level = 'title',
}: SectionHeaderProps) {
  const Heading = level === 'title' ? 'h2' : 'h3';
  return (
    <div className="sn-section-header">
      <div className="min-w-0">
        <Heading className={level === 'title' ? 'sn-title' : 'sn-headline'}>
          {title}
        </Heading>
      </div>
      {onAction ? (
        <button type="button" className="sn-section-link" onClick={onAction}>
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}

/* ==========================================================================
   13. ConfirmDialog (Accessible Destructive & Confirmation Modal)
   ========================================================================== */
export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string | undefined;
  cancelLabel?: string | undefined;
  variant?: 'danger' | 'primary' | undefined;
  busy?: boolean | undefined;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Bestätigen',
  cancelLabel = 'Abbrechen',
  variant = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const descId = useId();
  return (
    <SheetShell
      open={open}
      onClose={() => {
        if (!busy) onCancel();
      }}
      label={title}
      role="alertdialog"
      describedBy={descId}
      size="sm"
    >
      <div className="pt-3 sm:pt-6">
        <h2 className="st-display text-[21px] font-semibold leading-tight">
          {title}
        </h2>
        <p
          id={descId}
          className="mt-2 text-[15px] leading-relaxed text-[var(--st-text-2)]"
        >
          {description}
        </p>
        <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
          <Button
            variant={variant}
            fullWidth
            disabled={busy}
            onClick={onConfirm}
            className="min-h-12 sm:order-last"
          >
            {busy ? 'Bitte warten…' : confirmLabel}
          </Button>
          <Button
            variant="secondary"
            fullWidth
            disabled={busy}
            onClick={onCancel}
            className="min-h-12"
            data-autofocus=""
          >
            {cancelLabel}
          </Button>
        </div>
      </div>
    </SheetShell>
  );
}

/* ==========================================================================
   14. Disclosure (Progressive Disclosure Accordion for Studio & Onboarding)
   ========================================================================== */
export interface DisclosureProps {
  title: string;
  summary?: string | undefined;
  defaultOpen?: boolean | undefined;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  children: ReactNode;
  className?: string | undefined;
}

export function Disclosure({
  title,
  summary,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  children,
  className = '',
}: DisclosureProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : internalOpen;
  const contentId = useId();

  function toggle() {
    const next = !isOpen;
    if (!isControlled) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  }

  return (
    <div className={`border-t border-[var(--st-hairline)] ${className}`.trim()}>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={contentId}
        onClick={toggle}
        className="st-focus flex min-h-[60px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-2 py-2.5 text-left"
      >
        <div className="min-w-0">
          <p className="truncate text-[15px] font-medium">{title}</p>
          {summary ? (
            <p className="text-[13px] text-studio-muted truncate mt-0.5">
              {summary}
            </p>
          ) : null}
        </div>
        <ChevronDownIcon
          className={`w-4 h-4 shrink-0 text-studio-muted transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-[var(--sn-text-primary)]' : ''
          }`}
        />
      </button>
      <AnimatePresence initial={false}>
        {isOpen ? (
          <motion.div
            id={contentId}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={SPRING.soft}
            className="overflow-hidden"
          >
            <div className="space-y-3 px-2 pb-5 pt-1">{children}</div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  ariaLabel,
  className = '',
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  const id = useId();
  const handleToggle = () => {
    if (!disabled) {
      onChange(!checked);
    }
  };

  const control = (
    <button
      id={label ? id : undefined}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel ?? label}
      disabled={disabled}
      onClick={handleToggle}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sn-focus-ring)] disabled:opacity-50 disabled:cursor-not-allowed ${
        checked
          ? 'bg-[var(--sn-accent)] border-transparent'
          : 'bg-[var(--sn-bg-interactive)] border-[var(--sn-border-strong)]'
      }`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  );

  if (!label && !description) {
    return (
      <div className={`inline-flex items-center ${className}`.trim()}>
        {control}
      </div>
    );
  }

  return (
    <div
      className={`flex items-center justify-between gap-3 ${className}`.trim()}
    >
      <label
        htmlFor={label ? id : undefined}
        className={`min-w-0 flex-1 space-y-0.5 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}
      >
        {label ? (
          <span className="block text-[16px] font-semibold text-[var(--sn-text-primary)]">
            {label}
          </span>
        ) : null}
        {description ? (
          <span className="block text-[14px] text-studio-muted leading-snug">
            {description}
          </span>
        ) : null}
      </label>
      {control}
    </div>
  );
}

export interface SegmentedControlOption<T extends string = string> {
  value: T;
  label: string;
  badge?: string | number;
  icon?: ReactNode;
  disabled?: boolean;
}

export function SegmentedControl<T extends string>({
  ariaLabel,
  value,
  onChange,
  options,
  size = 'md',
  fullWidth = false,
  className = '',
}: {
  ariaLabel: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly SegmentedControlOption<T>[];
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  className?: string;
}) {
  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const enabledOptions = options.filter((o) => !o.disabled);
    if (enabledOptions.length === 0) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (idx + 1) % options.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (idx - 1 + options.length) % options.length;
    }
    if (nextIdx >= 0) {
      const target = options[nextIdx];
      if (target && !target.disabled) {
        e.preventDefault();
        onChange(target.value);
      }
    }
  };

  const indicatorId = useId();
  const sizeClass =
    size === 'sm' ? 'min-h-9 px-3.5 text-[13px]' : 'min-h-10 px-4 text-[14px]';

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`inline-flex items-center rounded-full bg-[var(--st-fill)] p-1 ${
        fullWidth ? 'w-full' : ''
      } ${className}`.trim()}
    >
      {options.map((opt, idx) => {
        const selected = opt.value === value;
        return (
          <motion.button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={opt.disabled}
            onClick={() => {
              onChange(opt.value);
            }}
            onKeyDown={(e) => {
              handleKeyDown(e, idx);
            }}
            whileTap={{ scale: 0.95 }}
            transition={SPRING.snappy}
            className={`st-focus relative inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${sizeClass} ${
              fullWidth ? 'min-w-0 flex-1' : ''
            }`}
            style={{
              color: selected ? 'var(--st-bg)' : 'var(--st-text-2)',
              transition: 'color 200ms ease',
            }}
          >
            {selected ? (
              <motion.span
                layoutId={indicatorId}
                transition={SPRING.snappy}
                aria-hidden="true"
                className="absolute inset-0 rounded-full bg-[var(--st-text)]"
              />
            ) : null}
            {opt.icon ? <span className="relative">{opt.icon}</span> : null}
            <span className="relative truncate">{opt.label}</span>
            {opt.badge !== undefined ? (
              <span className="st-tabular relative text-[11px] opacity-60">
                {opt.badge}
              </span>
            ) : null}
          </motion.button>
        );
      })}
    </div>
  );
}

const FORM_ALERT_CLASSES = {
  danger: 'sn-badge-danger',
  warning: 'sn-badge-warning',
  success: 'sn-badge-success',
  info: 'sn-badge-accent',
} as const;

export function FormAlert({
  tone = 'danger',
  title,
  message,
  className = '',
}: {
  tone?: 'danger' | 'warning' | 'success' | 'info';
  title?: string;
  message: string;
  className?: string;
}) {
  return (
    <div
      role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}
      className={`rounded-xl border px-3.5 py-2.5 text-[14px] leading-relaxed ${FORM_ALERT_CLASSES[tone]} ${className}`.trim()}
    >
      {title ? <p className="font-semibold mb-0.5">{title}</p> : null}
      <p className="font-medium">{message}</p>
    </div>
  );
}
