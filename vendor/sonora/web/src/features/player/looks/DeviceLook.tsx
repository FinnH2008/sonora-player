import './looks.css';
import type { CSSProperties } from 'react';
import type { AdaptiveDeviceTheme } from '../../remote/speaker-styles.js';
import { clock, type DeviceLookProps, type LookControls } from './LookParts.js';
import { RadioLook } from './RadioLook.js';
import { ReceiverLook } from './ReceiverLook.js';
import { SphereLook } from './SphereLook.js';
import { useDragValue } from './useDragValue.js';

export type DeviceBrand = Exclude<AdaptiveDeviceTheme, 'sonora'>;

/** Eigenes Licht jedes Geräts, solange keine Filterwelt es umfärbt. */
const LIGHT: Readonly<Record<DeviceBrand, string>> = {
  kugel: '#e2bd6a',
  receiver: '#ffb23e',
  tischradio: '#ff3b2f',
};

/**
 * Der Player als Gerät. Licht, Zeiger und Membranen folgen dem Klang, die
 * Leuchtfarbe folgt der aktiven Filterwelt.
 */
export function DeviceLook({
  brand,
  ...look
}: DeviceLookProps & { brand: DeviceBrand }) {
  const duration = Math.max(1, look.durationSec);
  const volume = useDragValue(
    look.isMuted ? 0 : look.volumePercent / 100,
    (next) => {
      look.onSetVolumePercent(Math.round(next * 100));
    },
    { live: !look.isRemote },
  );
  const position = useDragValue(look.currentTimeSec / duration, (next) => {
    look.onSeekSeconds(next * duration);
  });
  const elapsed = clock(position.value * duration);
  const controls: LookControls = {
    volume,
    position,
    dial: look.canSetVolume ? volume : position,
    dialLabel: look.canSetVolume ? 'Lautstärke' : 'Stelle im Titel',
    dialText: look.canSetVolume
      ? `${String(Math.round(volume.value * 100))} Prozent`
      : elapsed,
    elapsed,
    remaining: `-${clock(duration - position.value * duration)}`,
  };
  const Look =
    brand === 'kugel'
      ? SphereLook
      : brand === 'receiver'
        ? ReceiverLook
        : RadioLook;
  return (
    <section
      aria-label="Player"
      data-theme="dark"
      data-playing={look.isPlaying}
      data-remote={look.isRemote}
      className="st-pulse lk"
      style={
        { '--lk-light': look.world?.tint ?? LIGHT[brand] } as CSSProperties
      }
    >
      <Look look={look} controls={controls} />
    </section>
  );
}
