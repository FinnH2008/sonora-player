import type {
  InternetRadioStation,
  RadioDirectoryStation,
  RadioStreamCodec,
} from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { CheckIcon, PlusIcon } from '../../components/StudioIcons.js';
import {
  Button,
  ErrorState,
  IconButton,
  Input,
  Skeleton,
  useToast,
} from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { describeStation, describeStreamQuality } from './radio-helpers.js';
import { StationRow } from './StationRow.js';
import { isStandalone } from '../../utils/app-features.js';

interface DirectoryTopic {
  id: string;
  label: string;
  params: {
    countryCode?: string;
    codec?: RadioStreamCodec;
    tag?: string;
  };
}

const TOPICS: readonly DirectoryTopic[] = [
  { id: 'de', label: 'Deutschland', params: { countryCode: 'DE' } },
  { id: 'flac', label: 'Verlustfrei', params: { codec: 'flac' } },
  { id: 'electronic', label: 'Elektronisch', params: { tag: 'electronic' } },
  { id: 'jazz', label: 'Jazz', params: { tag: 'jazz' } },
  { id: 'classical', label: 'Klassik', params: { tag: 'classical' } },
  { id: 'rock', label: 'Rock', params: { tag: 'rock' } },
  { id: 'news', label: 'Nachrichten', params: { tag: 'news' } },
  { id: 'chillout', label: 'Chillout', params: { tag: 'chillout' } },
];

const RESULT_LIMIT = 24;

function sameStream(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Sender aus aller Welt finden, anhören und auf die eigene Skala holen. */
export function StationDirectory({
  saved,
  onPlay,
}: {
  saved: readonly InternetRadioStation[];
  onPlay: (station: InternetRadioStation) => void;
}) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [input, setInput] = useState('');
  const [topicId, setTopicId] = useState('de');
  const [needle, setNeedle] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const topic = TOPICS.find((entry) => entry.id === topicId);
  const searchQuery = useQuery({
    queryKey: ['radio-directory', topicId, needle],
    queryFn: () =>
      sonoraApi.searchRadioDirectory({
        ...topic?.params,
        q: needle || undefined,
        limit: RESULT_LIMIT,
      }),
    retry: 1,
  });
  const results = searchQuery.data?.items ?? [];

  async function take(entry: RadioDirectoryStation, play: boolean) {
    const known = saved.find((item) =>
      sameStream(item.streamUrl, entry.streamUrl),
    );
    if (known) {
      if (play) onPlay(known);
      return;
    }
    setBusyId(entry.stationUuid);
    try {
      const { station } = await sonoraApi.createRadioStation({
        name: entry.name,
        streamUrl: entry.streamUrl,
        homepageUrl: entry.homepageUrl,
        faviconUrl: entry.faviconUrl,
        country: entry.country,
        language: entry.language,
        genre: entry.genre,
        codec: entry.codec,
        bitrateKbps: entry.bitrateKbps,
        isFavorite: false,
      });
      await queryClient.invalidateQueries({ queryKey: ['radio-stations'] });
      if (play) onPlay(station);
      pushToast(`„${station.name}“ ist jetzt auf deiner Skala`, 'success');
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Der Sender konnte nicht übernommen werden',
        'danger',
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-5">
      <h2 className="st-display text-[24px] font-bold">Sender entdecken</h2>
      <form
        className="flex items-end gap-2"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          setTopicId('');
          setNeedle(input.trim());
        }}
      >
        <div className="min-w-0 flex-1">
          <Input
            label="Sender weltweit suchen"
            hideLabel
            type="search"
            placeholder="Sender weltweit suchen"
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
            }}
          />
        </div>
        <Button type="submit" variant="secondary">
          Suchen
        </Button>
      </form>
      <FilterChips<string>
        label="Oder stöbern in"
        value={topicId}
        onChange={(id) => {
          setTopicId(id);
          setInput('');
          setNeedle('');
        }}
        options={TOPICS.map(({ id, label }) => ({ id, label }))}
      />
      {searchQuery.isLoading ? (
        <Skeleton variant="row" count={6} />
      ) : searchQuery.isError ? (
        <ErrorState
          title="Das Senderverzeichnis antwortet nicht"
          message={`Prüfe, ob ${isStandalone() ? 'dieser Rechner' : 'der Server'} ins Internet kommt. Eigene Sender kannst du trotzdem eintragen.`}
          onRetry={() => {
            void searchQuery.refetch();
          }}
        />
      ) : results.length === 0 ? (
        <p className="py-6 text-center text-[15px] text-[var(--st-text-2)]">
          Dazu gibt es keinen Sender, den Sonora abspielen kann.
        </p>
      ) : (
        <ul className="grid gap-x-8 md:grid-cols-2">
          {results.map((entry, index) => {
            const isSaved = saved.some((item) =>
              sameStream(item.streamUrl, entry.streamUrl),
            );
            return (
              <StationRow
                key={entry.stationUuid}
                index={index}
                name={entry.name}
                faviconUrl={entry.faviconUrl}
                hint={[describeStation(entry), describeStreamQuality(entry)]
                  .filter(Boolean)
                  .join(' · ')}
                isLive={false}
                disabled={busyId === entry.stationUuid}
                onPlay={() => {
                  void take(entry, true);
                }}
                trailing={
                  <IconButton
                    label={
                      isSaved
                        ? `${entry.name} ist gespeichert`
                        : `${entry.name} speichern`
                    }
                    disabled={isSaved || busyId === entry.stationUuid}
                    onClick={() => {
                      void take(entry, false);
                    }}
                  >
                    {isSaved ? (
                      <CheckIcon className="h-5 w-5 text-[var(--st-accent)]" />
                    ) : (
                      <PlusIcon className="h-5 w-5" />
                    )}
                  </IconButton>
                }
              />
            );
          })}
        </ul>
      )}
    </section>
  );
}
