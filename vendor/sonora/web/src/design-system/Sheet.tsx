import {
  AnimatePresence,
  motion,
  type PanInfo,
  useDragControls,
  useIsPresent,
  useReducedMotion,
} from 'motion/react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon } from '../studio/icons.js';
import { SPRING, staggerDelay } from '../studio/motion.js';
import { triggerHapticFeedback } from '../utils/gestures.js';

/** Alles, was mit der Tabulatortaste erreichbar ist. */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

/** Ab hier wird aus dem Blatt am unteren Rand ein Fenster in der Mitte. */
const WIDE_QUERY = '(min-width: 640px)';

/** Mehrere Blätter können sich stapeln; erst das letzte gibt die Seite frei. */
let scrollLocks = 0;

export function lockPageScroll(): () => void {
  scrollLocks += 1;
  document.body.style.overflow = 'hidden';
  return () => {
    scrollLocks -= 1;
    if (scrollLocks === 0) document.body.style.overflow = '';
  };
}

/** Rollt nur den Inhalt des Blatts; scrollIntoView würde die Seite mitziehen. */
function centerInScroller(el: HTMLElement): void {
  const scroller = el.closest<HTMLElement>('[data-sheet-scroll]');
  if (!scroller) return;
  const offset =
    el.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  scroller.scrollTop += offset - (scroller.clientHeight - el.offsetHeight) / 2;
}

interface SheetShellProps {
  open: boolean;
  onClose: () => void;
  /** Name des Blatts für Vorleseprogramme. */
  label: string;
  role?: 'dialog' | 'alertdialog';
  describedBy?: string | undefined;
  /** „top“ lässt unten Platz für die Bildschirmtastatur. */
  placement?: 'sheet' | 'top';
  /** Schmal für Fragen, breit für Suche und Übersichten. */
  size?: 'sm' | 'md' | 'lg';
  /** Fester Kopf; an ihm lässt sich das Blatt nach unten wegziehen. */
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

const SIZE_CLASS = {
  sm: 'sm:max-w-[420px]',
  md: 'sm:max-w-[560px]',
  lg: 'sm:max-w-[680px]',
} as const;

/**
 * Das eine Glas-Blatt der App. Alle Menüs, Auswahlen, Fragen und Fenster
 * liegen darauf: auf dem Handy von unten hereinfedernd und nach unten
 * wegziehbar, auf großen Bildschirmen mittig. Es hält den Fokus, schließt mit
 * Escape und gibt den Fokus danach zurück.
 *
 * Ein Element mit `data-autofocus` erhält beim Öffnen den Fokus.
 */
export function SheetShell({ open, ...panel }: SheetShellProps) {
  const node = (
    <AnimatePresence>{open ? <SheetPanel {...panel} /> : null}</AnimatePresence>
  );
  return typeof document !== 'undefined'
    ? createPortal(node, document.body)
    : node;
}

function SheetPanel({
  onClose,
  label,
  role = 'dialog',
  describedBy,
  placement = 'sheet',
  size = 'md',
  header,
  footer,
  children,
}: Omit<SheetShellProps, 'open'>) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const isPresent = useIsPresent();
  const reduceMotion = useReducedMotion() ?? false;
  const dragControls = useDragControls();
  const [isWide] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(WIDE_QUERY).matches,
  );
  const fromBottom = placement === 'sheet' && !isWide;

  useEffect(() => {
    const panel = panelRef.current;
    if (!isPresent || !panel) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const target = panel.querySelector<HTMLElement>('[data-autofocus]');
    (target ?? panel).focus({ preventScroll: true });
    if (target) centerInScroller(target);

    const onKeyDown = (event: KeyboardEvent) => {
      const modals = document.querySelectorAll('[aria-modal="true"]');
      if (modals.length > 0 && modals[modals.length - 1] !== panel) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = getFocusableElements(panel);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    const unlock = lockPageScroll();
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      unlock();
      previousFocus?.focus({ preventScroll: true });
    };
  }, [isPresent]);

  const startDrag = (event: ReactPointerEvent) => {
    if (fromBottom && !reduceMotion) dragControls.start(event);
  };
  const handleDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 110 || info.velocity.y > 600) {
      triggerHapticFeedback(10);
      onCloseRef.current();
    }
  };

  const hidden = fromBottom
    ? { y: '100%', opacity: 1, scale: 1 }
    : { y: placement === 'top' ? -18 : 22, opacity: 0, scale: 0.96 };

  return (
    <div
      className={`fixed inset-0 z-[var(--sn-z-sheet)] flex justify-center ${
        placement === 'top'
          ? 'items-start p-3 pt-[max(0.75rem,var(--sn-safe-top))] sm:pt-20'
          : 'items-end pt-[max(0.75rem,var(--sn-safe-top))] sm:items-center sm:p-6'
      }`}
      style={{ pointerEvents: isPresent ? undefined : 'none' }}
      data-no-sheet-swipe="true"
    >
      <motion.div
        aria-hidden="true"
        className="st-sheet-backdrop absolute inset-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.24 }}
        onClick={() => {
          onCloseRef.current();
        }}
      />
      <motion.div
        ref={panelRef}
        role={role}
        aria-modal={isPresent}
        aria-label={label}
        aria-describedby={describedBy}
        tabIndex={-1}
        initial={hidden}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        exit={{ ...hidden, transition: { duration: 0.22, ease: 'easeIn' } }}
        transition={fromBottom ? SPRING.glide : SPRING.soft}
        drag={fromBottom && !reduceMotion ? 'y' : false}
        dragListener={false}
        dragControls={dragControls}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.8 }}
        onDragEnd={handleDragEnd}
        className={`st-sheet relative flex max-h-full w-full flex-col overflow-hidden outline-none sm:max-h-[min(100%,820px)] ${SIZE_CLASS[size]} ${
          fromBottom ? 'st-sheet--bottom' : ''
        }`}
      >
        <div
          onPointerDown={startDrag}
          className={fromBottom ? 'shrink-0 touch-none' : 'shrink-0'}
        >
          {fromBottom ? (
            <span
              aria-hidden="true"
              className="mx-auto mb-1 mt-2.5 block h-1.5 w-10 rounded-full bg-[var(--st-hairline-strong)]"
            />
          ) : null}
          {header ?? <div className="hidden h-5 sm:block" />}
        </div>
        <div
          data-sheet-scroll
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 sm:px-6"
          style={{
            paddingBottom:
              footer || !fromBottom
                ? '1.25rem'
                : 'calc(1.25rem + env(safe-area-inset-bottom, 0px))',
          }}
        >
          {children}
        </div>
        {footer}
      </motion.div>
    </div>
  );
}

/** Kopfzeile mit großem Titel und rundem Schließen-Knopf. */
function SheetHeader({
  title,
  subtitle,
  onClose,
}: {
  title: string;
  subtitle?: string | null | undefined;
  onClose: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 px-5 pb-4 pt-2 sm:px-6 sm:pt-5">
      <div className="min-w-0 pt-1.5">
        <h2 className="st-display line-clamp-2 text-[21px] font-semibold leading-tight">
          {title}
        </h2>
        {subtitle ? (
          <p className="mt-1 truncate text-[14px] text-[var(--st-text-2)]">
            {subtitle}
          </p>
        ) : null}
      </div>
      <motion.button
        type="button"
        aria-label={`${title} schließen`}
        onClick={onClose}
        whileTap={{ scale: 0.86 }}
        transition={SPRING.bouncy}
        className="st-focus flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--st-fill)]"
      >
        <CloseIcon size={18} />
      </motion.button>
    </div>
  );
}

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string | null | undefined;
  size?: 'sm' | 'md' | 'lg';
  /** Bleibt unter dem scrollenden Inhalt stehen. */
  footer?: ReactNode;
  children: ReactNode;
}

/** Glas-Blatt mit Titel und Schließen-Knopf. */
export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  footer,
  children,
}: SheetProps) {
  return (
    <SheetShell
      open={open}
      onClose={onClose}
      label={title}
      size={size}
      header={
        <SheetHeader title={title} subtitle={subtitle} onClose={onClose} />
      }
      footer={footer}
    >
      {children}
    </SheetShell>
  );
}

/** Eine Aktion in einem Menü-Blatt. Mit `href` lädt sie eine Datei herunter. */
export function SheetAction({
  icon,
  label,
  hint,
  danger = false,
  disabled = false,
  href,
  download,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  hint?: string | undefined;
  danger?: boolean;
  disabled?: boolean;
  href?: string;
  download?: string;
  onClick: () => void;
}) {
  const className = `st-focus flex min-h-[52px] w-full cursor-pointer items-center gap-3.5 rounded-xl px-2 text-left text-[15px] hover:bg-[var(--st-fill)] disabled:cursor-default disabled:opacity-45 disabled:hover:bg-transparent ${
    danger ? 'text-[var(--sn-danger)]' : ''
  }`;
  const content = (
    <>
      <span
        className={`flex w-6 shrink-0 justify-center ${
          danger ? '' : 'text-[var(--st-text-2)]'
        }`}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1 py-1.5">
        <span className="block font-medium">{label}</span>
        {hint ? (
          <span className="block text-[13px] text-[var(--st-text-2)]">
            {hint}
          </span>
        ) : null}
      </span>
    </>
  );
  if (href) {
    return (
      <motion.a
        href={href}
        download={download ?? true}
        onClick={onClick}
        whileTap={{ scale: 0.98 }}
        transition={SPRING.snappy}
        className={className}
      >
        {content}
      </motion.a>
    );
  }
  return (
    <motion.button
      type="button"
      disabled={disabled}
      onClick={onClick}
      whileTap={{ scale: 0.98 }}
      transition={SPRING.snappy}
      className={className}
    >
      {content}
    </motion.button>
  );
}

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
}

/**
 * Auswahl als Blatt statt als Menü des Betriebssystems, damit sie überall
 * gleich aussieht. Antippen übernimmt und schließt.
 */
export function ChoiceSheet<T extends string>({
  open,
  onClose,
  title,
  value,
  options,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  value: T;
  options: readonly ChoiceOption<T>[];
  onChange: (next: T) => void;
}) {
  const indicatorId = useId();
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );

  const moveFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const rows = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]'),
    );
    const current = rows.findIndex((row) => row === document.activeElement);
    rows[(current + step + rows.length) % rows.length]?.focus();
  };

  return (
    <Sheet open={open} onClose={onClose} title={title} size="sm">
      <div role="radiogroup" aria-label={title} onKeyDown={moveFocus}>
        {options.map((option, index) => {
          const selected = option.value === value;
          return (
            <motion.button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={index === selectedIndex ? 0 : -1}
              data-autofocus={index === selectedIndex ? '' : undefined}
              onClick={() => {
                triggerHapticFeedback(8);
                onChange(option.value);
                onClose();
              }}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                ...SPRING.soft,
                delay: staggerDelay(Math.abs(index - selectedIndex), 0.02, 0.2),
              }}
              whileTap={{ scale: 0.97 }}
              className="st-focus relative flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-3 rounded-2xl px-4 py-2 text-left text-[16px] font-medium"
              style={{ color: selected ? 'var(--st-bg)' : 'var(--st-text)' }}
            >
              {selected ? (
                <motion.span
                  layoutId={indicatorId}
                  transition={SPRING.snappy}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-2xl bg-[var(--st-text)]"
                />
              ) : null}
              <span className="relative min-w-0">{option.label}</span>
              {selected ? <CheckMark /> : null}
            </motion.button>
          );
        })}
      </div>
    </Sheet>
  );
}

/** Haken, der sich beim Öffnen zeichnet. */
function CheckMark() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="relative h-5 w-5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <motion.path
        d="M5 12.5l4.5 4.5L19 7.5"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.32, delay: 0.16 }}
      />
    </svg>
  );
}

/** Auswahlfeld: zeigt die aktuelle Wahl und öffnet sie als Blatt. */
export function Select<T extends string>({
  label,
  hideLabel = false,
  value,
  options,
  onChange,
  rightSlot,
  compact = false,
}: {
  label: string;
  hideLabel?: boolean;
  value: T;
  options: readonly ChoiceOption<T>[];
  onChange: (next: T) => void;
  rightSlot?: ReactNode;
  /** So breit wie der Inhalt statt über die ganze Zeile. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  return (
    <div className={compact ? 'shrink-0' : 'w-full space-y-1.5'}>
      {hideLabel ? null : (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] text-[var(--st-text-2)]">{label}</span>
          {rightSlot}
        </div>
      )}
      <motion.button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? 'nichts gewählt'}`}
        onClick={() => {
          setOpen(true);
        }}
        whileTap={{ scale: 0.98 }}
        transition={SPRING.snappy}
        className={`sn-input flex cursor-pointer items-center justify-between gap-2 text-left text-[16px] ${
          compact ? 'w-auto' : ''
        }`}
      >
        <span className="truncate">{current?.label ?? ''}</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="h-4 w-4 shrink-0 text-[var(--st-text-2)]"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M8 9.5L12 5.5L16 9.5M8 14.5L12 18.5L16 14.5" />
        </svg>
      </motion.button>
      <ChoiceSheet
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title={label}
        value={value}
        options={options}
        onChange={onChange}
      />
    </div>
  );
}
