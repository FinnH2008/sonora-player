import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useId, useState } from 'react';
import { SPRING } from '../../studio/motion.js';

export const PARTY_CODE_LENGTH = 8;

export function normalizePartyCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, PARTY_CODE_LENGTH);
}

/** Code-Feld mit acht Kacheln. Darüber liegt ein echtes, unsichtbares Eingabefeld. */
export function PartyCodeField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const reduceMotion = useReducedMotion() ?? false;
  const [focused, setFocused] = useState(false);
  const cursor = Math.min(value.length, PARTY_CODE_LENGTH - 1);

  return (
    <div>
      <label
        htmlFor={id}
        className="mb-2 block text-[13px] font-medium text-[var(--st-text-2)]"
      >
        Party-Code
      </label>
      <div className="relative">
        <div
          aria-hidden="true"
          className="grid grid-cols-8 gap-1.5"
          style={{ perspective: 400 }}
        >
          {Array.from({ length: PARTY_CODE_LENGTH }, (_, index) => {
            const char = value.charAt(index);
            const active = focused && index === cursor;
            return (
              <span
                key={index}
                className={`st-display grid h-14 place-items-center overflow-hidden rounded-[12px] border text-[24px] font-bold transition-colors duration-200 ${
                  active
                    ? 'border-[var(--st-accent)] bg-[var(--st-accent-soft)]'
                    : 'border-transparent bg-[var(--st-fill)]'
                }`}
              >
                <AnimatePresence initial={false} mode="popLayout">
                  {char ? (
                    <motion.span
                      key={`${String(index)}-${char}`}
                      initial={
                        reduceMotion ? false : { rotateX: -90, opacity: 0 }
                      }
                      animate={{ rotateX: 0, opacity: 1 }}
                      exit={{ opacity: 0, scale: 0.6 }}
                      transition={
                        reduceMotion ? { duration: 0 } : SPRING.bouncy
                      }
                    >
                      {char}
                    </motion.span>
                  ) : null}
                </AnimatePresence>
              </span>
            );
          })}
        </div>
        <input
          id={id}
          name="partyCode"
          value={value}
          onChange={(event) => {
            onChange(normalizePartyCode(event.target.value));
          }}
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
          }}
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          inputMode="text"
          className="absolute inset-0 h-full w-full cursor-text text-[16px] opacity-0"
        />
      </div>
    </div>
  );
}
