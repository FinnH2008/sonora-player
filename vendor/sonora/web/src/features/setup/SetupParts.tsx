import { motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useState } from 'react';
import {
  ChevronLeftIcon,
  EyeIcon,
  EyeOffIcon,
} from '../../components/StudioIcons.js';
import { Button, IconButton, Input } from '../../design-system/components.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { evaluatePasswordStrength } from '../../utils/passwordStrength.js';

/** Überschrift, deren Wörter nacheinander aufsteigen. */
export function RisingTitle({
  text,
  className = '',
}: {
  text: string;
  className?: string;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  return (
    <h1 aria-label={text} className={`st-display font-bold ${className}`}>
      {text.split(' ').map((word, index) => (
        <span
          key={`${text}-${String(index)}`}
          aria-hidden="true"
          className="mr-[0.24em] inline-block overflow-hidden pb-[0.12em] align-bottom last:mr-0"
        >
          <motion.span
            className="inline-block"
            initial={reduceMotion ? false : { y: '105%' }}
            animate={{ y: 0 }}
            transition={{ ...SPRING.glide, delay: staggerDelay(index, 0.06) }}
          >
            {word}
          </motion.span>
        </span>
      ))}
    </h1>
  );
}

/** Fußzeile jedes Schritts: links zurück, rechts weiter. */
export function StepFooter({
  onBack,
  children,
}: {
  onBack?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 pt-3">
      {onBack ? (
        <Button type="button" variant="ghost" onClick={onBack}>
          <ChevronLeftIcon className="h-4 w-4 shrink-0" />
          Zurück
        </Button>
      ) : null}
      <div className="ml-auto flex items-center gap-1.5">{children}</div>
    </div>
  );
}

/** Passwortfeld mit Auge und Hinweis auf die Feststelltaste. */
export function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
  showStrength = false,
  revealed,
  onRevealedChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  placeholder: string;
  showStrength?: boolean;
  revealed: boolean;
  onRevealedChange: (revealed: boolean) => void;
}) {
  const [capsLock, setCapsLock] = useState(false);
  const strength = evaluatePasswordStrength(value);
  return (
    <div>
      <div
        onKeyUp={(event) => {
          setCapsLock(event.getModifierState('CapsLock'));
        }}
        onBlur={() => {
          setCapsLock(false);
        }}
      >
        <Input
          label={label}
          name="password"
          type={revealed ? 'text' : 'password'}
          autoComplete={autoComplete}
          placeholder={placeholder}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          rightSlot={
            <IconButton
              label={revealed ? 'Passwort verbergen' : 'Passwort anzeigen'}
              onClick={() => {
                onRevealedChange(!revealed);
              }}
              className="shrink-0"
            >
              {revealed ? (
                <EyeOffIcon className="h-4 w-4" />
              ) : (
                <EyeIcon className="h-4 w-4" />
              )}
            </IconButton>
          }
        />
      </div>
      {capsLock ? (
        <p role="status" className="mt-1.5 text-[13px] text-[var(--st-accent)]">
          Die Feststelltaste ist an.
        </p>
      ) : null}
      {showStrength ? (
        <>
          <div className="mt-2.5 grid grid-cols-5 gap-1.5" aria-hidden="true">
            {[1, 2, 3, 4, 5].map((bar) => {
              const filled = value.length > 0 && bar <= strength.score;
              return (
                <span
                  key={bar}
                  className="h-1 overflow-hidden rounded-full bg-[var(--st-fill)]"
                >
                  <motion.span
                    className="block h-full origin-left rounded-full"
                    initial={false}
                    animate={{ scaleX: filled ? 1 : 0 }}
                    transition={{
                      ...SPRING.snappy,
                      delay: staggerDelay(bar - 1, 0.03),
                    }}
                    style={{
                      background:
                        strength.score >= 4
                          ? 'var(--sn-success)'
                          : 'var(--st-accent)',
                    }}
                  />
                </span>
              );
            })}
          </div>
          <p className="mt-1.5 text-[13px] text-[var(--st-text-2)]">
            {strength.label}
          </p>
        </>
      ) : null}
    </div>
  );
}

/** Karte, die gestaffelt einschwebt. */
export function RisingItem({
  index,
  children,
  className = '',
}: {
  index: number;
  children: ReactNode;
  className?: string;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index, 0.06) }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
