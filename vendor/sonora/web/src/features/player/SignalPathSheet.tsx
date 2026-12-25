import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import {
  Button,
  SegmentedControl,
  Slider,
  Switch,
} from '../../design-system/components.js';
import { Sheet } from '../../design-system/Sheet.js';
import {
  clampSliderValue,
  formatDurationSeconds,
} from '../../design-system/theme.js';
import type {
  ReplayGainMode,
  ResolvedAudioGraphSpec,
} from '../../player/effects-engine.js';
import type { QueueItem, StreamFormatProfile } from '../../player/queue.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import {
  DiscIcon,
  RemoteIcon,
  SoundIcon,
  VolumeIcon,
} from '../../studio/icons.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { getLocalizedAudioPresetMeta } from '../../utils/i18n.js';
import type { SleepTimerMode, SleepTimerOption } from './types.js';

export interface SignalPathSheetProps {
  open: boolean;
  onClose: () => void;
  currentItem: QueueItem | null;
  /** Verbundener Lautsprecher: Was dieses Gerät rechnet, gilt dort nicht. */
  speakerName: string | null;
  isPlaying: boolean;
  streamFormat: StreamFormatProfile;
  onChangeStreamFormat: (format: StreamFormatProfile) => void;
  replayGainEnabled: boolean;
  onToggleReplayGain: () => void;
  replayGainMode?: ReplayGainMode | undefined;
  onChangeReplayGainMode?: ((mode: ReplayGainMode) => void) | undefined;
  replayGainPreampDb?: number | undefined;
  onChangeReplayGainPreampDb?: ((db: number) => void) | undefined;
  playbackSpeed?: number | undefined;
  onChangePlaybackSpeed?: ((speed: number) => void) | undefined;
  onSkipSeconds?: ((deltaSeconds: number) => void) | undefined;
  crossfadeSeconds: number;
  onChangeCrossfadeSeconds: (seconds: number) => void;
  automixEnabled: boolean;
  onToggleAutomix: (enabled: boolean) => void;
  /** False where the browser cannot overlap two tracks (iPhone/iPad PWA). */
  transitionsSupported: boolean;
  sleepTimerMode: SleepTimerMode;
  sleepTimerRemainingSec: number | null;
  onSetSleepTimer: (option: SleepTimerOption) => void;
  resolvedEffectSpec: ResolvedAudioGraphSpec;
  activeCustomPresetName: string | null;
  audioContextState: AudioContextState | 'uninitialized';
}

const STREAM_TIERS: ReadonlyArray<{
  id: StreamFormatProfile;
  title: string;
  sub: string;
}> = [
  { id: 'raw', title: 'Original', sub: 'Verlustfrei' },
  { id: 'opus', title: 'Opus', sub: '512 kbit/s' },
  { id: 'aac', title: 'AAC', sub: '320 kbit/s' },
  { id: 'mp3', title: 'MP3', sub: '320 kbit/s' },
];

const REPLAY_GAIN_MODES: ReadonlyArray<{
  value: ReplayGainMode;
  label: string;
}> = [
  { value: 'off', label: 'Aus' },
  { value: 'track', label: 'Titel' },
  { value: 'album', label: 'Album' },
];

const PLAYBACK_SPEEDS = [
  { id: '0.75', label: '0,75×' },
  { id: '0.9', label: '0,9×' },
  { id: '1', label: '1×' },
  { id: '1.15', label: '1,15×' },
  { id: '1.25', label: '1,25×' },
  { id: '1.5', label: '1,5×' },
  { id: '2', label: '2×' },
] as const;

const SLEEP_OPTIONS = [
  { id: 'off', label: 'Aus' },
  { id: '15', label: '15 Min.' },
  { id: '30', label: '30 Min.' },
  { id: '45', label: '45 Min.' },
  { id: '60', label: '60 Min.' },
  { id: 'end-of-track', label: 'Titelende' },
] as const;

type SleepChoice = (typeof SLEEP_OPTIONS)[number]['id'];

function toSleepTimerOption(choice: SleepChoice): SleepTimerOption {
  switch (choice) {
    case 'off':
    case 'end-of-track':
      return choice;
    case '15':
      return 15;
    case '30':
      return 30;
    case '45':
      return 45;
    case '60':
      return 60;
  }
}

function formatDb(db: number): string {
  return `${db > 0 ? '+' : ''}${db.toFixed(1).replace('.', ',')} dB`;
}

/** Eine Station auf dem Weg vom Musikordner zum Ohr. */
function SignalStep({
  icon,
  label,
  value,
  index,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  index: number;
}) {
  return (
    <motion.li
      initial={{ opacity: 0, x: -14 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ ...SPRING.soft, delay: 0.1 + staggerDelay(index, 0.07) }}
      className="relative flex items-center gap-4"
    >
      <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--st-hairline-strong)] bg-[var(--st-raised)]">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-[var(--st-text-2)]">
          {label}
        </span>
        <span className="st-tabular block text-[15px] font-medium leading-snug">
          {value}
        </span>
      </span>
    </motion.li>
  );
}

function Section({
  title,
  value,
  children,
}: {
  title: string;
  value?: string | undefined;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="mt-6 border-t border-[var(--st-hairline)] pt-5"
    >
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="text-[17px] font-semibold">{title}</h3>
        {value ? (
          <span className="st-tabular text-[14px] text-[var(--st-text-2)]">
            {value}
          </span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/**
 * Zeigt den Weg des Tons von der Datei bis zum Ausgang und bündelt alles, was
 * daran einstellbar ist: Qualität, Lautstärke-Ausgleich, Tempo, Übergänge und
 * Schlaf-Timer.
 */
export function SignalPathSheet({
  open,
  onClose,
  currentItem,
  speakerName,
  isPlaying,
  streamFormat,
  onChangeStreamFormat,
  replayGainEnabled,
  onToggleReplayGain,
  replayGainMode: providedReplayGainMode,
  onChangeReplayGainMode,
  replayGainPreampDb = 0,
  onChangeReplayGainPreampDb,
  playbackSpeed = 1.0,
  onChangePlaybackSpeed,
  onSkipSeconds,
  crossfadeSeconds,
  onChangeCrossfadeSeconds,
  automixEnabled,
  onToggleAutomix,
  transitionsSupported,
  sleepTimerMode,
  sleepTimerRemainingSec,
  onSetSleepTimer,
  resolvedEffectSpec,
  activeCustomPresetName,
  audioContextState,
}: SignalPathSheetProps) {
  const effectiveRgMode: ReplayGainMode =
    providedReplayGainMode ?? (replayGainEnabled ? 'track' : 'off');

  const track = currentItem?.track ?? null;
  const presetLabel = resolvedEffectSpec.bypassed
    ? resolvedEffectSpec.tenBandEq?.enabled
      ? '10-Band-Equalizer · Limiter bei −1 dB'
      : 'Unverändert'
    : (activeCustomPresetName ??
      getLocalizedAudioPresetMeta(resolvedEffectSpec.presetId).name);

  const outputLabel =
    audioContextState === 'running'
      ? 'Klang-Engine, 32 Bit'
      : audioContextState === 'suspended'
        ? 'Klang-Engine, bereit'
        : 'Direkt am Gerät';

  const activeGainDb =
    effectiveRgMode === 'album'
      ? (track?.replaygainAlbumGain ?? track?.replaygainTrackGain ?? null)
      : (track?.replaygainTrackGain ?? track?.replaygainAlbumGain ?? null);

  const sourceLabel = track
    ? [
        track.codec.toUpperCase(),
        track.sampleRateHz
          ? `${String(Math.round(track.sampleRateHz / 100) / 10).replace('.', ',')} kHz`
          : null,
        track.bitsPerSample ? `${String(track.bitsPerSample)} Bit` : null,
        track.bitrateKbps
          ? `${String(Math.round(track.bitrateKbps))} kbit/s`
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  const gainLabel =
    effectiveRgMode === 'off'
      ? 'Aus'
      : activeGainDb !== null
        ? `${formatDb(activeGainDb)} (${effectiveRgMode === 'album' ? 'Album' : 'Titel'})`
        : 'An, dieser Titel hat keinen Wert';
  const transitionLabel = automixEnabled
    ? 'Automix'
    : crossfadeSeconds > 0
      ? `${String(crossfadeSeconds)} s Überblendung`
      : 'lückenlos';
  const activeSpeed = PLAYBACK_SPEEDS.find(
    (speed) => Math.abs(playbackSpeed - Number(speed.id)) < 0.02,
  );
  const activeSleep: SleepChoice | '' =
    sleepTimerMode === 'timed'
      ? (SLEEP_OPTIONS.find(
          (option) =>
            sleepTimerRemainingSec !== null &&
            Math.abs(sleepTimerRemainingSec - Number(option.id) * 60) <= 60,
        )?.id ?? '')
      : sleepTimerMode;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Signalweg"
      subtitle={
        track?.title ??
        (speakerName ? 'Schlaf-Timer' : 'Qualität, Tempo und Übergänge')
      }
    >
      {track ? (
        <div className="relative">
          <span
            aria-hidden="true"
            className="absolute bottom-6 left-[21px] top-6 w-0.5 overflow-hidden rounded-full bg-[var(--st-hairline-strong)]"
          >
            {isPlaying ? (
              <span
                className="absolute inset-0 motion-reduce:hidden"
                style={{ animation: 'st-signal 2.6s linear infinite' }}
              >
                <span className="absolute -top-8 h-16 w-full bg-[linear-gradient(transparent,var(--st-accent),transparent)]" />
              </span>
            ) : null}
          </span>
          <ol className="space-y-3">
            <SignalStep
              index={0}
              icon={<DiscIcon size={20} />}
              label="Quelle"
              value={sourceLabel}
            />
            {speakerName ? null : (
              <SignalStep
                index={1}
                icon={<VolumeIcon size={20} />}
                label="Lautstärke-Ausgleich"
                value={gainLabel}
              />
            )}
            {speakerName ? null : (
              <SignalStep
                index={2}
                icon={<SoundIcon size={20} />}
                label="Klang"
                value={
                  resolvedEffectSpec.bypassed
                    ? presetLabel
                    : `${presetLabel} (${String(Math.round(resolvedEffectSpec.intensity * 100))} %)`
                }
              />
            )}
            <SignalStep
              index={3}
              icon={<RemoteIcon size={20} />}
              label="Ausgabe"
              value={speakerName ?? `${outputLabel}, ${transitionLabel}`}
            />
          </ol>
        </div>
      ) : null}

      {speakerName ? (
        <p className="mt-4 text-[15px] text-[var(--st-text-2)]">
          {`${speakerName} holt sich die Musik selbst vom Server. Filter, Tempo und Übergänge gibt es nur auf diesem Gerät.`}
        </p>
      ) : (
        <>
          <Section title="Qualität">
            <div
              role="radiogroup"
              aria-label="Qualität"
              className="grid grid-cols-2 gap-2"
            >
              {STREAM_TIERS.map((tier) => {
                const active = streamFormat === tier.id;
                return (
                  <motion.button
                    key={tier.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      onChangeStreamFormat(tier.id);
                    }}
                    whileTap={{ scale: 0.95 }}
                    transition={SPRING.bouncy}
                    className="st-focus relative min-h-[64px] cursor-pointer overflow-hidden rounded-2xl bg-[var(--st-fill)] px-4 py-2.5 text-left"
                    style={{
                      color: active ? 'var(--st-bg)' : 'var(--st-text)',
                      transition: 'color 200ms ease',
                    }}
                  >
                    {active ? (
                      <motion.span
                        layoutId="st-stream-tier"
                        transition={SPRING.snappy}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-2xl bg-[var(--st-text)]"
                      />
                    ) : null}
                    <span className="relative block text-[16px] font-semibold">
                      {tier.title}
                    </span>
                    <span className="st-tabular relative block text-[13px] opacity-70">
                      {tier.sub}
                    </span>
                  </motion.button>
                );
              })}
            </div>
          </Section>

          <Section title="Lautstärke-Ausgleich">
            <p className="-mt-2 mb-3 text-[14px] text-[var(--st-text-2)]">
              Gleicht laute und leise Aufnahmen an.
            </p>
            <SegmentedControl<ReplayGainMode>
              ariaLabel="Lautstärke-Ausgleich"
              fullWidth
              value={effectiveRgMode}
              onChange={(mode) => {
                if (onChangeReplayGainMode) onChangeReplayGainMode(mode);
                else onToggleReplayGain();
              }}
              options={REPLAY_GAIN_MODES}
            />
            {effectiveRgMode !== 'off' && onChangeReplayGainPreampDb ? (
              <div className="mt-4">
                <div className="flex items-center justify-between text-[14px]">
                  <span className="text-[var(--st-text-2)]">
                    Vorverstärkung
                  </span>
                  <span className="st-tabular font-medium">
                    {formatDb(replayGainPreampDb)}
                  </span>
                </div>
                <Slider
                  label="Vorverstärkung"
                  value={replayGainPreampDb}
                  min={-12}
                  max={12}
                  step={0.5}
                  ariaValueText={formatDb(replayGainPreampDb)}
                  onChange={(val) => {
                    onChangeReplayGainPreampDb(clampSliderValue(val, -12, 12));
                  }}
                />
              </div>
            ) : null}
          </Section>

          <Section title="Tempo">
            {onChangePlaybackSpeed ? (
              <FilterChips
                label="Die Tonhöhe bleibt gleich"
                options={PLAYBACK_SPEEDS}
                value={activeSpeed?.id ?? ''}
                onChange={(next) => {
                  onChangePlaybackSpeed(Number(next));
                }}
              />
            ) : null}
            {onSkipSeconds ? (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    onSkipSeconds(-15);
                  }}
                >
                  15 s zurück
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    onSkipSeconds(30);
                  }}
                >
                  30 s vor
                </Button>
              </div>
            ) : null}
          </Section>

          <Section title="Übergänge">
            <Switch
              checked={automixEnabled}
              onChange={onToggleAutomix}
              label="Automix"
              description={
                transitionsSupported
                  ? 'Blendet wie ein DJ: erkennt das Ende, gleicht das Tempo an und tauscht den Bass. Alben bleiben lückenlos.'
                  : 'Auf iPhone und iPad nicht verfügbar. Safari kann dort keine zwei Titel überlagern.'
              }
            />
            {automixEnabled ? null : (
              <div className="mt-4">
                <div className="flex items-center justify-between text-[14px]">
                  <span className="text-[var(--st-text-2)]">Überblendung</span>
                  <span className="st-tabular font-medium">
                    {crossfadeSeconds === 0
                      ? 'Aus, lückenlos'
                      : `${String(crossfadeSeconds)} s`}
                  </span>
                </div>
                <Slider
                  label="Überblendung"
                  value={crossfadeSeconds}
                  min={0}
                  max={8}
                  step={1}
                  ariaValueText={
                    crossfadeSeconds === 0
                      ? 'Lückenlos ohne Überblendung'
                      : `${String(crossfadeSeconds)} Sekunden Überblendung`
                  }
                  onChange={(val) => {
                    onChangeCrossfadeSeconds(clampSliderValue(val, 0, 8));
                  }}
                />
              </div>
            )}
          </Section>
        </>
      )}

      <Section
        title="Schlaf-Timer"
        value={
          sleepTimerMode === 'timed' && sleepTimerRemainingSec !== null
            ? `noch ${formatDurationSeconds(sleepTimerRemainingSec)}`
            : undefined
        }
      >
        <FilterChips<SleepChoice | ''>
          label="Hält die Musik von selbst an"
          options={SLEEP_OPTIONS}
          value={activeSleep}
          onChange={(next) => {
            if (next !== '') onSetSleepTimer(toSleepTimerOption(next));
          }}
        />
      </Section>
    </Sheet>
  );
}
