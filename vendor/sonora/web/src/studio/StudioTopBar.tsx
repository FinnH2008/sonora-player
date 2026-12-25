import {
  AnimatePresence,
  motion,
  useMotionValueEvent,
  useScroll,
} from 'motion/react';
import { type ReactNode, useState } from 'react';
import type { LiveIngestStatusPillInfo } from '../features/shell/StudioShellChrome.js';
import { BackIcon, CommandIcon, ForwardIcon, SyncIcon } from './icons.js';
import { SPRING } from './motion.js';

export interface StudioTopBarProps {
  /** Die Ansicht darunter ist immer dunkel, auch im hellen Modus. */
  onDark?: boolean;
  brandName: string;
  sectionLabel: string;
  detailLabel: string | null;
  userInitials: string;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onOpenCommandPalette: () => void;
  onOpenProfile: () => void;
  isAdmin: boolean;
  isSyncing: boolean;
  onQuickSync: () => void;
  ingestStatus?: LiveIngestStatusPillInfo | null | undefined;
}

/** Anteil (0–1) der bereits eingelesenen Titel, für den Fortschrittsring. */
export function resolveIngestProgress(
  status: LiveIngestStatusPillInfo | null | undefined,
): { active: boolean; ratio: number; label: string } {
  if (!status) return { active: false, ratio: 0, label: '' };
  const active =
    status.scanRunning || status.running || status.discoveredCount > 0;
  if (!active) return { active: false, ratio: 0, label: '' };
  const total = Math.max(
    status.totalActiveTracks,
    status.enrichedCount + status.discoveredCount,
  );
  const { progress } = status;
  if (status.running && progress && progress.total > 0) {
    const ratio = Math.min(1, progress.done / progress.total);
    const name =
      progress.kind === 'covers'
        ? 'Cover'
        : progress.kind === 'tags'
          ? 'Angaben'
          : 'Einlesen';
    return {
      active,
      ratio,
      label: `${name} ${String(Math.min(99, Math.floor(ratio * 100)))} %`,
    };
  }
  if (status.running || status.discoveredCount > 0) {
    const ratio = total > 0 ? Math.min(1, status.enrichedCount / total) : 0;
    return {
      active,
      ratio,
      label: `Einlesen ${String(status.enrichedCount)} von ${String(total)}`,
    };
  }
  return { active, ratio: 0, label: 'Ordner werden durchsucht' };
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: disabled ? 1 : 0.86 }}
      transition={SPRING.snappy}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--st-text)] transition-opacity disabled:opacity-30"
    >
      {children}
    </motion.button>
  );
}

/**
 * Schlanke Kopfleiste: anfangs durchsichtig, beim Scrollen wird sie zu Glas.
 * Der Bereichstitel blendet weich über, Zurück erscheint nur, wenn es ein
 * Zurück gibt.
 */
export function StudioTopBar({
  onDark = false,
  brandName,
  sectionLabel,
  detailLabel,
  userInitials,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  onOpenCommandPalette,
  onOpenProfile,
  isAdmin,
  isSyncing,
  onQuickSync,
  ingestStatus,
}: StudioTopBarProps) {
  const { scrollY } = useScroll();
  const [scrolled, setScrolled] = useState(false);
  const [titleVisible, setTitleVisible] = useState(false);
  useMotionValueEvent(scrollY, 'change', (y) => {
    setScrolled(y > 8);
    setTitleVisible(y > 64);
  });
  // Wie bei großen Titeln üblich: erst beim Scrollen (oder auf Detailseiten) in die Leiste.
  const showTitle = titleVisible || detailLabel !== null;
  const ingest = resolveIngestProgress(ingestStatus);
  const title = detailLabel ?? sectionLabel;
  const ringCircumference = 2 * Math.PI * 17;

  return (
    <header
      data-theme={onDark ? 'dark' : undefined}
      className="sticky top-0 z-[var(--sn-z-topbar)]"
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
    >
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        initial={false}
        animate={{ opacity: scrolled ? 1 : 0 }}
        transition={{ duration: 0.32 }}
        style={{
          background: 'var(--st-glass-strong)',
          WebkitBackdropFilter: 'blur(28px) saturate(180%)',
          backdropFilter: 'blur(28px) saturate(180%)',
          borderBottom: '1px solid var(--st-hairline)',
        }}
      />
      <div className="relative mx-auto flex h-14 max-w-[1400px] items-center gap-1 px-2 sm:px-4 lg:px-6">
        <AnimatePresence initial={false}>
          {canGoBack ? (
            <motion.div
              key="back"
              initial={{ opacity: 0, x: -12, width: 0 }}
              animate={{ opacity: 1, x: 0, width: 40 }}
              exit={{ opacity: 0, x: -12, width: 0 }}
              transition={SPRING.snappy}
            >
              <IconButton label="Zurück" onClick={onBack}>
                <BackIcon />
              </IconButton>
            </motion.div>
          ) : null}
        </AnimatePresence>
        <div className="hidden lg:block">
          <IconButton
            label="Vorwärts"
            onClick={onForward}
            disabled={!canGoForward}
          >
            <ForwardIcon />
          </IconButton>
        </div>

        <div className="relative min-w-0 flex-1 overflow-hidden px-2">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.p
              key={showTitle ? title : 'leer'}
              aria-hidden={showTitle ? undefined : true}
              initial={{ y: 14, opacity: 0, filter: 'blur(6px)' }}
              animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
              exit={{ y: -14, opacity: 0, filter: 'blur(6px)' }}
              transition={SPRING.soft}
              className="st-display truncate text-[17px] font-semibold text-[var(--st-text)]"
            >
              {showTitle ? title : '\u00a0'}
            </motion.p>
          </AnimatePresence>
          <span className="sr-only">
            {brandName}: {title}
          </span>
        </div>

        <AnimatePresence>
          {ingest.active ? (
            <motion.span
              key="ingest"
              role="status"
              aria-live="polite"
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.7 }}
              transition={SPRING.bouncy}
              className="hidden items-center gap-1.5 pr-1 text-[12px] text-[var(--st-text-2)] sm:inline-flex st-tabular"
            >
              {ingest.label}
            </motion.span>
          ) : null}
        </AnimatePresence>

        {isAdmin ? (
          <div className="relative">
            <IconButton
              label="Mediathek abgleichen"
              onClick={onQuickSync}
              disabled={isSyncing}
            >
              <span
                className="flex"
                style={{
                  animation:
                    isSyncing || ingest.active
                      ? 'st-spin 1.1s linear infinite'
                      : undefined,
                }}
              >
                <SyncIcon size={20} />
              </span>
            </IconButton>
            {ingest.active && ingest.ratio > 0 ? (
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -rotate-90"
                viewBox="0 0 40 40"
              >
                <circle
                  cx="20"
                  cy="20"
                  r="17"
                  fill="none"
                  stroke="var(--st-accent)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringCircumference * (1 - ingest.ratio)}
                  style={{ transition: 'stroke-dashoffset 600ms ease' }}
                />
              </svg>
            ) : null}
          </div>
        ) : null}

        <div className="hidden sm:block">
          <IconButton
            label="Befehle und Schnellsuche (⌘K)"
            onClick={onOpenCommandPalette}
          >
            <CommandIcon size={20} />
          </IconButton>
        </div>

        <motion.button
          type="button"
          whileTap={{ scale: 0.88 }}
          transition={SPRING.snappy}
          onClick={onOpenProfile}
          aria-label="Profil und Einstellungen"
          className="ml-1 flex h-9 w-9 items-center justify-center rounded-full text-[12px] font-semibold text-[var(--st-text)]"
          style={{
            background:
              'linear-gradient(140deg, var(--st-accent) -40%, var(--st-raised) 70%)',
            border: '1px solid var(--st-hairline-strong)',
          }}
        >
          {userInitials}
        </motion.button>
      </div>
    </header>
  );
}
