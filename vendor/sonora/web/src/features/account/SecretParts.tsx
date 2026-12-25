import './account.css';
import { useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { CheckIcon, CopyIcon } from '../../components/StudioIcons.js';
import { Button } from '../../design-system/components.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { copyTextToClipboard } from '../../utils/clipboard.js';
import { keyTeeth, scramble } from './account-model.js';

const REVEAL_MS = 900;

/** Kopieren mit Rückmeldung direkt am Knopf. */
export function CopyButton({
  text,
  label = 'Kopieren',
  ariaLabel,
}: {
  text: string;
  label?: string;
  ariaLabel?: string;
}) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return undefined;
    const timer = window.setTimeout(() => {
      setState('idle');
    }, 2200);
    return () => {
      window.clearTimeout(timer);
    };
  }, [state]);
  return (
    <Button
      variant="secondary"
      aria-label={state === 'idle' ? ariaLabel : undefined}
      onClick={() => {
        void copyTextToClipboard(text).then((ok) => {
          setState(ok ? 'done' : 'failed');
          if (ok) triggerHapticFeedback(10);
        });
      }}
    >
      {state === 'done' ? (
        <CheckIcon className="h-4 w-4" />
      ) : (
        <CopyIcon className="h-4 w-4" />
      )}
      <span aria-live="polite">
        {state === 'done'
          ? 'Kopiert'
          : state === 'failed'
            ? 'Bitte von Hand kopieren'
            : label}
      </span>
    </Button>
  );
}

/** Ein Geheimnis, das nur jetzt sichtbar ist: Die Zeichen rasten ein. */
export function SecretCode({ text }: { text: string }) {
  const reduceMotion = useReducedMotion() ?? false;
  const [shown, setShown] = useState(reduceMotion ? text : '');
  useEffect(() => {
    if (reduceMotion) {
      setShown(text);
      return undefined;
    }
    const start = performance.now();
    let tick = 0;
    const timer = window.setInterval(() => {
      tick += 1;
      const progress = (performance.now() - start) / REVEAL_MS;
      setShown(scramble(text, progress, tick));
      if (progress >= 1) window.clearInterval(timer);
    }, 40);
    return () => {
      window.clearInterval(timer);
    };
  }, [text, reduceMotion]);
  return (
    <code className="secret-code">
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">{shown}</span>
    </code>
  );
}

/** Gezeichneter Schlüssel; der Bart ist bei jedem anders. */
export function KeyShape({
  seed,
  className = '',
}: {
  seed: string;
  className?: string;
}) {
  const teeth = keyTeeth(seed);
  return (
    <svg
      viewBox="0 0 72 32"
      aria-hidden="true"
      className={className}
      fill="currentColor"
    >
      <path
        fillRule="evenodd"
        d="M14 4a12 12 0 1 1 0 24 12 12 0 0 1 0-24Zm-3 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"
      />
      <rect x="24" y="13" width="44" height="6" rx="3" />
      {teeth.map((height, index) => (
        <rect
          key={index}
          x={34 + index * 7}
          y="17"
          width="5"
          height={height + 2}
          rx="1.5"
        />
      ))}
    </svg>
  );
}
