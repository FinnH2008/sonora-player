import type { SonicJourneyResponse, Track } from '@sonora/core';
import { useMemo, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { Button, useToast } from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { JourneyStage } from './JourneyStage.js';
import type { PlaylistUi } from './playlist-helpers.js';
import {
  LabeledSlider,
  SaveTracksSheet,
  ToolHeading,
} from './PlaylistParts.js';
import { ResultSection } from './ResultSection.js';
import { TrackPickerSheet } from './TrackPicker.js';

type End = 'start' | 'target';

export function JourneyPage({
  libraryId,
  ui,
  onSaved,
}: {
  libraryId?: string | undefined;
  ui: PlaylistUi;
  onSaved: (playlistId: string) => void;
}) {
  const { pushToast } = useToast();
  const player = usePlayer();
  const [start, setStart] = useState<Track | null>(null);
  const [target, setTarget] = useState<Track | null>(null);
  const [picking, setPicking] = useState<End | null>(null);
  const [steps, setSteps] = useState(10);
  const [result, setResult] = useState<SonicJourneyResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const tracks = useMemo(
    () => result?.items.map((item) => item.track) ?? [],
    [result],
  );
  const meta = ui.buildMeta([start, target].filter((item) => item !== null));
  const artistOf = (track: Track | null) =>
    (track ? meta[track.id]?.artistCredit : undefined) ??
    'Unbekannter Künstler';

  async function build() {
    if (!start || !target) return;
    setBusy(true);
    try {
      setResult(
        await sonoraApi.buildSonicJourney({
          startTrackId: start.id,
          endTrackId: target.id,
          steps,
        }),
      );
    } catch {
      pushToast(
        'Die Reise konnte nicht berechnet werden. Vielleicht sind die Titel noch nicht analysiert.',
        'danger',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <ToolHeading title="Klangreise">
        Von einem Titel zum anderen, ohne Bruch. Sonora sucht die Stationen
        dazwischen.
      </ToolHeading>

      <JourneyStage
        start={start}
        target={target}
        startArtist={artistOf(start)}
        targetArtist={artistOf(target)}
        steps={steps}
        stations={tracks}
        playingId={player.currentItem?.track.id ?? null}
        busy={busy}
        onPickStart={() => {
          setPicking('start');
        }}
        onPickTarget={() => {
          setPicking('target');
        }}
        onPlayStation={(index) => {
          player.playTrackList(tracks, index, ui.buildMeta(tracks));
        }}
      />

      <div className="max-w-[560px] space-y-5">
        <LabeledSlider
          label="Länge"
          valueText={`${String(steps)} Titel`}
          min={5}
          max={25}
          step={1}
          value={steps}
          onChange={(next) => {
            setSteps(next);
            setResult(null);
          }}
        />
        <Button
          variant="primary"
          disabled={!start || !target || busy}
          onClick={() => {
            void build();
          }}
        >
          {busy ? 'Weg wird gesucht …' : 'Reise berechnen'}
        </Button>
      </div>

      {result ? (
        <ResultSection
          title={`${result.startTrack.title} bis ${result.endTrack.title}`}
          tracks={tracks}
          ui={ui}
          onSave={() => {
            setSaveOpen(true);
          }}
        />
      ) : null}

      <TrackPickerSheet
        open={picking !== null}
        title={picking === 'target' ? 'Ziel wählen' : 'Start wählen'}
        libraryId={libraryId}
        pickedIds={
          new Set(
            [start?.id, target?.id].filter((id): id is string => Boolean(id)),
          )
        }
        buildMeta={ui.buildMeta}
        onPick={(track) => {
          if (picking === 'target') setTarget(track);
          else setStart(track);
          setResult(null);
          setPicking(null);
        }}
        onClose={() => {
          setPicking(null);
        }}
      />
      <SaveTracksSheet
        open={saveOpen}
        suggestedName={
          result
            ? `${result.startTrack.title} bis ${result.endTrack.title}`
            : 'Klangreise'
        }
        description="Klangreise"
        tracks={tracks}
        onClose={() => {
          setSaveOpen(false);
        }}
        onSaved={onSaved}
      />
    </div>
  );
}
