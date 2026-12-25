import './alarm.css';
import { ALARM_SNOOZE_MINUTES } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { useAlarms } from './useAlarms.js';

/** Weckt gerade ein Lautsprecher, ist der Knopf dafür überall in der App da. */
export function AlarmBanner({ isHidden }: { isHidden: boolean }) {
  const { alarms, act, isBusy } = useAlarms();
  const alarm = alarms.find(({ ring }) => ring && ring.phase !== 'snoozed');
  const control = (kind: 'snooze' | 'stop') => {
    if (!alarm) return;
    triggerHapticFeedback(14);
    void act({ kind, id: alarm.id }).catch(() => undefined);
  };
  return (
    <AnimatePresence>
      {alarm && !isHidden ? (
        <motion.aside
          aria-label="Wecker klingelt"
          initial={{ opacity: 0, y: -90, x: '-50%' }}
          animate={{ opacity: 1, y: 0, x: '-50%' }}
          exit={{ opacity: 0, y: -90, x: '-50%' }}
          transition={SPRING.bouncy}
          className="alarm-banner"
        >
          <span aria-hidden="true" className="alarm-banner__sun" />
          <p className="relative">
            <span className="st-display block text-[20px] font-bold leading-tight">
              Guten Morgen
            </span>
            <span className="block truncate text-[14px]">
              {alarm.rendererName} weckt dich
            </span>
          </p>
          <div className="alarm-ring-actions relative">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                control('snooze');
              }}
              className="alarm-pill"
            >
              Noch {ALARM_SNOOZE_MINUTES} Minuten
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                control('stop');
              }}
              className="alarm-pill alarm-pill--main"
            >
              Ich bin wach
            </button>
          </div>
        </motion.aside>
      ) : null}
    </AnimatePresence>
  );
}
