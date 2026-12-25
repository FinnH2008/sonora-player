import { motion } from 'motion/react';
import { useState } from 'react';
import { Cover, Sheet, Switch } from '../../design-system/components.js';
import {
  type DeviceThemePreference,
  loadUiPrefs,
  saveUiPrefs,
} from '../../prefs.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { SpeakerBody } from '../remote/SpeakerBody.js';
import type { ArtworkStageViewMode } from './types.js';

type PlayerLook =
  ArtworkStageViewMode | Exclude<DeviceThemePreference, 'auto' | 'sonora'>;

const LOOKS: readonly { id: PlayerLook; label: string }[] = [
  { id: 'cover', label: 'Cover' },
  { id: 'turntable', label: 'Plattenspieler' },
  { id: 'spectrum', label: 'Spektrum' },
  { id: 'kugel', label: 'Kugel' },
  { id: 'receiver', label: 'Receiver' },
  { id: 'tischradio', label: 'Tischradio' },
];

function LookPreview({
  look,
  title,
  coverSrc,
  isActive,
}: {
  look: PlayerLook;
  title: string;
  coverSrc: string | null;
  isActive: boolean;
}) {
  if (look === 'kugel' || look === 'receiver' || look === 'tischradio') {
    return (
      <SpeakerBody
        profile={
          look === 'kugel'
            ? 'devialet-phantom'
            : look === 'receiver'
              ? 'yamaha-avr'
              : 'teufel-radio'
        }
        isPlaying={isActive}
        coverSrc={coverSrc}
        className="h-[76px]"
      />
    );
  }
  if (look === 'cover') {
    return (
      <span className="block h-[68px] w-[68px]">
        <Cover title={title} src={coverSrc} size="fill" />
      </span>
    );
  }
  if (look === 'turntable') {
    return (
      <span
        className={`grid h-[72px] w-[72px] place-items-center rounded-full bg-[#141416] ring-1 ring-white/15 ${isActive ? 'animate-spin [animation-duration:4s] motion-reduce:animate-none' : ''}`}
      >
        <span className="block h-8 w-8">
          <Cover
            title={title}
            src={coverSrc}
            size="fill"
            className="rounded-full"
          />
        </span>
      </span>
    );
  }
  return (
    <svg viewBox="0 0 90 70" className="h-[70px] w-[90px]">
      {[0, 1, 2, 3, 4].map((row) => (
        <path
          key={row}
          d="M0 40 C14 40 17 28 25 31 S36 2 45 6 S57 34 65 31 S76 40 90 40"
          transform={`translate(${String((4 - row) * 6)} ${String(row * 7)}) scale(${String(1 - (4 - row) * 0.133)})`}
          fill="var(--sn-bg-elevated)"
          stroke={row === 4 ? 'var(--st-text)' : 'var(--st-accent)'}
          strokeWidth="1.8"
        />
      ))}
    </svg>
  );
}

/** Aussehen des Players: Cover-Bühnen und Geräte an einer Stelle. */
export function PlayerLookSheet({
  open,
  look,
  title,
  coverSrc,
  onChooseStage,
  onClose,
}: {
  open: boolean;
  look: PlayerLook;
  title: string;
  coverSrc: string | null;
  onChooseStage: (mode: ArtworkStageViewMode) => void;
  onClose: () => void;
}) {
  const [followsSpeaker, setFollowsSpeaker] = useState(() => {
    const prefs = loadUiPrefs();
    return prefs.deviceTheme === 'auto' && prefs.adaptiveDeviceUi;
  });

  const choose = (next: PlayerLook) => {
    triggerHapticFeedback(8);
    setFollowsSpeaker(false);
    if (next === 'cover' || next === 'turntable' || next === 'spectrum') {
      onChooseStage(next);
      saveUiPrefs({ deviceTheme: 'sonora' });
    } else {
      saveUiPrefs({ deviceTheme: next });
    }
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} title="Aussehen des Players">
      <div
        role="radiogroup"
        aria-label="Aussehen des Players"
        className="grid grid-cols-3 gap-2"
      >
        {LOOKS.map((option) => {
          const isActive = option.id === look;
          return (
            <motion.button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={isActive}
              whileTap={{ scale: 0.93 }}
              transition={SPRING.bouncy}
              onClick={() => {
                choose(option.id);
              }}
              className="st-focus flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-3xl px-1 pb-3 pt-4 text-[14px] font-medium"
              style={{
                background: isActive ? 'var(--st-accent-soft)' : 'transparent',
              }}
            >
              <span aria-hidden="true" className="flex h-[78px] items-center">
                <LookPreview
                  look={option.id}
                  title={title}
                  coverSrc={coverSrc}
                  isActive={isActive}
                />
              </span>
              <span>{option.label}</span>
            </motion.button>
          );
        })}
      </div>
      <Switch
        checked={followsSpeaker}
        label="Nach dem Lautsprecher richten"
        description="Wechselt von selbst, sobald ein passendes Gerät verbunden ist"
        onChange={(next) => {
          setFollowsSpeaker(next);
          saveUiPrefs(
            next
              ? { deviceTheme: 'auto', adaptiveDeviceUi: true }
              : { deviceTheme: 'sonora' },
          );
        }}
        className="mt-4"
      />
    </Sheet>
  );
}
