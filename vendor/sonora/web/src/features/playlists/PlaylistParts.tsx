import type { Track } from '@sonora/core';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { TrackActionSheet } from '../../components/TrackActionSheet.js';
import {
  Button,
  Cover,
  Input,
  List,
  Sheet,
  TrackRow,
  useToast,
} from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import {
  pickCollageTracks,
  type PlaylistUi,
  savePlaylistWithTracks,
  trackCoverUrl,
} from './playlist-helpers.js';
import { VisibilitySwitch } from './VisibilitySwitch.js';

/** Füllt jede quadratische Fläche mit den Covern der Playlist. */
export function PlaylistCollage({
  name,
  tracks,
  size = '256',
}: {
  name: string;
  tracks: readonly Track[];
  size?: '256' | '512';
}) {
  const picked = pickCollageTracks(tracks);
  const first = picked[0];
  if (picked.length < 4) {
    return (
      <Cover
        title={name}
        src={first ? trackCoverUrl(first, size) : null}
        size="fill"
        className="rounded-none"
      />
    );
  }
  return (
    <span
      data-flight="true"
      data-testid="playlist-collage"
      className="grid h-full w-full grid-cols-2 grid-rows-2 overflow-hidden"
    >
      {picked.map((track) => (
        <img
          key={track.id}
          src={trackCoverUrl(track, '256') ?? ''}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
      ))}
    </span>
  );
}

/** Titelliste mit Aktionsblatt, für Playlists, Mixe und Vorschauen. */
export function PlaylistTrackList({
  label,
  tracks,
  ui,
  badges,
}: {
  label: string;
  tracks: readonly Track[];
  ui: PlaylistUi;
  /** Kleiner Hinweis je Position, z. B. „Entdeckung“. */
  badges?: readonly (string | null)[] | undefined;
}) {
  const player = usePlayer();
  const [actionTrack, setActionTrack] = useState<Track | null>(null);
  const meta = ui.buildMeta(tracks);

  return (
    <>
      <List ariaLabel={label}>
        {tracks.map((track, index) => {
          const badge = badges?.[index];
          return (
            <TrackRow
              key={`${track.id}-${String(index)}`}
              index={index + 1}
              className={index >= 12 ? 'sn-deferred-row' : ''}
              title={track.title}
              artist={meta[track.id]?.artistCredit ?? 'Unbekannter Künstler'}
              album={meta[track.id]?.albumTitle}
              coverSrc={trackCoverUrl(track, '128')}
              durationSeconds={Math.max(1, Math.round(track.durationMs / 1000))}
              badgeSlot={
                badge ? (
                  <span className="shrink-0 rounded-full bg-[var(--st-fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--st-text-2)]">
                    {badge}
                  </span>
                ) : undefined
              }
              isPlaying={player.currentItem?.track.id === track.id}
              isFavorite={ui.favoriteTrackIds.has(track.id)}
              onPlay={() => {
                player.playTrackList([...tracks], index, meta);
              }}
              onToggleFavorite={() => {
                ui.onToggleFavoriteTrack(track.id);
              }}
              onAddToQueue={() => {
                player.enqueue(track, meta[track.id]);
              }}
              onPlayNext={() => {
                player.playNext(track, meta[track.id]);
              }}
              onOpenMenu={() => {
                setActionTrack(track);
              }}
            />
          );
        })}
      </List>
      <TrackActionSheet
        track={actionTrack}
        artistCredit={
          actionTrack ? meta[actionTrack.id]?.artistCredit : undefined
        }
        albumTitle={actionTrack ? meta[actionTrack.id]?.albumTitle : undefined}
        playlists={ui.playlists}
        isFavorite={
          actionTrack ? ui.favoriteTrackIds.has(actionTrack.id) : false
        }
        metaByTrackId={meta}
        onClose={() => {
          setActionTrack(null);
        }}
        onToggleFavorite={ui.onToggleFavoriteTrack}
        onAddTrackToPlaylist={ui.onAddTrackToPlaylist}
        onSelectAlbum={ui.onSelectAlbum}
        onSelectArtist={ui.onSelectArtist}
      />
    </>
  );
}

/** Kopf der Werkzeugseiten: großer Titel, ein Satz dazu. */
export function ToolHeading({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <header>
      <h1 className="st-display text-[32px] font-bold leading-[1.08] sm:text-[44px]">
        {title}
      </h1>
      <p className="mt-2 max-w-[52ch] text-[15px] leading-relaxed text-[var(--st-text-2)]">
        {children}
      </p>
    </header>
  );
}

/** Beschrifteter Schieberegler mit großem Griff. */
export function LabeledSlider({
  label,
  valueText,
  hint,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  valueText: string;
  hint?: string | undefined;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-3 text-[15px]">
        <span className="font-medium">{label}</span>
        <span className="st-tabular text-[var(--st-text-2)]">{valueText}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={valueText}
        onChange={(event) => {
          onChange(Number(event.target.value));
        }}
        className="sn-slider st-tool-slider"
        style={{
          ['--sn-slider-pct' as string]: `${(((value - min) / (max - min)) * 100).toFixed(2)}%`,
        }}
      />
      {hint ? (
        <span className="block text-[13px] text-[var(--st-text-2)]">
          {hint}
        </span>
      ) : null}
    </label>
  );
}

/** Zahlenfeld, das beim Tippen nicht dazwischenfunkt und erst beim Verlassen begrenzt. */
export function NumberField({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string | undefined;
  onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  return (
    <span className="inline-flex items-center gap-2">
      <input
        type="number"
        inputMode="decimal"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          const next = Number(event.target.value);
          if (event.target.value !== '' && next >= min && next <= max) {
            onChange(next);
          }
        }}
        onBlur={() => {
          const next = Number(draft);
          const safe =
            draft === '' || !Number.isFinite(next)
              ? value
              : Math.min(max, Math.max(min, next));
          setDraft(String(safe));
          if (safe !== value) onChange(safe);
        }}
        className="sn-input st-tabular h-11 w-[92px] text-[16px]"
      />
      {suffix ? (
        <span className="text-[14px] text-[var(--st-text-2)]">{suffix}</span>
      ) : null}
    </span>
  );
}

/** Name und Sichtbarkeit abfragen, dann eine fertige Titelauswahl sichern. */
export function SaveTracksSheet({
  open,
  suggestedName,
  description,
  tracks,
  onClose,
  onSaved,
}: {
  open: boolean;
  suggestedName: string;
  description: string;
  tracks: readonly Track[];
  onClose: () => void;
  onSaved: (playlistId: string) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Als Playlist sichern">
      <SaveTracksForm
        suggestedName={suggestedName}
        description={description}
        tracks={tracks}
        onSaved={onSaved}
      />
    </Sheet>
  );
}

function SaveTracksForm({
  suggestedName,
  description,
  tracks,
  onSaved,
}: {
  suggestedName: string;
  description: string;
  tracks: readonly Track[];
  onSaved: (playlistId: string) => void;
}) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState(suggestedName);
  const [isPublic, setIsPublic] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const playlist = await savePlaylistWithTracks({
        name: name.trim() || suggestedName,
        description,
        isPublic,
        tracks,
      });
      await queryClient.invalidateQueries({ queryKey: ['playlists'] });
      onSaved(playlist.id);
    } catch {
      pushToast('Die Playlist konnte nicht gesichert werden', 'danger');
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="space-y-5"
      noValidate
    >
      <Input
        label="Name"
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <VisibilitySwitch checked={isPublic} onChange={setIsPublic} />
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? 'Wird gesichert …' : 'Sichern'}
      </Button>
    </form>
  );
}
