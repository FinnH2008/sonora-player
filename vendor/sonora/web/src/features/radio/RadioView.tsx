import type { InternetRadioStation } from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence } from 'motion/react';
import { useMemo, useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  CopyIcon,
  EditIcon,
  HeartIcon,
  MoreHorizontalIcon,
  PlusIcon,
  StopIcon,
  TrashIcon,
} from '../../components/StudioIcons.js';
import {
  Button,
  ConfirmDialog,
  ErrorState,
  IconButton,
  Input,
  Sheet,
  Skeleton,
  useToast,
} from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { copyTextToClipboard } from '../../utils/clipboard.js';
import { SheetAction } from '../../design-system/Sheet.js';
import { isStandalone } from '../../utils/app-features.js';
import { serverOrigin } from '../../utils/server-origin.js';
import {
  buildSpeakerStreamUrl,
  describeStation,
  describeStreamQuality,
  sortForDial,
} from './radio-helpers.js';
import { StationDirectory } from './StationDirectory.js';
import { StationFormSheet } from './StationForm.js';
import { StationRow } from './StationRow.js';
import { Tuner } from './Tuner.js';

/** Erst ab so vielen Sendern lohnen sich Suche und Filter. */
const FILTER_THRESHOLD = 7;
const GENRE_PREFIX = 'genre:';

export function RadioView() {
  const player = usePlayer();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [actionStation, setActionStation] =
    useState<InternetRadioStation | null>(null);
  const [form, setForm] = useState<{
    open: boolean;
    station: InternetRadioStation | null;
  }>({ open: false, station: null });
  const [toDelete, setToDelete] = useState<InternetRadioStation | null>(null);
  const [deleting, setDeleting] = useState(false);
  const stationsQuery = useQuery({
    queryKey: ['radio-stations'],
    queryFn: () => sonoraApi.listRadioStations(),
  });
  const stations = useMemo(
    () => sortForDial(stationsQuery.data?.items ?? []),
    [stationsQuery.data],
  );
  const genres = stationsQuery.data?.genres ?? [];
  const activeId = player.activeRadioStation?.id ?? null;
  const needle = query.trim().toLowerCase();
  const visible = stations.filter(
    (station) =>
      (filter === 'all' ||
        (filter === 'favorites' && station.isFavorite) ||
        (filter === 'lossless' && station.codec === 'flac') ||
        filter === `${GENRE_PREFIX}${station.genre ?? ''}`) &&
      [station.name, station.genre, station.country, station.language]
        .join(' ')
        .toLowerCase()
        .includes(needle),
  );

  function togglePlay(station: InternetRadioStation) {
    if (station.id === activeId) player.togglePlayPause();
    else player.playRadioStation(station);
  }

  async function toggleFavorite(station: InternetRadioStation) {
    setActionStation(null);
    try {
      await sonoraApi.updateRadioStation(station.id, {
        isFavorite: !station.isFavorite,
      });
      await queryClient.invalidateQueries({ queryKey: ['radio-stations'] });
    } catch {
      pushToast('Der Favorit konnte nicht geändert werden', 'danger');
    }
  }

  async function copySpeakerUrl(station: InternetRadioStation) {
    setActionStation(null);
    const url = buildSpeakerStreamUrl(station, serverOrigin());
    const copied = await copyTextToClipboard(url);
    pushToast(
      copied ? 'Adresse kopiert' : `Bitte selbst kopieren: ${url}`,
      copied ? 'success' : 'info',
    );
  }

  async function deleteStation(station: InternetRadioStation) {
    setDeleting(true);
    try {
      await sonoraApi.deleteRadioStation(station.id);
      if (station.id === activeId) player.stopRadio();
      await queryClient.invalidateQueries({ queryKey: ['radio-stations'] });
      setToDelete(null);
    } catch {
      pushToast('Der Sender konnte nicht entfernt werden', 'danger');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-10">
      <div className="flex items-center justify-between gap-3">
        <h1 className="st-display text-[32px] font-bold leading-[1.08] sm:text-[44px]">
          Radio
        </h1>
        <Button
          variant="secondary"
          onClick={() => {
            setForm({ open: true, station: null });
          }}
        >
          <PlusIcon className="h-4 w-4" />
          <span>Eigener Sender</span>
        </Button>
      </div>

      {stationsQuery.isLoading ? (
        <Skeleton className="h-[440px] w-full rounded-[30px]" />
      ) : stationsQuery.isError ? (
        <ErrorState
          title="Deine Sender lassen sich gerade nicht laden"
          onRetry={() => {
            void stationsQuery.refetch();
          }}
        />
      ) : (
        <Tuner
          stations={stations}
          activeId={activeId}
          isPlaying={player.isPlaying}
          onTune={(station) => {
            // Nur mitwechseln, wenn das Radio schon spielt.
            if (activeId && player.isPlaying) player.playRadioStation(station);
          }}
          onTogglePlay={togglePlay}
        />
      )}

      {stations.length > 0 ? (
        <section className="space-y-4">
          <h2 className="st-display text-[24px] font-bold">Deine Sender</h2>
          {stations.length >= FILTER_THRESHOLD ? (
            <>
              <Input
                label="Eigene Sender durchsuchen"
                hideLabel
                type="search"
                placeholder="Eigene Sender durchsuchen"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
              />
              <FilterChips<string>
                label="Anzeigen"
                value={filter}
                onChange={setFilter}
                options={[
                  { id: 'all', label: 'Alle' },
                  { id: 'favorites', label: 'Favoriten' },
                  { id: 'lossless', label: 'Verlustfrei' },
                  ...genres.map((genre) => ({
                    id: `${GENRE_PREFIX}${genre.name}`,
                    label: genre.name,
                  })),
                ]}
              />
            </>
          ) : null}
          {visible.length === 0 ? (
            <p className="py-6 text-center text-[15px] text-[var(--st-text-2)]">
              Kein Sender passt dazu.
            </p>
          ) : (
            <ul className="grid gap-x-8 md:grid-cols-2">
              <AnimatePresence mode="popLayout">
                {visible.map((station, index) => (
                  <StationRow
                    key={station.id}
                    index={index}
                    name={station.name}
                    faviconUrl={station.faviconUrl}
                    hint={[
                      describeStation(station),
                      describeStreamQuality(station),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    isLive={station.id === activeId && player.isPlaying}
                    onPlay={() => {
                      togglePlay(station);
                    }}
                    trailing={
                      <>
                        {station.isFavorite ? (
                          <HeartIcon
                            filled
                            className="h-4 w-4 shrink-0 text-[var(--st-accent)]"
                          />
                        ) : null}
                        <IconButton
                          label={`Mehr zu ${station.name}`}
                          onClick={() => {
                            setActionStation(station);
                          }}
                        >
                          <MoreHorizontalIcon className="h-5 w-5" />
                        </IconButton>
                      </>
                    }
                  />
                ))}
              </AnimatePresence>
            </ul>
          )}
        </section>
      ) : null}

      <StationDirectory saved={stations} onPlay={player.playRadioStation} />

      <Sheet
        open={actionStation !== null}
        onClose={() => {
          setActionStation(null);
        }}
        title={actionStation?.name ?? 'Sender'}
      >
        {actionStation ? (
          <>
            {actionStation.id === activeId ? (
              <SheetAction
                icon={<StopIcon className="h-5 w-5" />}
                label="Radio ausschalten"
                onClick={() => {
                  setActionStation(null);
                  player.stopRadio();
                }}
              />
            ) : null}
            <SheetAction
              icon={
                <HeartIcon
                  filled={actionStation.isFavorite}
                  className="h-5 w-5"
                />
              }
              label={
                actionStation.isFavorite
                  ? 'Aus den Favoriten nehmen'
                  : 'Zu den Favoriten'
              }
              hint="Favoriten stehen vorn auf der Skala"
              onClick={() => {
                void toggleFavorite(actionStation);
              }}
            />
            {isStandalone() ? null : (
              <SheetAction
                icon={<CopyIcon className="h-5 w-5" />}
                label="Adresse für Lautsprecher kopieren"
                hint="Für Geräte im Heimnetz, die eine Adresse brauchen"
                onClick={() => {
                  void copySpeakerUrl(actionStation);
                }}
              />
            )}
            <SheetAction
              icon={<EditIcon className="h-5 w-5" />}
              label="Sender ändern"
              onClick={() => {
                setForm({ open: true, station: actionStation });
                setActionStation(null);
              }}
            />
            <SheetAction
              danger
              icon={<TrashIcon className="h-5 w-5" />}
              label="Sender entfernen"
              onClick={() => {
                setToDelete(actionStation);
                setActionStation(null);
              }}
            />
          </>
        ) : null}
      </Sheet>
      <StationFormSheet
        open={form.open}
        station={form.station}
        onClose={() => {
          setForm((prev) => ({ ...prev, open: false }));
        }}
        onSaved={() => {
          setForm((prev) => ({ ...prev, open: false }));
        }}
      />
      <ConfirmDialog
        open={toDelete !== null}
        title={`„${toDelete?.name ?? ''}“ entfernen?`}
        description="Du kannst den Sender jederzeit wieder hinzufügen."
        confirmLabel="Entfernen"
        busy={deleting}
        onConfirm={() => {
          if (toDelete) void deleteStation(toDelete);
        }}
        onCancel={() => {
          setToDelete(null);
        }}
      />
    </div>
  );
}
