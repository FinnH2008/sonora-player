import {
  type AudioEffectPresetDefinition,
  BUILT_IN_TEN_BAND_EQ_PRESETS,
  type BuiltInAudioPresetId,
  clampNumberToRange,
  type CustomAudioPreset,
  getBuiltInAudioPresetEntry,
  type TenBandEqState,
} from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { EditIcon, TrashIcon } from '../../components/StudioIcons.js';
import {
  Button,
  ConfirmDialog,
  IconButton,
  Input,
  Switch,
} from '../../design-system/components.js';
import {
  type PlatformAudioCapabilities,
  type ResolvedAudioGraphSpec,
} from '../../player/effects-engine.js';
import {
  FILTER_WORLDS,
  type FilterWorld,
  resolveFilterWorld,
} from '../../studio/filter-worlds.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { launchWorldFlood } from '../../studio/world-flood.js';
import {
  formatPresetParameterValue,
  getLocalizedAudioPresetMeta,
  getLocalizedPresetParameterLabel,
} from '../../utils/i18n.js';
import { EqCurveStage } from './EqCurveStage.js';

export interface EffectsStudioPanelProps {
  isPlaying: boolean;
  activePreset: AudioEffectPresetDefinition;
  activeCustomPresetId: string | null;
  customPresets: readonly CustomAudioPreset[];
  effectIntensityPercent: number;
  isEffectBypassed: boolean;
  resolvedEffectSpec: ResolvedAudioGraphSpec;
  platformCaps: PlatformAudioCapabilities;
  sampleSpectrumBars: (barCount?: number) => Float32Array;
  tenBandEq: TenBandEqState;
  /** Verwandeltes Cover mit Klangpunkt; entfällt, wenn es bereits daneben steht. */
  coverStage?: ReactNode;
  onSetTenBandEq: (
    next: TenBandEqState | ((prev: TenBandEqState) => TenBandEqState),
  ) => void;
  onApplyTenBandEqPreset: (presetId: string) => void;
  onSelectBuiltInPreset: (presetId: BuiltInAudioPresetId) => void;
  onSelectCustomPreset: (preset: CustomAudioPreset) => void;
  onUpdatePresetParameter: (key: string, value: number) => void;
  onResetPresetParameters: () => void;
  onSetEffectIntensityPercent: (percent: number) => void;
  onToggleEffectBypass: () => void;
  onCreateCustomPreset: (name: string) => Promise<void>;
  onUpdateCustomPreset: (id: string, name: string) => Promise<void>;
  onDeleteCustomPreset: (preset: CustomAudioPreset) => Promise<void>;
}

type LabSection = 'fine' | 'eq' | 'own';

function formatDb(db: number): string {
  return `${db > 0 ? '+' : ''}${db.toFixed(1).replace('.', ',')} dB`;
}

/** Passt die Vorlage zum aktuellen Stand des Equalizers? */
export function matchesEqPreset(
  preset: (typeof BUILT_IN_TEN_BAND_EQ_PRESETS)[number],
  eq: TenBandEqState,
): boolean {
  if (!eq.enabled) return preset.id === 'flat';
  return (
    Math.abs(eq.preampDb - preset.preampDb) < 0.1 &&
    preset.bands.every((db, i) => Math.abs((eq.bands[i] ?? 0) - db) < 0.1)
  );
}

function LabSlider({
  label,
  value,
  min,
  max,
  step,
  valueText,
  tint,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  valueText: string;
  tint: string;
  onChange: (value: number) => void;
}) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-3 text-[14px] font-medium">
        <span>{label}</span>
        <span className="st-tabular shrink-0 font-semibold text-[var(--lab-tint)]">
          {valueText}
        </span>
      </span>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={valueText}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => {
          onChange(
            clampNumberToRange(Number(event.target.value), min, max, min),
          );
        }}
        style={
          {
            '--sn-slider-pct': `${pct.toFixed(2)}%`,
            '--sn-accent': tint,
          } as CSSProperties
        }
        className="sn-slider st-lab-slider"
      />
    </label>
  );
}

/** Regler oder Schalter für einen Wert des aktiven Filters. */
function ParameterControl({
  preset,
  parameterKey,
  tint,
  onChange,
}: {
  preset: AudioEffectPresetDefinition;
  parameterKey: string;
  tint: string;
  onChange: (key: string, value: number) => void;
}) {
  const spec = getBuiltInAudioPresetEntry(preset.presetId).parameterSpecs.find(
    (candidate) => candidate.key === parameterKey,
  );
  if (!spec) return null;
  const value = preset.parameters[spec.key] ?? spec.defaultValue;
  const label = getLocalizedPresetParameterLabel(spec.key, spec.label);
  if (spec.key === 'lockPitchToSpeed') {
    return (
      <Switch
        checked={value >= 0.5}
        label={label}
        onChange={(checked) => {
          onChange(spec.key, checked ? 1 : 0);
        }}
      />
    );
  }
  return (
    <LabSlider
      label={label}
      value={value}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      valueText={formatPresetParameterValue(spec.unit, value, spec.key)}
      tint={tint}
      onChange={(next) => {
        onChange(spec.key, next);
      }}
    />
  );
}

function LensStrip({
  activeId,
  isBypassed,
  onSelect,
}: {
  activeId: BuiltInAudioPresetId | null;
  isBypassed: boolean;
  onSelect: (world: FilterWorld, tile: Element) => void;
}) {
  const stripRef = useRef<HTMLDivElement | null>(null);

  // Gewählten Filter in die Mitte holen, ohne die Seite mitzuscrollen.
  useEffect(() => {
    const strip = stripRef.current;
    const tile = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!strip || !tile) return;
    strip.scrollTo({
      left: tile.offsetLeft - (strip.clientWidth - tile.offsetWidth) / 2,
      behavior: 'smooth',
    });
  }, [activeId]);

  return (
    <div
      ref={stripRef}
      role="group"
      aria-label="Klangfilter"
      data-tour="lab-worlds"
      data-no-sheet-swipe="true"
      className="relative -mx-6 flex gap-3 overflow-x-auto px-6 pb-2 pt-3 [scrollbar-width:none] lg:mx-0 lg:grid lg:grid-cols-6 lg:gap-y-5 lg:overflow-visible lg:px-1 [&::-webkit-scrollbar]:hidden"
    >
      {FILTER_WORLDS.map((world, index) => {
        const active = world.presetId === activeId;
        return (
          <motion.button
            key={world.presetId}
            type="button"
            aria-pressed={active}
            title={world.description}
            initial={{ opacity: 0, x: 40, scale: 0.8 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            transition={{ ...SPRING.soft, delay: staggerDelay(index, 0.03) }}
            whileTap={{ scale: 0.88 }}
            onClick={(event) => {
              onSelect(world, event.currentTarget);
            }}
            className="st-focus flex w-[70px] shrink-0 cursor-pointer flex-col items-center gap-2 rounded-2xl lg:w-auto"
          >
            <motion.span
              aria-hidden="true"
              initial={false}
              animate={{ scale: active ? 1.06 : 1, y: active ? -3 : 0 }}
              transition={SPRING.bouncy}
              className="block h-[66px] w-[66px] rounded-[18px]"
              style={{
                background: active ? world.auraB : 'rgba(255,255,255,0.08)',
                boxShadow: active
                  ? `0 0 0 2px ${world.tint}, 0 12px 26px -8px ${world.tint}`
                  : 'inset 0 0 0 1px rgba(255,255,255,0.08)',
                opacity: active && isBypassed ? 0.5 : 1,
                transition:
                  'background 400ms ease, box-shadow 400ms ease, opacity 300ms ease',
              }}
            >
              <span
                className={`wm wm--${world.motion}`}
                style={{ '--wm-tint': world.tint } as CSSProperties}
              >
                <i />
              </span>
            </motion.span>
            <span
              className="max-w-full truncate text-[12px] font-semibold"
              style={{
                color: active ? 'var(--st-text)' : 'rgba(244,244,242,0.68)',
                transition: 'color 300ms ease',
              }}
            >
              {world.shortName}
            </span>
          </motion.button>
        );
      })}
    </div>
  );
}

function OwnSounds({
  presets,
  activeId,
  suggestedName,
  onSelect,
  onCreate,
  onRename,
  onAskDelete,
}: {
  presets: readonly CustomAudioPreset[];
  activeId: string | null;
  suggestedName: string;
  onSelect: (preset: CustomAudioPreset, source: Element) => void;
  onCreate: (name: string) => Promise<void>;
  onRename: (id: string, name: string) => Promise<void>;
  onAskDelete: (preset: CustomAudioPreset) => void;
}) {
  const [name, setName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(
    null,
  );

  return (
    <div className="space-y-5">
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setIsSaving(true);
          void onCreate(name.trim() || suggestedName).finally(() => {
            setIsSaving(false);
            setName('');
          });
        }}
      >
        <div className="min-w-0 flex-1">
          <Input
            label="Aktuellen Klang sichern"
            placeholder={suggestedName}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </div>
        <Button type="submit" variant="primary" disabled={isSaving}>
          {isSaving ? 'Sichert…' : 'Sichern'}
        </Button>
      </form>

      {presets.length === 0 ? (
        <p className="text-[14px] leading-relaxed text-[var(--st-text-2)]">
          Hier liegen deine eigenen Klänge. Gesichert werden der Filter und
          seine Regler.
        </p>
      ) : (
        <ul className="space-y-1">
          <AnimatePresence initial={false}>
            {presets.map((preset) => {
              const world = resolveFilterWorld(preset.definition.presetId);
              const active = preset.id === activeId;
              return (
                <motion.li
                  key={preset.id}
                  layout
                  initial={{ opacity: 0, y: -12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -40 }}
                  transition={SPRING.soft}
                >
                  {editing?.id === preset.id ? (
                    <form
                      className="flex flex-wrap items-end gap-2 py-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const next = editing.name.trim();
                        if (!next) return;
                        void onRename(preset.id, next).then(() => {
                          setEditing(null);
                        });
                      }}
                    >
                      <div className="min-w-[180px] flex-1">
                        <Input
                          label="Neuer Name"
                          value={editing.name}
                          onChange={(event) => {
                            setEditing({
                              id: preset.id,
                              name: event.target.value,
                            });
                          }}
                        />
                      </div>
                      <Button type="submit" variant="primary">
                        Speichern
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setEditing(null);
                        }}
                      >
                        Abbrechen
                      </Button>
                    </form>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={(event) => {
                          onSelect(preset, event.currentTarget);
                        }}
                        className="st-focus flex min-h-[56px] min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl text-left"
                      >
                        <span
                          aria-hidden="true"
                          className="h-11 w-11 shrink-0 rounded-xl"
                          style={{
                            background: world.auraB,
                            boxShadow: active
                              ? `0 0 0 2px ${world.tint}`
                              : 'none',
                          }}
                        >
                          <span
                            className={`wm wm--${world.motion}`}
                            style={
                              {
                                '--wm-tint': world.tint,
                                zoom: 0.68,
                              } as CSSProperties
                            }
                          >
                            <i />
                          </span>
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-[15px] font-semibold">
                            {preset.name}
                          </span>
                          <span className="block truncate text-[13px] text-[var(--st-text-2)]">
                            {world.name}
                          </span>
                        </span>
                      </button>
                      <IconButton
                        label={`${preset.name} umbenennen`}
                        onClick={() => {
                          setEditing({ id: preset.id, name: preset.name });
                        }}
                      >
                        <EditIcon className="h-4 w-4" />
                      </IconButton>
                      <IconButton
                        label={`${preset.name} löschen`}
                        onClick={() => {
                          onAskDelete(preset);
                        }}
                      >
                        <TrashIcon className="h-4 w-4" />
                      </IconButton>
                    </div>
                  )}
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
    </div>
  );
}

/**
 * Klang-Labor: Filter wählen, am Cover formen, fein abstimmen. Jeder Filter
 * färbt das ganze Labor in seiner Welt (siehe `studio/filter-worlds.ts`).
 */
export function EffectsStudioPanel({
  isPlaying,
  activePreset,
  activeCustomPresetId,
  customPresets,
  effectIntensityPercent,
  isEffectBypassed,
  resolvedEffectSpec,
  platformCaps,
  sampleSpectrumBars,
  tenBandEq,
  coverStage,
  onSetTenBandEq,
  onApplyTenBandEqPreset,
  onSelectBuiltInPreset,
  onSelectCustomPreset,
  onUpdatePresetParameter,
  onResetPresetParameters,
  onSetEffectIntensityPercent,
  onToggleEffectBypass,
  onCreateCustomPreset,
  onUpdateCustomPreset,
  onDeleteCustomPreset,
}: EffectsStudioPanelProps) {
  const indicatorId = useId();
  const [section, setSection] = useState<LabSection>('fine');
  const [presetToDelete, setPresetToDelete] =
    useState<CustomAudioPreset | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const world = resolveFilterWorld(activePreset.presetId);
  const meta = getLocalizedAudioPresetMeta(activePreset.presetId);
  const customPreset = customPresets.find(
    (preset) => preset.id === activeCustomPresetId,
  );
  const title = customPreset?.name ?? world.name;
  const hasFilter = activePreset.presetId !== 'off';
  const canCompare = hasFilter || tenBandEq.enabled;
  const tint = isEffectBypassed ? '#9c9ca3' : world.tint;
  const fineKeys = getBuiltInAudioPresetEntry(activePreset.presetId)
    .parameterSpecs.map((spec) => spec.key)
    .filter((key) => key !== world.heroParameter);

  const sections: { id: LabSection; label: string; marked?: boolean }[] = [
    { id: 'fine', label: 'Feinschliff' },
    { id: 'eq', label: 'Equalizer', marked: tenBandEq.enabled },
    { id: 'own', label: 'Eigene' },
  ];
  const notices = [
    resolvedEffectSpec.requiresHeadphonesHint && !isEffectBypassed
      ? 'Am deutlichsten mit Kopfhörern.'
      : null,
    meta.approximateLabel ?? null,
    platformCaps.backgroundAudioContextRisk
      ? platformCaps.backgroundNotice
      : null,
  ].filter((notice): notice is string => Boolean(notice));

  return (
    <div
      data-testid="sound-lab"
      style={{ '--lab-tint': tint, '--sn-accent': tint } as CSSProperties}
      className="mx-auto w-full max-w-[560px] space-y-4 pb-4"
    >
      {coverStage}

      <div className="relative" aria-live="polite">
        <p
          className="pr-28 text-[13px] font-semibold text-[var(--lab-tint)]"
          style={{ transition: 'color 300ms ease' }}
        >
          {isEffectBypassed && canCompare
            ? 'Du hörst das Original'
            : world.tagline}
        </p>
        <h2 className="st-display mt-0.5 truncate pr-28 text-[25px] font-bold leading-[1.15] sm:text-[28px]">
          {title}
        </h2>
        {/* Der längste Text hält den Platz frei, damit darunter nichts springt. */}
        <div className="mt-1 grid text-[14px] leading-[1.45] text-white/75">
          {FILTER_WORLDS.map((item) => (
            <p
              key={item.presetId}
              aria-hidden={item.presetId !== world.presetId}
              className="col-start-1 row-start-1"
              style={{
                opacity: item.presetId === world.presetId ? 1 : 0,
                visibility:
                  item.presetId === world.presetId ? 'visible' : 'hidden',
                transition: 'opacity 260ms ease',
              }}
            >
              {item.description}
            </p>
          ))}
        </div>
        {canCompare ? (
          <motion.button
            type="button"
            aria-pressed={isEffectBypassed}
            onClick={onToggleEffectBypass}
            whileTap={{ scale: 0.92 }}
            transition={SPRING.bouncy}
            className="st-focus absolute right-0 top-1 h-11 cursor-pointer rounded-full px-4 text-[14px] font-semibold"
            style={{
              background: isEffectBypassed
                ? 'var(--st-text)'
                : 'var(--st-fill)',
              color: isEffectBypassed ? 'var(--st-bg)' : 'var(--st-text)',
              transition: 'background 240ms ease, color 240ms ease',
            }}
          >
            Original
          </motion.button>
        ) : null}
      </div>

      <LensStrip
        activeId={activeCustomPresetId ? null : activePreset.presetId}
        isBypassed={isEffectBypassed}
        onSelect={(next, tile) => {
          launchWorldFlood(tile, next.tint);
          onSelectBuiltInPreset(next.presetId);
        }}
      />

      {/* Immer gleich hoch, auch ohne Filter: Die Reiter bleiben stehen. */}
      <div className="min-h-[65px]">
        {world.heroParameter ? (
          <ParameterControl
            preset={activePreset}
            parameterKey={world.heroParameter}
            tint={tint}
            onChange={onUpdatePresetParameter}
          />
        ) : (
          <p className="flex min-h-[65px] items-center text-[14px] text-[var(--st-text-2)]">
            Tippe einen Filter an, dann kannst du ihn hier formen.
          </p>
        )}
      </div>

      <div
        role="tablist"
        aria-label="Klang anpassen"
        data-tour="lab-tools"
        className="flex rounded-full bg-[var(--st-fill)] p-1"
      >
        {sections.map((item) => {
          const active = item.id === section;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setSection(item.id);
              }}
              className="st-focus relative h-10 flex-1 cursor-pointer rounded-full text-[14px] font-semibold"
              style={{
                color: active ? 'var(--st-bg)' : 'var(--st-text)',
                transition: 'color 220ms ease',
              }}
            >
              {active ? (
                <motion.span
                  layoutId={`lab-section-${indicatorId}`}
                  transition={SPRING.snappy}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-[var(--st-text)]"
                />
              ) : null}
              <span className="relative inline-flex items-center gap-1.5">
                {item.label}
                {item.marked ? (
                  <span
                    aria-label="aktiv"
                    role="img"
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ background: active ? 'var(--st-bg)' : tint }}
                  />
                ) : null}
              </span>
            </button>
          );
        })}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={section}
          role="tabpanel"
          className="min-h-[300px]"
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8, transition: { duration: 0.1 } }}
          transition={SPRING.soft}
        >
          {section === 'fine' && !hasFilter ? (
            <p className="pt-2 text-[14px] leading-relaxed text-[var(--st-text-2)]">
              Ohne Filter gibt es hier nichts einzustellen. Der Equalizer
              funktioniert auch so.
            </p>
          ) : section === 'fine' ? (
            <div className="space-y-4">
              <LabSlider
                label="Stärke"
                value={effectIntensityPercent}
                min={0}
                max={100}
                step={1}
                valueText={`${String(effectIntensityPercent)} %`}
                tint={tint}
                onChange={onSetEffectIntensityPercent}
              />
              {fineKeys.map((key) => (
                <ParameterControl
                  key={key}
                  preset={activePreset}
                  parameterKey={key}
                  tint={tint}
                  onChange={onUpdatePresetParameter}
                />
              ))}
              <Button variant="ghost" onClick={onResetPresetParameters}>
                Regler zurücksetzen
              </Button>
            </div>
          ) : section === 'eq' ? (
            <div className="space-y-4">
              <Switch
                checked={tenBandEq.enabled}
                label="Equalizer"
                onChange={(checked) => {
                  onSetTenBandEq((prev) => ({ ...prev, enabled: checked }));
                }}
              />
              <EqCurveStage
                spec={resolvedEffectSpec}
                tenBandEq={tenBandEq}
                isPlaying={isPlaying}
                isBypassed={isEffectBypassed}
                tint={tint}
                profileLabel={hasFilter ? `Mit ${title}` : 'Gesamtkurve'}
                sampleSpectrumBars={sampleSpectrumBars}
                onSetBand={(bandIndex, gainDb) => {
                  onSetTenBandEq((prev) => {
                    const bands = [...prev.bands];
                    bands[bandIndex] = gainDb;
                    return { ...prev, enabled: true, bands };
                  });
                }}
              />
              <div
                role="group"
                aria-label="Equalizer-Vorlagen"
                data-no-sheet-swipe="true"
                className="-mx-6 flex gap-2 overflow-x-auto px-6 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:px-0 [&::-webkit-scrollbar]:hidden"
              >
                {BUILT_IN_TEN_BAND_EQ_PRESETS.map((preset) => {
                  const selected = matchesEqPreset(preset, tenBandEq);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        onApplyTenBandEqPreset(preset.id);
                      }}
                      className={`sn-filter-pill ${
                        selected ? 'sn-filter-pill--active' : ''
                      }`}
                    >
                      {preset.id === 'flat' ? 'Neutral' : preset.label}
                    </button>
                  );
                })}
              </div>
              <LabSlider
                label="Vorverstärkung"
                value={tenBandEq.preampDb}
                min={-12}
                max={12}
                step={0.5}
                valueText={formatDb(tenBandEq.preampDb)}
                tint={tint}
                onChange={(preampDb) => {
                  onSetTenBandEq((prev) => ({
                    ...prev,
                    enabled: true,
                    preampDb,
                  }));
                }}
              />
            </div>
          ) : (
            <OwnSounds
              presets={customPresets}
              activeId={activeCustomPresetId}
              suggestedName={`Mein ${world.shortName}`}
              onSelect={(preset, source) => {
                launchWorldFlood(
                  source,
                  resolveFilterWorld(preset.definition.presetId).tint,
                );
                onSelectCustomPreset(preset);
              }}
              onCreate={onCreateCustomPreset}
              onRename={onUpdateCustomPreset}
              onAskDelete={setPresetToDelete}
            />
          )}
        </motion.div>
      </AnimatePresence>

      {notices.length > 0 ? (
        <p className="text-[13px] leading-relaxed text-[var(--st-text-2)]">
          {notices.join(' ')}
        </p>
      ) : null}

      <ConfirmDialog
        open={Boolean(presetToDelete)}
        title="Eigenen Klang löschen?"
        description={
          presetToDelete
            ? `„${presetToDelete.name}“ wird dauerhaft entfernt.`
            : ''
        }
        confirmLabel="Löschen"
        variant="danger"
        busy={isDeleting}
        onConfirm={() => {
          if (!presetToDelete) return;
          setIsDeleting(true);
          void onDeleteCustomPreset(presetToDelete).finally(() => {
            setIsDeleting(false);
            setPresetToDelete(null);
          });
        }}
        onCancel={() => {
          if (!isDeleting) setPresetToDelete(null);
        }}
      />
    </div>
  );
}
