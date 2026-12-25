import './account.css';
import {
  animate,
  AnimatePresence,
  motion,
  type PanInfo,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
} from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { Cover, Select } from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import {
  loadUiPrefs,
  saveUiPrefs,
  type TrackSwipeAction,
} from '../../prefs.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';
import { SWIPE_ACTIONS, swipeActionInfo } from './account-model.js';

const TRIGGER_PX = 90;

/** Eine Titelzeile zum Ausprobieren; die Auswahl darunter ändert sie sofort. */
export function SwipeTry() {
  const { currentItem } = usePlayer();
  const reduceMotion = useReducedMotion() ?? false;
  const [actions, setActions] = useState(() => {
    const prefs = loadUiPrefs();
    return { right: prefs.swipeRightAction, left: prefs.swipeLeftAction };
  });
  const [side, setSide] = useState<'right' | 'left'>('right');
  const [result, setResult] = useState('Probier es hier aus');
  const x = useMotionValue(0);
  const isArmedRef = useRef(false);
  const track = currentItem?.track ?? null;
  const action = swipeActionInfo(actions[side]);

  useMotionValueEvent(x, 'change', (value) => {
    if (Math.abs(value) < 1) return;
    setSide(value > 0 ? 'right' : 'left');
    const isArmed = Math.abs(value) > TRIGGER_PX;
    if (isArmed !== isArmedRef.current) {
      isArmedRef.current = isArmed;
      if (isArmed) triggerHapticFeedback(8);
    }
  });

  useEffect(
    () => () => {
      x.stop();
    },
    [x],
  );

  const choose = (which: 'right' | 'left', value: TrackSwipeAction) => {
    setActions((previous) => ({ ...previous, [which]: value }));
    saveUiPrefs(
      which === 'right'
        ? { swipeRightAction: value }
        : { swipeLeftAction: value },
    );
    setResult('Gespeichert');
    // Die Zeile zeigt kurz, was jetzt dahinter liegt.
    setSide(which);
    if (reduceMotion) return;
    const far = which === 'right' ? 200 : -200;
    void animate(x, [0, far, far, 0], {
      duration: 1.5,
      times: [0, 0.25, 0.7, 1],
      ease: 'easeInOut',
    });
  };

  const drop = (_: unknown, info: PanInfo) => {
    const dropped = swipeActionInfo(
      info.offset.x > 0 ? actions.right : actions.left,
    );
    if (Math.abs(info.offset.x) > TRIGGER_PX && dropped.value !== 'off') {
      setResult(dropped.done);
    }
  };

  return (
    <div className="space-y-4">
      <div className="swipe-try" style={{ background: action.color }}>
        <span
          aria-hidden="true"
          className={`swipe-try__label ${side === 'right' ? 'left-0' : 'right-0 text-right'}`}
        >
          {action.label}
        </span>
        <motion.div
          className="swipe-try__row"
          style={{ x }}
          drag="x"
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.75}
          dragTransition={{ bounceStiffness: 420, bounceDamping: 28 }}
          onDragEnd={drop}
        >
          <Cover
            title={track?.title ?? 'Dein Lieblingslied'}
            src={track ? trackCoverUrl(track, '128') : null}
            size="sm"
            className="h-14 w-14 rounded-xl"
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[17px] font-semibold">
              {track?.title ?? 'Dein Lieblingslied'}
            </span>
            <span
              role="status"
              className="block overflow-hidden text-[14px] text-[var(--st-text-2)]"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={result}
                  className="block"
                  initial={{ y: 14, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: -14, opacity: 0 }}
                  transition={SPRING.snappy}
                >
                  {result}
                </motion.span>
              </AnimatePresence>
            </span>
          </span>
        </motion.div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label="Nach rechts wischen"
          options={SWIPE_ACTIONS}
          value={actions.right}
          onChange={(next) => {
            choose('right', next);
          }}
        />
        <Select
          label="Nach links wischen"
          options={SWIPE_ACTIONS}
          value={actions.left}
          onChange={(next) => {
            choose('left', next);
          }}
        />
      </div>
    </div>
  );
}
