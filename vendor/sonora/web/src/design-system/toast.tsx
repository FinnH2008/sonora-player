import { ConfigError } from '@sonora/core';
import {
  AnimatePresence,
  animate,
  motion,
  useIsPresent,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CheckIcon,
  CloseIcon,
  HeartIcon,
  MusicNoteIcon,
  QueueListIcon,
} from '../components/StudioIcons.js';
import { EASE, SPRING } from '../studio/motion.js';
import './toast.css';

export type ToastTone = 'info' | 'success' | 'danger';
export type ToastIcon = 'heart' | 'heart-off' | 'queue' | 'playlist';

/** Womit die Meldung bebildert wird. */
export interface ToastLook {
  icon?: ToastIcon | undefined;
  /** Cover für die kleine Platte. */
  coverSrc?: string | null | undefined;
}

export interface ToastMessage extends ToastLook {
  id: string;
  title: string;
  detail?: string | undefined;
  tone: ToastTone;
  /** Zählt hoch, wenn dieselbe Meldung ersetzt wird. */
  revision: number;
}

export interface ToastActionsContextValue {
  pushToast: (title: string, detailOrTone?: string, look?: ToastLook) => void;
  dismissToast: (id: string) => void;
}

export const ToastActionsContext =
  createContext<ToastActionsContextValue | null>(null);
export const ToastStateContext = createContext<readonly ToastMessage[]>([]);

const MAX_TOASTS = 3;

function isToastTone(value: string | undefined): value is ToastTone {
  return value === 'info' || value === 'success' || value === 'danger';
}

/** Lange Texte bleiben länger stehen. */
export function toastDuration(message: {
  title: string;
  detail?: string | undefined;
}): number {
  const length = message.title.length + (message.detail?.length ?? 0);
  return Math.min(7500, 2600 + length * 38);
}

function topicOf({ icon, title }: Pick<ToastMessage, 'icon' | 'title'>) {
  if (icon === 'heart' || icon === 'heart-off') return 'heart';
  return icon ?? title;
}

/** Gleiches Thema ersetzt die alte Meldung, statt einen Stapel zu bauen. */
export function addToast(
  toasts: readonly ToastMessage[],
  next: Omit<ToastMessage, 'revision'>,
): ToastMessage[] {
  const known = toasts.find(
    (item) => item.tone !== 'danger' && topicOf(item) === topicOf(next),
  );
  if (known && next.tone !== 'danger') {
    return toasts.map((item) =>
      item === known
        ? { ...next, id: known.id, revision: known.revision + 1 }
        : item,
    );
  }
  return [...toasts.slice(1 - MAX_TOASTS), { ...next, revision: 0 }];
}

function ToastGlyph({ icon, tone }: Pick<ToastMessage, 'icon' | 'tone'>) {
  if (icon === 'heart') return <HeartIcon filled className="h-full w-full" />;
  if (icon === 'heart-off') return <HeartIcon className="h-full w-full" />;
  if (icon === 'queue' || icon === 'playlist') {
    return <QueueListIcon className="h-full w-full" />;
  }
  if (tone === 'danger') {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 5v9M12 18.6v.1"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (tone === 'success') return <CheckIcon className="h-full w-full" />;
  return <MusicNoteIcon className="h-full w-full" />;
}

/** Kleine Platte: mit Cover liegt das Zeichen am Rand, sonst auf dem Etikett. */
function ToastDisc({ message }: { message: ToastMessage }) {
  const { coverSrc } = message;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const hasCover = Boolean(coverSrc) && failedSrc !== coverSrc;
  return (
    <span className="toast__disc" data-cover={hasCover}>
      {hasCover && coverSrc ? (
        <img
          src={coverSrc}
          alt=""
          onError={() => {
            setFailedSrc(coverSrc);
          }}
        />
      ) : null}
      <motion.span
        key={message.revision}
        className="toast__glyph"
        initial={{ scale: 0.2, rotate: -40 }}
        animate={{ scale: 1, rotate: 0 }}
        transition={{ ...SPRING.bouncy, delay: message.revision ? 0 : 0.24 }}
      >
        <ToastGlyph icon={message.icon} tone={message.tone} />
      </motion.span>
    </span>
  );
}

const DISC_CENTER = 25;

/**
 * Eine Platte fällt von oben herein, rollt nach links und zieht dabei die
 * Meldung auf. Beim Gehen läuft alles rückwärts.
 */
function Toast({
  message,
  onDismiss,
}: {
  message: ToastMessage;
  onDismiss: () => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const isPresent = useIsPresent();
  const bodyRef = useRef<HTMLDivElement>(null);
  const rollRef = useRef(0);
  const { tone, revision } = message;
  const duration = toastDuration(message);

  // 0: nur die Platte in der Mitte, 1: ganz aufgezogen.
  const openness = useMotionValue(reduceMotion ? 1 : 0);
  const clipPath = useTransform(
    openness,
    (value) =>
      `inset(0px calc(${String((1 - value) * 50)}% - ${String((1 - value) * DISC_CENTER)}px) round 25px)`,
  );
  const discX = useTransform(
    openness,
    (value) => (1 - value) * rollRef.current,
  );
  const discRotate = useTransform(openness, (value) => (1 - value) * 200);

  useLayoutEffect(() => {
    const roll = (bodyRef.current?.offsetWidth ?? 0) / 2 - DISC_CENTER;
    rollRef.current = roll;
    if (openness.get() === 0) discX.set(roll);
  }, [discX, message.title, message.detail, openness]);

  useEffect(() => {
    if (reduceMotion) return;
    const controls = isPresent
      ? animate(openness, 1, { ...SPRING.soft, delay: 0.2 })
      : animate(openness, 0, { duration: 0.22, ease: EASE.inOut });
    return () => {
      controls.stop();
    };
  }, [isPresent, openness, reduceMotion]);

  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);
  useEffect(() => {
    if (tone === 'danger') return;
    const timer = window.setTimeout(() => {
      dismissRef.current();
    }, duration);
    return () => {
      window.clearTimeout(timer);
    };
  }, [duration, revision, tone]);

  return (
    <motion.div
      layout={reduceMotion ? false : 'position'}
      role={tone === 'danger' ? 'alert' : 'status'}
      className="toast"
      data-tone={tone}
      data-icon={message.icon}
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -74 }}
      animate={{ opacity: 1, y: 0 }}
      exit={
        reduceMotion
          ? { opacity: 0 }
          : {
              opacity: 0,
              y: -74,
              transition: { duration: 0.24, delay: 0.17, ease: EASE.inOut },
            }
      }
      transition={SPRING.bouncy}
      drag={reduceMotion ? false : 'y'}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0.8, bottom: 0.12 }}
      onDragEnd={(_event, info) => {
        if (info.offset.y < -18 || info.velocity.y < -300) onDismiss();
      }}
    >
      <motion.div ref={bodyRef} className="toast__body" style={{ clipPath }}>
        <motion.span
          className="shrink-0"
          style={{ x: discX, rotate: discRotate }}
        >
          <ToastDisc message={message} />
        </motion.span>
        <motion.span
          key={`text-${String(revision)}`}
          className="toast__text"
          initial={reduceMotion ? false : { opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{
            duration: 0.26,
            ease: EASE.out,
            delay: revision ? 0 : 0.34,
          }}
        >
          <span className="toast__title">{message.title}</span>
          {message.detail ? (
            <span className="toast__detail">{message.detail}</span>
          ) : null}
        </motion.span>
        {tone === 'danger' ? (
          <button
            type="button"
            aria-label={`Benachrichtigung ${message.title} schließen`}
            onClick={onDismiss}
            className="toast__close"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </motion.div>
    </motion.div>
  );
}

function ToastViewport({
  dismissToast,
}: {
  dismissToast: (id: string) => void;
}) {
  const toasts = useContext(ToastStateContext);

  return (
    <div
      role="region"
      aria-live="polite"
      aria-label="Benachrichtigungen"
      className="toast-stage"
    >
      <AnimatePresence>
        {toasts.map((message) => (
          <Toast
            key={message.id}
            message={message}
            onDismiss={() => {
              dismissToast(message.id);
            }}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<readonly ToastMessage[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (title: string, detailOrTone?: string, look?: ToastLook) => {
      const isTone = isToastTone(detailOrTone);
      setToasts((prev) =>
        addToast(prev, {
          ...look,
          id: `${String(Date.now())}-${String(Math.random()).slice(2, 7)}`,
          title,
          detail: isTone ? undefined : detailOrTone,
          tone: isTone ? detailOrTone : 'info',
        }),
      );
    },
    [],
  );

  const actionsValue = useMemo<ToastActionsContextValue>(
    () => ({ pushToast, dismissToast }),
    [pushToast, dismissToast],
  );

  return (
    <ToastActionsContext.Provider value={actionsValue}>
      <ToastStateContext.Provider value={toasts}>
        {children}
        <ToastViewport dismissToast={dismissToast} />
      </ToastStateContext.Provider>
    </ToastActionsContext.Provider>
  );
}

export function useToast(): ToastActionsContextValue {
  const ctx = useContext(ToastActionsContext);
  if (!ctx) {
    throw new ConfigError('useToast must be used within a ToastProvider');
  }
  return ctx;
}
