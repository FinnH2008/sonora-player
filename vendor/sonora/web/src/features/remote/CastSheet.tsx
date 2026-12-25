import './remote.css';
import type { UpnpRendererDevice, UpnpRendererProfile } from '@sonora/core';
import { useQueries } from '@tanstack/react-query';
import { AnimatePresence, motion, type MotionStyle } from 'motion/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  AirPlayAudioIcon,
  RefreshIcon,
  SmartphoneIcon,
} from '../../components/StudioIcons.js';
import { Button, Disclosure, Sheet } from '../../design-system/components.js';
import { SheetAction } from '../../design-system/Sheet.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { SpeakerBody } from './SpeakerBody.js';
import {
  AddressForm,
  describeSpeaker,
  ScanNote,
  VolumeRing,
} from './SpeakerParts.js';
import {
  readStyleChoices,
  SPEAKER_STYLE_LIST,
  SPEAKER_STYLES,
  writeStyleChoices,
} from './speaker-styles.js';
import { useUpnpCast } from './UpnpCastContext.js';

/** Zeit, in der man sieht, wie die Musik ankommt, bevor das Blatt zugeht. */
const CLOSE_AFTER_MS = 900;

/** Wo spielt die Musik? Dieses Gerät oder ein Lautsprecher im Haus. */
export function CastSheet({ isAdmin }: { isAdmin: boolean }) {
  const { isDrawerOpen, closeCastDrawer, pendingTarget } = useUpnpCast();
  return (
    <Sheet
      open={isDrawerOpen}
      onClose={closeCastDrawer}
      title="Wo spielt die Musik?"
      {...(pendingTarget
        ? {
            subtitle: `${pendingTarget.label}, ${
              pendingTarget.trackIds.length === 1
                ? 'ein Titel'
                : `${String(pendingTarget.trackIds.length)} Titel`
            }`,
          }
        : {})}
    >
      <CastPanel isAdmin={isAdmin} onDone={closeCastDrawer} />
    </Sheet>
  );
}

function CastPanel({
  isAdmin,
  onDone,
}: {
  isAdmin: boolean;
  onDone: () => void;
}) {
  const remote = useUpnpCast();
  const { pendingTarget, renderers, speaker, status } = remote;
  const player = usePlayer();
  const [movingTo, setMovingTo] = useState<string | null>(null);
  const [choices, setChoices] = useState(readStyleChoices);
  const closeTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    },
    [],
  );
  // Einmal nachsehen, was auf den anderen schon läuft.
  const others = useQueries({
    queries: renderers.map((device) => ({
      queryKey: ['speaker-glance', device.id],
      queryFn: () => sonoraApi.getUpnpRendererStatus(device.id),
      enabled: device.id !== speaker?.id,
      staleTime: 0,
      retry: false,
    })),
  });

  const styleOf = (device: UpnpRendererDevice): UpnpRendererProfile =>
    choices[device.id] ?? device.profile;
  const chooseStyle = (next: UpnpRendererProfile | null) => {
    if (!speaker) return;
    const updated = Object.fromEntries(
      Object.entries(choices).filter(([id]) => id !== speaker.id),
    );
    if (next) updated[speaker.id] = next;
    setChoices(updated);
    writeStyleChoices(updated);
    triggerHapticFeedback(8);
  };

  const closeSoon = () => {
    closeTimerRef.current = window.setTimeout(onDone, CLOSE_AFTER_MS);
  };
  async function pick(device: UpnpRendererDevice) {
    triggerHapticFeedback(12);
    setMovingTo(device.id);
    await player.playOn(device, pendingTarget);
    setMovingTo(null);
    closeSoon();
  }

  return (
    <div className="space-y-6">
      <AnimatePresence initial={false} mode="popLayout">
        {speaker ? (
          <motion.section
            key={speaker.id}
            aria-label={speaker.friendlyName}
            initial={{ opacity: 0, height: 0, scale: 0.8 }}
            animate={{ opacity: 1, height: 'auto', scale: 1 }}
            exit={{ opacity: 0, height: 0, scale: 0.8 }}
            transition={SPRING.glide}
            className="overflow-hidden rounded-[28px]"
            style={
              {
                '--rm-light': SPEAKER_STYLES[styleOf(speaker)].light,
                background:
                  'radial-gradient(70% 80% at 50% 46%, color-mix(in srgb, var(--rm-light) 34%, transparent), transparent), var(--st-fill)',
              } as MotionStyle
            }
          >
            <div className="mx-auto max-w-[270px] px-2 pt-3">
              <VolumeRing
                label={`Lautstärke von ${speaker.friendlyName}`}
                volume={player.volumePercent}
                isMuted={player.isMuted}
                disabled={!speaker.supportsVolume}
                onChange={player.setVolumePercent}
              >
                <SpeakerBody
                  profile={styleOf(speaker)}
                  isPlaying={player.isPlaying && !player.isMuted}
                  volume={player.volumePercent}
                  className="w-full"
                />
              </VolumeRing>
            </div>
            <p className="st-display truncate px-5 pb-4 pt-1 text-center text-[20px] font-bold">
              {speaker.friendlyName}
            </p>
          </motion.section>
        ) : null}
      </AnimatePresence>

      <div>
        <ul className="space-y-1">
          <PlaceRow
            index={0}
            isActive={speaker === null}
            isDisabled={movingTo !== null || pendingTarget !== null}
            name="Dieses Gerät"
            hint={
              speaker ? 'Musik hierher holen' : 'Hier spielt die Musik gerade'
            }
            picture={<SmartphoneIcon className="h-8 w-8" />}
            onPick={() => {
              if (!speaker) return;
              triggerHapticFeedback(12);
              player.playHere();
              closeSoon();
            }}
          />
          <AnimatePresence initial={false}>
            {renderers.map((device, index) => {
              const isActive = device.id === speaker?.id;
              const isMoving = movingTo === device.id;
              const seen = isActive ? status : (others[index]?.data ?? null);
              return (
                <PlaceRow
                  key={device.id}
                  index={index + 1}
                  isActive={isActive}
                  isDisabled={movingTo !== null}
                  name={device.friendlyName}
                  hint={
                    isMoving
                      ? 'Musik ist unterwegs'
                      : describeSpeaker(seen, seen !== null)
                  }
                  picture={
                    <SpeakerBody
                      profile={styleOf(device)}
                      isPlaying={isMoving || seen?.transportState === 'PLAYING'}
                      className="w-[56px]"
                    />
                  }
                  onPick={() => {
                    void pick(device);
                  }}
                />
              );
            })}
          </AnimatePresence>
        </ul>
        <div className="mt-3 flex items-center gap-4">
          <Button
            variant="secondary"
            disabled={remote.isScanning}
            onClick={() => {
              void remote.discoverRenderers();
            }}
          >
            <RefreshIcon
              className={`h-4 w-4 ${remote.isScanning ? 'animate-spin motion-reduce:animate-none' : ''}`}
            />
            {remote.isScanning ? 'Sucht' : 'Suchen'}
          </Button>
          <ScanNote className="min-w-0 flex-1 text-[var(--st-text-2)]" />
        </div>
      </div>

      {speaker ? (
        <Disclosure title="Aussehen des Lautsprechers">
          <div
            role="group"
            aria-label="Aussehen des Lautsprechers"
            className="grid grid-cols-3 gap-2 sm:grid-cols-4"
          >
            {SPEAKER_STYLE_LIST.map((item) => {
              const isChosen = item.profile === styleOf(speaker);
              return (
                <motion.button
                  key={item.profile}
                  type="button"
                  aria-pressed={isChosen}
                  onClick={() => {
                    chooseStyle(item.profile);
                  }}
                  whileTap={{ scale: 0.92 }}
                  transition={SPRING.bouncy}
                  className="st-focus relative flex cursor-pointer flex-col items-center gap-2 rounded-3xl px-2 pb-3 pt-4 text-[14px] font-medium"
                >
                  {isChosen ? (
                    <motion.span
                      layoutId="speaker-look-chosen"
                      aria-hidden="true"
                      transition={SPRING.snappy}
                      className="absolute inset-0 rounded-3xl"
                      style={{
                        background: `color-mix(in srgb, ${item.light} 26%, var(--st-raised))`,
                      }}
                    />
                  ) : null}
                  <SpeakerBody
                    profile={item.profile}
                    isPlaying={isChosen}
                    className="relative w-[78%] max-w-[96px]"
                  />
                  <span className="relative">{item.name}</span>
                </motion.button>
              );
            })}
          </div>
          {choices[speaker.id] ? (
            <div className="mt-4">
              <Button
                variant="secondary"
                onClick={() => {
                  chooseStyle(null);
                }}
              >
                Passend zum Gerät wählen
              </Button>
            </div>
          ) : null}
        </Disclosure>
      ) : null}
      {isAdmin ? (
        <Disclosure title="Lautsprecher per Adresse hinzufügen">
          <AddressForm />
        </Disclosure>
      ) : null}
    </div>
  );
}

function PlaceRow({
  index,
  isActive,
  isDisabled,
  name,
  hint,
  picture,
  onPick,
}: {
  index: number;
  isActive: boolean;
  isDisabled: boolean;
  name: string;
  hint: string;
  picture: ReactNode;
  onPick: () => void;
}) {
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
      className="relative"
    >
      {isActive ? (
        <motion.span
          layoutId="music-place"
          aria-hidden="true"
          transition={SPRING.glide}
          className="absolute inset-0 rounded-2xl bg-[var(--st-accent-soft)]"
        />
      ) : null}
      <motion.button
        type="button"
        disabled={isDisabled}
        aria-pressed={isActive}
        onClick={onPick}
        whileTap={{ scale: 0.97 }}
        transition={SPRING.snappy}
        className="st-focus relative flex min-h-[76px] w-full cursor-pointer items-center gap-4 rounded-2xl px-3 text-left disabled:cursor-default"
      >
        <span className="flex w-[60px] shrink-0 justify-center">{picture}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-semibold">
            {name}
          </span>
          <span className="block truncate text-[14px] text-[var(--st-text-2)]">
            {hint}
          </span>
        </span>
      </motion.button>
    </motion.li>
  );
}

/** Menüzeile, die das Blatt mit fester Musik öffnet. */
export function CastMenuItem({
  trackIds,
  label,
  onOpened,
}: {
  trackIds: string[];
  label: string;
  onOpened: () => void;
}) {
  const { openCastDrawer } = useUpnpCast();
  return (
    <SheetAction
      icon={<AirPlayAudioIcon className="h-5 w-5" />}
      label="Auf Lautsprecher spielen"
      onClick={() => {
        onOpened();
        openCastDrawer({ trackIds, label });
      }}
    />
  );
}
