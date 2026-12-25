import { motion, useReducedMotion } from 'motion/react';
import type { FormEvent } from 'react';
import { ChevronRightIcon } from '../../components/StudioIcons.js';
import { Button, Disclosure, Switch } from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { SPRING } from '../../studio/motion.js';
import type { AudioResolutionKbps } from '../../views/AuthSetupView.js';
import { RisingItem, StepFooter } from './SetupParts.js';

export interface QualityProfilePreset {
  id: 'raw' | 'opus' | 'mp3';
  title: string;
  subtitle: string;
  detail: string;
  defaultKbps: AudioResolutionKbps;
}

export const AUDIO_QUALITY_PROFILES: ReadonlyArray<QualityProfilePreset> = [
  {
    id: 'raw',
    title: 'Original',
    subtitle: 'Verlustfrei, bis 24 Bit / 192 kHz',
    detail: 'Spielt deine Dateien unverändert. Am besten im eigenen WLAN.',
    defaultKbps: 9216,
  },
  {
    id: 'opus',
    title: 'Ausgewogen',
    subtitle: 'Opus, bis 512 kbps',
    detail: 'Klingt fast wie das Original und spart Daten für unterwegs.',
    defaultKbps: 512,
  },
  {
    id: 'mp3',
    title: 'Verträglich',
    subtitle: 'MP3, 320 kbps',
    detail: 'Läuft auch auf älteren Verstärkern und im Autoradio.',
    defaultKbps: 320,
  },
];

const RESOLUTION_OPTIONS: ReadonlyArray<{
  kbps: AudioResolutionKbps;
  format: 'raw' | 'opus' | 'mp3';
  label: string;
}> = [
  { kbps: 256, format: 'opus', label: 'Opus 256' },
  { kbps: 320, format: 'mp3', label: 'MP3 320' },
  { kbps: 512, format: 'opus', label: 'Opus 512' },
  { kbps: 1411, format: 'raw', label: 'CD-Qualität' },
  { kbps: 4608, format: 'raw', label: '24 Bit / 96 kHz' },
  { kbps: 9216, format: 'raw', label: '24 Bit / 192 kHz' },
];

export interface QualityProfileStepProps {
  defaultTranscodeFormat: 'opus' | 'mp3' | 'raw';
  defaultTranscodeBitrate: AudioResolutionKbps;
  metadataLookupEnabled: boolean;
  preferEmbeddedArt: boolean;
  isSavingSettings: boolean;
  onSelectProfile: (
    format: 'opus' | 'mp3' | 'raw',
    kbps: AudioResolutionKbps,
  ) => void;
  onTogglePreferEmbeddedArt: () => void;
  onToggleMetadataLookup: () => void;
  onBack: () => void;
  onSkip: () => void;
  onSubmit: (e: FormEvent) => Promise<void>;
}

export function QualityProfileStep({
  defaultTranscodeFormat,
  defaultTranscodeBitrate,
  metadataLookupEnabled,
  preferEmbeddedArt,
  isSavingSettings,
  onSelectProfile,
  onTogglePreferEmbeddedArt,
  onToggleMetadataLookup,
  onBack,
  onSkip,
  onSubmit,
}: QualityProfileStepProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const activeResolution = RESOLUTION_OPTIONS.find(
    (option) => option.kbps === defaultTranscodeBitrate,
  );

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      <div role="group" aria-label="Klangqualität" className="space-y-2.5">
        {AUDIO_QUALITY_PROFILES.map((profile, index) => {
          const selected = defaultTranscodeFormat === profile.id;
          return (
            <RisingItem key={profile.id} index={index + 1}>
              <motion.button
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  onSelectProfile(profile.id, profile.defaultKbps);
                }}
                whileTap={reduceMotion ? {} : { scale: 0.98 }}
                transition={SPRING.snappy}
                className="st-focus relative flex w-full cursor-pointer items-center gap-4 rounded-[20px] bg-[var(--st-fill)] p-4 text-left"
              >
                {selected ? (
                  <motion.span
                    layoutId="setup-quality-selected"
                    aria-hidden="true"
                    transition={reduceMotion ? { duration: 0 } : SPRING.soft}
                    className="absolute inset-0 rounded-[20px] border-2 border-[var(--st-accent)] bg-[var(--st-accent-soft)]"
                  />
                ) : null}
                <QualityWave level={3 - index} active={selected} />
                <span className="relative min-w-0">
                  <span className="block text-[17px] font-semibold">
                    {profile.title}
                  </span>
                  <span className="st-tabular block text-[14px] text-[var(--st-text)]">
                    {profile.subtitle}
                  </span>
                  <span className="mt-0.5 block text-[14px] text-[var(--st-text-2)]">
                    {profile.detail}
                  </span>
                </span>
              </motion.button>
            </RisingItem>
          );
        })}
      </div>

      <Disclosure
        title="Genauer einstellen"
        summary={`${activeResolution?.label ?? `${String(defaultTranscodeBitrate)} kbps`}, Cover aus ${preferEmbeddedArt ? 'der Datei' : 'dem Ordner'}`}
      >
        <div className="space-y-5">
          <FilterChips
            label="Höchste Qualität"
            options={RESOLUTION_OPTIONS.map((option) => ({
              id: String(option.kbps),
              label: option.label,
            }))}
            value={String(defaultTranscodeBitrate)}
            onChange={(next) => {
              const option = RESOLUTION_OPTIONS.find(
                (entry) => String(entry.kbps) === next,
              );
              if (option) onSelectProfile(option.format, option.kbps);
            }}
          />
          <Switch
            checked={preferEmbeddedArt}
            onChange={onTogglePreferEmbeddedArt}
            label="Cover aus der Datei bevorzugen"
            description="Sonst gilt das Bild, das im Albumordner liegt."
          />
          <Switch
            checked={metadataLookupEnabled}
            onChange={onToggleMetadataLookup}
            label="Fehlende Angaben nachschlagen"
            description="Fragt MusicBrainz im Internet nach Alben und Künstlern."
          />
        </div>
      </Disclosure>

      <StepFooter onBack={onBack}>
        <Button type="button" variant="ghost" onClick={onSkip}>
          Später
        </Button>
        <Button type="submit" disabled={isSavingSettings}>
          {isSavingSettings ? 'Speichere…' : 'Weiter'}
          <ChevronRightIcon className="h-4 w-4 shrink-0" />
        </Button>
      </StepFooter>
    </form>
  );
}

/** Kleine Welle: je mehr Stufen, desto feiner die Auflösung. */
function QualityWave({ level, active }: { level: number; active: boolean }) {
  const reduceMotion = useReducedMotion() ?? false;
  const bars = level === 3 ? 12 : level === 2 ? 7 : 4;
  return (
    <span
      aria-hidden="true"
      className="relative flex h-11 w-14 shrink-0 items-center justify-between"
    >
      {Array.from({ length: bars }, (_, index) => {
        const height =
          0.25 +
          0.75 * Math.abs(Math.sin(((index + 0.6) / bars) * Math.PI * 1.6));
        return (
          <motion.span
            key={index}
            className="rounded-full"
            style={{
              width: `${String(Math.round(34 / bars))}px`,
              height: '100%',
              background: active ? 'var(--st-accent)' : 'var(--st-text-3)',
            }}
            initial={false}
            animate={{
              scaleY:
                active && !reduceMotion
                  ? [height, height * 0.45, height]
                  : height,
            }}
            transition={
              active && !reduceMotion
                ? {
                    duration: 1.5,
                    repeat: Infinity,
                    ease: 'easeInOut',
                    delay: index * 0.07,
                  }
                : SPRING.soft
            }
          />
        );
      })}
    </span>
  );
}
