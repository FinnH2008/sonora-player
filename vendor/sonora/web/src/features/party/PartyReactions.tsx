import { PARTY_REACTIONS, type PartyReaction } from '@sonora/core';
import { motion, useReducedMotion } from 'motion/react';
import {
  type Ref,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import type { LightWallHandle } from './LightWall.js';
import { personColor } from './party-model.js';
import { useParty } from './PartyContext.js';
import { centerOf } from './PartyParts.js';

const REACTION_NAMES: Record<PartyReaction, string> = {
  '❤️': 'Herz',
  '🔥': 'Feuer',
  '🎉': 'Konfetti',
  '🙌': 'Hände hoch',
  '😂': 'Lachen',
  '🤩': 'Begeistert',
};

/** Mehr fliegen nie gleichzeitig, sonst sieht man die Party nicht mehr. */
const MAX_IN_THE_AIR = 48;

export interface ReactionSkyHandle {
  launch: (
    reaction: PartyReaction,
    name: string,
    from?: { x: number; y: number },
  ) => void;
}

/**
 * Himmel, durch den Reaktionen aufsteigen. Läuft an React vorbei: Bei einer
 * vollen Party kommen viele auf einmal.
 */
export function ReactionSky({
  size = 'md',
  ref,
}: {
  size?: 'md' | 'lg';
  ref: Ref<ReactionSkyHandle>;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const reduceMotion = useReducedMotion() ?? false;
  useImperativeHandle(
    ref,
    () => ({
      launch: (reaction, name, from) => {
        const box = boxRef.current;
        if (!box) return;
        while (box.childElementCount >= MAX_IN_THE_AIR) {
          box.firstElementChild?.remove();
        }
        const { innerWidth, innerHeight } = window;
        const x = from?.x ?? innerWidth * (0.1 + Math.random() * 0.8);
        const y = from?.y ?? innerHeight + 60;
        const flyer = document.createElement('span');
        flyer.className = `party-flyer party-flyer--${size}`;
        flyer.style.setProperty('--party-person', personColor(name));
        const face = document.createElement('span');
        face.className = 'party-flyer__face';
        face.textContent = reaction;
        flyer.append(face);
        if (size === 'lg') {
          const tag = document.createElement('span');
          tag.className = 'party-flyer__name';
          tag.textContent = name;
          face.append(tag);
        }
        box.append(flyer);
        if (reduceMotion) {
          const still = `translate(${String(x)}px, ${String(innerHeight * 0.7)}px)`;
          flyer.animate(
            [
              { transform: still, opacity: 0 },
              { transform: still, opacity: 1, offset: 0.2 },
              { transform: still, opacity: 0 },
            ],
            { duration: 1600 },
          ).onfinish = () => {
            flyer.remove();
          };
          return;
        }
        const duration = 3200 + Math.random() * 1600;
        const rise = y - innerHeight * (0.02 + Math.random() * 0.2);
        const sway = (20 + Math.random() * 50) * (Math.random() < 0.5 ? -1 : 1);
        const at = (progress: number) =>
          `translate(${String(x)}px, ${String(y - rise * progress)}px)`;
        flyer.animate(
          [
            { transform: `${at(0)} scale(0.2)`, opacity: 0 },
            { transform: `${at(0.1)} scale(1.35)`, opacity: 1, offset: 0.1 },
            { transform: `${at(0.24)} scale(1)`, opacity: 1, offset: 0.24 },
            { transform: `${at(0.82)} scale(1)`, opacity: 1, offset: 0.8 },
            { transform: `${at(1)} scale(1.5)`, opacity: 0 },
          ],
          { duration, easing: 'linear' },
        ).onfinish = () => {
          flyer.remove();
        };
        face.animate(
          [
            {
              transform: `translateX(${String(-sway)}px) rotate(${String(-sway / 4)}deg)`,
            },
            {
              transform: `translateX(${String(sway)}px) rotate(${String(sway / 4)}deg)`,
            },
          ],
          {
            duration: duration / 3,
            iterations: 3,
            direction: 'alternate',
            easing: 'ease-in-out',
          },
        );
      },
    }),
    [reduceMotion, size],
  );
  return <div ref={boxRef} aria-hidden="true" className="party-sky" />;
}

/** Schickt Reaktionen aus dem Raum in den Himmel und als Welle in die Wand. */
export function useReactionSky(
  skyRef: RefObject<ReactionSkyHandle | null>,
  wallRef: RefObject<LightWallHandle | null>,
  isActive: boolean,
): void {
  const { onReaction } = useParty();
  useEffect(() => {
    if (!isActive) return undefined;
    return onReaction((reaction, name) => {
      skyRef.current?.launch(reaction, name);
      wallRef.current?.ripple(personColor(name), Math.random(), 1);
    });
  }, [isActive, onReaction, skyRef, wallRef]);
}

export function ReactionBar({
  onReact,
}: {
  onReact: (reaction: PartyReaction, from: { x: number; y: number }) => void;
}) {
  return (
    <div role="group" aria-label="Reagieren" className="party-reactions">
      {PARTY_REACTIONS.map((reaction) => (
        <motion.button
          key={reaction}
          type="button"
          aria-label={REACTION_NAMES[reaction]}
          onClick={(event) => {
            triggerHapticFeedback(8);
            onReact(reaction, centerOf(event.currentTarget));
          }}
          whileHover={{ y: -4, scale: 1.12 }}
          whileTap={{ scale: 0.7, rotate: -14 }}
          transition={SPRING.bouncy}
          className="party-reactions__key"
        >
          {reaction}
        </motion.button>
      ))}
    </div>
  );
}
