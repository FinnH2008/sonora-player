import type { MonthlyListenStat } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useState } from 'react';
import { Cover } from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';
import {
  formatListeningDurationHuman,
  formatYearMonthShortDe,
} from './stats-helpers.js';

export interface RankItem {
  id: string;
  title: string;
  hint: string;
  playCount: number;
  cover?: { src: string | null; round: boolean } | undefined;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
  trailing?: ReactNode;
}

/** Rangliste: Bei einem anderen Zeitraum überholen sich die Zeilen sichtbar. */
export function RankList({
  label,
  items,
}: {
  label: string;
  items: readonly RankItem[];
}) {
  const max = Math.max(1, ...items.map((item) => item.playCount));
  return (
    <ol aria-label={label} className="space-y-2">
      <AnimatePresence mode="popLayout" initial>
        {items.map((item, index) => {
          const body = (
            <>
              <span
                className={`st-display st-tabular shrink-0 text-center font-bold ${
                  index === 0 ? 'w-9 text-[30px]' : 'w-9 text-[19px]'
                }`}
              >
                {index + 1}
              </span>
              {item.cover ? (
                <span
                  className={`shrink-0 overflow-hidden ${
                    index === 0 ? 'h-16 w-16' : 'h-11 w-11'
                  } ${item.cover.round ? 'rounded-full' : 'rounded-lg'}`}
                >
                  <Cover
                    title={item.title}
                    src={item.cover.src}
                    size="fill"
                    className="rounded-none"
                  />
                </span>
              ) : null}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">
                  {item.title}
                </span>
                <span className="block truncate text-[13px] text-[var(--st-text-2)]">
                  {item.hint}
                </span>
              </span>
              <span className="st-tabular shrink-0 text-[15px] font-semibold">
                {item.playCount}×
              </span>
            </>
          );
          return (
            <motion.li
              key={item.id}
              layout
              initial={{ opacity: 0, x: -30 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 40 }}
              transition={{
                ...SPRING.soft,
                delay: Math.min(0.3, index * 0.04),
              }}
              className="relative flex items-center overflow-hidden rounded-[14px]"
            >
              <motion.span
                aria-hidden="true"
                className="hs-rank__bar"
                initial={{ clipPath: 'inset(0% 100% 0% 0% round 14px)' }}
                animate={{
                  clipPath: `inset(0% ${((1 - item.playCount / max) * 100).toFixed(1)}% 0% 0% round 14px)`,
                }}
                transition={{
                  ...SPRING.glide,
                  delay: Math.min(0.4, index * 0.05),
                }}
              />
              {item.onAction ? (
                <button
                  type="button"
                  aria-label={item.actionLabel}
                  onClick={item.onAction}
                  className="st-focus relative flex min-h-[60px] min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-[14px] px-2 py-2 text-left"
                >
                  {body}
                </button>
              ) : (
                <div className="relative flex min-h-[52px] min-w-0 flex-1 items-center gap-3 px-2 py-2">
                  {body}
                </div>
              )}
              {item.trailing ? (
                <span className="relative shrink-0">{item.trailing}</span>
              ) : null}
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ol>
  );
}

const MONTHS_SHOWN = 12;

/** Monate als Säulen. Antippen zeigt den Wert des Monats. */
export function MonthBars({
  months,
}: {
  months: readonly MonthlyListenStat[];
}) {
  const shown = months.slice(-MONTHS_SHOWN);
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const picked =
    shown.find((month) => month.month === pickedMonth) ??
    shown[shown.length - 1];
  const max = Math.max(1, ...shown.map((month) => month.totalListenMs));
  if (!picked) return null;
  return (
    <section>
      <h2 className="st-display text-[22px] font-bold">Monat für Monat</h2>
      <p
        className="st-tabular mt-1 text-[14px] text-[var(--st-text-2)]"
        aria-live="polite"
      >
        {formatYearMonthShortDe(picked.month)}:{' '}
        {formatListeningDurationHuman(picked.totalListenMs)}
      </p>
      <div className="mt-4 flex h-[170px] gap-1.5">
        {shown.map((month, index) => {
          const isPicked = month === picked;
          return (
            <button
              key={month.month}
              type="button"
              aria-pressed={isPicked}
              aria-label={`${formatYearMonthShortDe(month.month)}: ${formatListeningDurationHuman(month.totalListenMs)}`}
              onClick={() => {
                setPickedMonth(month.month);
              }}
              className="st-focus flex min-w-0 max-w-[72px] flex-1 cursor-pointer flex-col rounded-lg"
            >
              <span className="flex min-h-0 w-full flex-1 items-end">
                <motion.span
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1, opacity: isPicked ? 1 : 0.45 }}
                  transition={{ ...SPRING.soft, delay: index * 0.03 }}
                  className="block w-full origin-bottom rounded-t-[8px] bg-[var(--st-accent)]"
                  style={{
                    height: `${Math.max(3, (month.totalListenMs / max) * 100).toFixed(1)}%`,
                  }}
                />
              </span>
              <span className="mt-1.5 block w-full truncate text-center text-[12px] text-[var(--st-text-2)]">
                {formatYearMonthShortDe(month.month).split(' ')[0]}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
