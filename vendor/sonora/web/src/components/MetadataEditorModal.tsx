import type {
  Album,
  AlbumReleaseType,
  Artist,
  OnlineAlbumCandidate,
  OnlineArtistCandidate,
  Track,
} from '@sonora/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, useEffect, useState } from 'react';
import { bumpCoverCacheVersion, sonoraApi } from '../client.js';
import {
  Button,
  Disclosure,
  IconButton,
  Input,
  Select,
  Sheet,
  Switch,
  useToast,
} from '../design-system/components.js';
import { LockIcon, ShieldIcon, UnlockIcon } from './StudioIcons.js';

export type MetadataEditorTarget =
  | {
      kind: 'track';
      track: Track;
      artistName?: string | undefined;
      albumTitle?: string | undefined;
      releaseYear?: number | null | undefined;
      genres?: readonly string[] | undefined;
    }
  | {
      kind: 'album';
      album: Album;
    }
  | {
      kind: 'artist';
      artist: Artist;
    };

export interface MetadataEditorModalProps {
  open: boolean;
  target: MetadataEditorTarget | null;
  onClose: () => void;
  onSaved?: (() => void) | undefined;
}

const RELEASE_TYPE_OPTIONS: ReadonlyArray<{
  value: AlbumReleaseType;
  label: string;
}> = [
  { value: 'album', label: 'Album' },
  { value: 'ep', label: 'EP' },
  { value: 'single', label: 'Single' },
  { value: 'live', label: 'Live-Album' },
  { value: 'compilation', label: 'Compilation / Sampler' },
  { value: 'soundtrack', label: 'Soundtrack' },
];

export function MetadataEditorModal({
  open,
  target,
  onClose,
  onSaved,
}: MetadataEditorModalProps) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [isSaving, setIsSaving] = useState(false);
  const [lockedFields, setLockedFields] = useState<Set<string>>(
    () => new Set(),
  );

  // Track fields
  const [trackTitle, setTrackTitle] = useState('');
  const [trackArtistName, setTrackArtistName] = useState('');
  const [trackAlbumTitle, setTrackAlbumTitle] = useState('');
  const [trackNumberStr, setTrackNumberStr] = useState('');
  const [discNumberStr, setDiscNumberStr] = useState('1');
  const [trackYearStr, setTrackYearStr] = useState('');
  const [trackGenresStr, setTrackGenresStr] = useState('');

  // Album fields
  const [albumTitle, setAlbumTitle] = useState('');
  const [albumSortTitle, setAlbumSortTitle] = useState('');
  const [albumYearStr, setAlbumYearStr] = useState('');
  const [albumReleaseType, setAlbumReleaseType] =
    useState<AlbumReleaseType>('album');
  const [albumIsCompilation, setAlbumIsCompilation] = useState(false);

  // Artist fields
  const [artistName, setArtistName] = useState('');
  const [artistSortName, setArtistSortName] = useState('');
  const [artistBio, setArtistBio] = useState('');

  // Custom Artwork & Interactive Online Metadata Search
  const [artworkOpen, setArtworkOpen] = useState(false);
  const [onlineSearchOpen, setOnlineSearchOpen] = useState(false);
  const [artworkUrlInput, setArtworkUrlInput] = useState('');
  const [isUploadingArtwork, setIsUploadingArtwork] = useState(false);
  const [onlineQuery, setOnlineQuery] = useState('');
  const [isSearchingOnline, setIsSearchingOnline] = useState(false);
  const [onlineCandidates, setOnlineCandidates] = useState<
    (OnlineAlbumCandidate | OnlineArtistCandidate)[]
  >([]);

  useEffect(() => {
    if (!target) return;
    setArtworkOpen(false);
    setOnlineSearchOpen(false);
    setArtworkUrlInput('');
    setOnlineCandidates([]);
    if (target.kind === 'track') {
      const { track } = target;
      setTrackTitle(track.title);
      setTrackArtistName(target.artistName ?? '');
      setTrackAlbumTitle(target.albumTitle ?? '');
      setTrackNumberStr(
        track.trackNumber !== null && track.trackNumber !== undefined
          ? String(track.trackNumber)
          : '',
      );
      setDiscNumberStr(String(track.discNumber || 1));
      setTrackYearStr(
        target.releaseYear !== null && target.releaseYear !== undefined
          ? String(target.releaseYear)
          : '',
      );
      setTrackGenresStr((target.genres ?? []).join(', '));
      setLockedFields(new Set(track.metadataLockedFields ?? []));
      setOnlineQuery(target.albumTitle ?? track.title);
    } else if (target.kind === 'album') {
      const { album } = target;
      setAlbumTitle(album.title);
      setAlbumSortTitle(album.sortTitle ?? '');
      setAlbumYearStr(
        album.releaseYear !== null && album.releaseYear !== undefined
          ? String(album.releaseYear)
          : '',
      );
      setAlbumReleaseType(
        album.releaseType ?? (album.isCompilation ? 'compilation' : 'album'),
      );
      setAlbumIsCompilation(album.isCompilation);
      setLockedFields(new Set(album.metadataLockedFields ?? []));
      setOnlineQuery(album.title);
    } else {
      const { artist } = target;
      setArtistName(artist.name);
      setArtistSortName(artist.sortName ?? '');
      setArtistBio(artist.bio ?? '');
      setLockedFields(new Set(artist.metadataLockedFields ?? []));
      setOnlineQuery(artist.name);
    }
  }, [target]);

  if (!open || !target) return null;

  const toggleFieldLock = (field: string) => {
    setLockedFields((prev) => {
      const next = new Set(prev);
      if (next.has(field)) {
        next.delete(field);
      } else {
        next.add(field);
      }
      return next;
    });
  };

  const renderLockButton = (field: string, label: string) => {
    const isLocked = lockedFields.has(field);
    return (
      <IconButton
        variant={isLocked ? 'surface' : 'ghost'}
        active={isLocked}
        label={`Feld ${label} gegen Überschreiben beim Scan ${isLocked ? 'entsperren' : 'sperren'}`}
        onClick={() => {
          toggleFieldLock(field);
        }}
        className="w-8 h-8 shrink-0"
      >
        {isLocked ? (
          <LockIcon className="w-3.5 h-3.5 text-brand" />
        ) : (
          <UnlockIcon className="w-3.5 h-3.5" />
        )}
      </IconButton>
    );
  };

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!target) return;
    setIsSaving(true);
    try {
      const lockedList = Array.from(lockedFields);
      if (target.kind === 'track') {
        const cleanTitle = trackTitle.trim();
        if (!cleanTitle) {
          pushToast('Titel darf nicht leer sein', 'danger');
          setIsSaving(false);
          return;
        }
        const parsedTrackNo =
          trackNumberStr.trim().length > 0 ? Number(trackNumberStr) : null;
        const parsedDiscNo =
          discNumberStr.trim().length > 0 ? Number(discNumberStr) : 1;
        const parsedYear =
          trackYearStr.trim().length > 0 ? Number(trackYearStr) : null;
        const parsedGenres = trackGenresStr
          .split(',')
          .map((g) => g.trim())
          .filter((g) => g.length > 0);

        await sonoraApi.updateTrackMetadata(target.track.id, {
          title: cleanTitle,
          artistName: trackArtistName.trim() || undefined,
          albumTitle: trackAlbumTitle.trim() || undefined,
          trackNumber:
            parsedTrackNo !== null && Number.isFinite(parsedTrackNo)
              ? Math.max(1, Math.round(parsedTrackNo))
              : null,
          discNumber: Number.isFinite(parsedDiscNo)
            ? Math.max(1, Math.round(parsedDiscNo))
            : 1,
          releaseYear:
            parsedYear !== null &&
            Number.isFinite(parsedYear) &&
            parsedYear >= 1800 &&
            parsedYear <= 2100
              ? Math.round(parsedYear)
              : undefined,
          genres: parsedGenres.length > 0 ? parsedGenres : undefined,
          lockedFields: lockedList,
        });
        pushToast(`Metadaten für „${cleanTitle}“ gespeichert`, 'success');
      } else if (target.kind === 'album') {
        const cleanTitle = albumTitle.trim();
        if (!cleanTitle) {
          pushToast('Albumtitel darf nicht leer sein', 'danger');
          setIsSaving(false);
          return;
        }
        const parsedYear =
          albumYearStr.trim().length > 0 ? Number(albumYearStr) : null;

        await sonoraApi.updateAlbumMetadata(target.album.id, {
          title: cleanTitle,
          sortTitle: albumSortTitle.trim() || null,
          releaseYear:
            parsedYear !== null &&
            Number.isFinite(parsedYear) &&
            parsedYear >= 1800 &&
            parsedYear <= 2100
              ? Math.round(parsedYear)
              : null,
          releaseType: albumReleaseType,
          isCompilation:
            albumIsCompilation || albumReleaseType === 'compilation',
          lockedFields: lockedList,
        });
        pushToast(`Album-Metadaten für „${cleanTitle}“ gespeichert`, 'success');
      } else {
        const cleanName = artistName.trim();
        if (!cleanName) {
          pushToast('Künstlername darf nicht leer sein', 'danger');
          setIsSaving(false);
          return;
        }
        await sonoraApi.updateArtistMetadata(target.artist.id, {
          name: cleanName,
          sortName: artistSortName.trim() || null,
          bio: artistBio.trim() || null,
          lockedFields: lockedList,
        });
        pushToast(
          `Künstler-Metadaten für „${cleanName}“ gespeichert`,
          'success',
        );
      }

      await queryClient.invalidateQueries({ queryKey: ['catalog'] });
      onSaved?.();
      onClose();
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Metadaten konnten nicht gespeichert werden',
        'danger',
      );
    } finally {
      setIsSaving(false);
    }
  }

  const modalTitle =
    target.kind === 'track'
      ? `Titel bearbeiten: ${target.track.title}`
      : target.kind === 'album'
        ? `Album bearbeiten: ${target.album.title}`
        : `Künstler bearbeiten: ${target.artist.name}`;

  return (
    <Sheet open={open} onClose={onClose} title={modalTitle}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {target.kind === 'track' ? (
          <div className="space-y-3.5">
            <Input
              label="Titel"
              value={trackTitle}
              onChange={(e) => {
                setTrackTitle(e.target.value);
                setLockedFields((prev) => new Set(prev).add('title'));
              }}
              rightSlot={renderLockButton('title', 'Titel')}
            />
            <Input
              label="Künstler"
              value={trackArtistName}
              placeholder="Hauptkünstler"
              onChange={(e) => {
                setTrackArtistName(e.target.value);
                setLockedFields((prev) => new Set(prev).add('artistName'));
              }}
              rightSlot={renderLockButton('artistName', 'Künstler')}
            />
            <Input
              label="Album"
              value={trackAlbumTitle}
              placeholder="Albumtitel"
              onChange={(e) => {
                setTrackAlbumTitle(e.target.value);
                setLockedFields((prev) => new Set(prev).add('albumTitle'));
              }}
              rightSlot={renderLockButton('albumTitle', 'Album')}
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label="Titelnummer"
                type="number"
                min={1}
                max={9999}
                value={trackNumberStr}
                onChange={(e) => {
                  setTrackNumberStr(e.target.value);
                  setLockedFields((prev) => new Set(prev).add('trackNumber'));
                }}
                rightSlot={renderLockButton('trackNumber', 'Titelnummer')}
              />
              <Input
                label="CD / Disc"
                type="number"
                min={1}
                max={999}
                value={discNumberStr}
                onChange={(e) => {
                  setDiscNumberStr(e.target.value);
                  setLockedFields((prev) => new Set(prev).add('discNumber'));
                }}
                rightSlot={renderLockButton('discNumber', 'CD-Nummer')}
              />
              <Input
                label="Erscheinungsjahr"
                type="number"
                min={1800}
                max={2100}
                placeholder="z. B. 2026"
                value={trackYearStr}
                onChange={(e) => {
                  setTrackYearStr(e.target.value);
                  setLockedFields((prev) => new Set(prev).add('releaseYear'));
                }}
                rightSlot={renderLockButton('releaseYear', 'Jahr')}
              />
            </div>
            <Input
              label="Genres (kommagetrennt)"
              placeholder="z. B. Electronic, Ambient, Synthwave"
              value={trackGenresStr}
              onChange={(e) => {
                setTrackGenresStr(e.target.value);
                setLockedFields((prev) => new Set(prev).add('genres'));
              }}
              rightSlot={renderLockButton('genres', 'Genres')}
            />
          </div>
        ) : target.kind === 'album' ? (
          <div className="space-y-3.5">
            <Input
              label="Albumtitel"
              value={albumTitle}
              onChange={(e) => {
                setAlbumTitle(e.target.value);
                setLockedFields((prev) => new Set(prev).add('title'));
              }}
              rightSlot={renderLockButton('title', 'Albumtitel')}
            />
            <Input
              label="Sortiertitel (optional)"
              placeholder="Für alphabetische Sortierung"
              value={albumSortTitle}
              onChange={(e) => {
                setAlbumSortTitle(e.target.value);
                setLockedFields((prev) => new Set(prev).add('sortTitle'));
              }}
              rightSlot={renderLockButton('sortTitle', 'Sortiertitel')}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Erscheinungsjahr"
                type="number"
                min={1800}
                max={2100}
                placeholder="z. B. 2026"
                value={albumYearStr}
                onChange={(e) => {
                  setAlbumYearStr(e.target.value);
                  setLockedFields((prev) => new Set(prev).add('releaseYear'));
                }}
                rightSlot={renderLockButton('releaseYear', 'Erscheinungsjahr')}
              />
              <Select
                label="Veröffentlichungstyp"
                value={albumReleaseType}
                onChange={(next: AlbumReleaseType) => {
                  setAlbumReleaseType(next);
                  setLockedFields((prev) => new Set(prev).add('releaseType'));
                }}
                rightSlot={renderLockButton(
                  'releaseType',
                  'Veröffentlichungstyp',
                )}
                options={RELEASE_TYPE_OPTIONS}
              />
            </div>
            <div className="sn-settings-group">
              <div className="sn-settings-row">
                <Switch
                  checked={albumIsCompilation}
                  onChange={(checked) => {
                    setAlbumIsCompilation(checked);
                    setLockedFields((prev) =>
                      new Set(prev).add('isCompilation'),
                    );
                  }}
                  label="Sampler / Compilation verschiedener Künstler"
                  description="Gruppiert Titel unter einem gemeinsamen Sampler-Album"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            <Input
              label="Künstlername"
              value={artistName}
              onChange={(e) => {
                setArtistName(e.target.value);
                setLockedFields((prev) => new Set(prev).add('name'));
              }}
              rightSlot={renderLockButton('name', 'Künstlername')}
            />
            <Input
              label="Sortiername (optional)"
              placeholder="z. B. Nachname, Vorname"
              value={artistSortName}
              onChange={(e) => {
                setArtistSortName(e.target.value);
                setLockedFields((prev) => new Set(prev).add('sortName'));
              }}
              rightSlot={renderLockButton('sortName', 'Sortiername')}
            />
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="sn-artist-bio-input"
                  className="sn-text-secondary text-sm font-medium"
                >
                  Biografie &amp; Beschreibung
                </label>
                {renderLockButton('bio', 'Biografie')}
              </div>
              <textarea
                id="sn-artist-bio-input"
                rows={4}
                placeholder="Hintergrund, Stil und Diskografie-Notizen zum Künstler…"
                value={artistBio}
                onChange={(e) => {
                  setArtistBio(e.target.value);
                  setLockedFields((prev) => new Set(prev).add('bio'));
                }}
                className="sn-input min-h-24 py-2.5"
              />
            </div>
          </div>
        )}

        {/* Custom Cover / Artist Portrait Upload (Album & Artist) */}
        {(target.kind === 'album' || target.kind === 'artist') && (
          <Disclosure
            title={
              target.kind === 'album'
                ? 'Eigenes Album-Cover'
                : 'Eigenes Künstlerfoto'
            }
            summary="JPEG/PNG/WebP oder Bild-URL · Wird automatisch gesperrt"
            open={artworkOpen}
            onOpenChange={setArtworkOpen}
          >
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <label className="sn-btn sn-btn-secondary text-xs cursor-pointer">
                  <span>
                    {isUploadingArtwork ? 'Lade hoch…' : 'Bilddatei wählen'}
                  </span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={isUploadingArtwork}
                    className="sr-only"
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > 8 * 1024 * 1024) {
                        pushToast('Bild darf maximal 8 MB groß sein', 'danger');
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () => {
                        const dataUrl =
                          typeof reader.result === 'string'
                            ? reader.result
                            : null;
                        if (!dataUrl) return;
                        setIsUploadingArtwork(true);
                        const req =
                          target.kind === 'album'
                            ? sonoraApi.uploadAlbumArtwork(target.album.id, {
                                imageDataUrl: dataUrl,
                              })
                            : sonoraApi.uploadArtistArtwork(target.artist.id, {
                                imageDataUrl: dataUrl,
                              });
                        void req
                          .then(() => {
                            bumpCoverCacheVersion(
                              target.kind === 'album'
                                ? target.album.id
                                : target.artist.id,
                            );
                            setLockedFields((prev) =>
                              new Set(prev).add(
                                target.kind === 'album'
                                  ? 'coverArtPath'
                                  : 'imagePath',
                              ),
                            );
                            void queryClient.invalidateQueries({
                              queryKey: ['catalog'],
                            });
                            pushToast(
                              'Bild gespeichert und gegen Überschreiben gesperrt',
                              'success',
                            );
                            onSaved?.();
                          })
                          .catch((err: unknown) => {
                            pushToast(
                              err instanceof Error
                                ? err.message
                                : 'Bild-Upload fehlgeschlagen',
                              'danger',
                            );
                          })
                          .finally(() => {
                            setIsUploadingArtwork(false);
                          });
                      };
                      reader.readAsDataURL(file);
                    }}
                  />
                </label>
                <div className="flex flex-1 min-w-[180px] gap-1.5">
                  <input
                    type="url"
                    value={artworkUrlInput}
                    onChange={(e) => setArtworkUrlInput(e.target.value)}
                    placeholder="https://… Bild-URL einfügen"
                    className="sn-input flex-1 text-base sm:text-xs"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={isUploadingArtwork || !artworkUrlInput.trim()}
                    onClick={() => {
                      const url = artworkUrlInput.trim();
                      if (!url) return;
                      setIsUploadingArtwork(true);
                      const req =
                        target.kind === 'album'
                          ? sonoraApi.uploadAlbumArtwork(target.album.id, {
                              imageUrl: url,
                            })
                          : sonoraApi.uploadArtistArtwork(target.artist.id, {
                              imageUrl: url,
                            });
                      void req
                        .then(() => {
                          bumpCoverCacheVersion(
                            target.kind === 'album'
                              ? target.album.id
                              : target.artist.id,
                          );
                          setArtworkUrlInput('');
                          setLockedFields((prev) =>
                            new Set(prev).add(
                              target.kind === 'album'
                                ? 'coverArtPath'
                                : 'imagePath',
                            ),
                          );
                          void queryClient.invalidateQueries({
                            queryKey: ['catalog'],
                          });
                          pushToast('Bild von URL übernommen', 'success');
                          onSaved?.();
                        })
                        .catch((err: unknown) => {
                          pushToast(
                            err instanceof Error
                              ? err.message
                              : 'Bild konnte nicht geladen werden',
                            'danger',
                          );
                        })
                        .finally(() => {
                          setIsUploadingArtwork(false);
                        });
                    }}
                  >
                    Übernehmen
                  </Button>
                </div>
              </div>
            </div>
          </Disclosure>
        )}

        {/* Interactive Online Metadata Search (MusicBrainz + Cover Art Archive) */}
        <Disclosure
          title="Metadaten online suchen (MusicBrainz)"
          summary={
            onlineCandidates.length > 0
              ? `${String(onlineCandidates.length)} Treffer`
              : 'MusicBrainz & Cover Art Archive'
          }
          open={onlineSearchOpen}
          onOpenChange={setOnlineSearchOpen}
        >
          <div className="space-y-2.5">
            <div className="flex gap-2">
              <input
                type="text"
                value={onlineQuery}
                onChange={(e) => setOnlineQuery(e.target.value)}
                placeholder={
                  target.kind === 'artist'
                    ? 'Künstlername suchen…'
                    : 'Albumtitel suchen…'
                }
                className="sn-input flex-1 text-base sm:text-xs"
              />
              <Button
                type="button"
                variant="secondary"
                disabled={isSearchingOnline || !onlineQuery.trim()}
                onClick={() => {
                  setIsSearchingOnline(true);
                  void sonoraApi
                    .searchOnlineMetadata({
                      kind: target.kind === 'artist' ? 'artist' : 'album',
                      query: onlineQuery.trim(),
                      limit: 6,
                    })
                    .then((res) => {
                      setOnlineCandidates(
                        res.candidates.filter((cand) => cand.kind !== 'track'),
                      );
                      if (res.candidates.length === 0) {
                        pushToast(
                          'Keine Treffer auf MusicBrainz gefunden',
                          'info',
                        );
                      }
                    })
                    .catch((err: unknown) => {
                      pushToast(
                        err instanceof Error
                          ? err.message
                          : 'Online-Suche fehlgeschlagen',
                        'danger',
                      );
                    })
                    .finally(() => {
                      setIsSearchingOnline(false);
                    });
                }}
              >
                {isSearchingOnline ? 'Suche…' : 'Online suchen'}
              </Button>
            </div>

            {onlineCandidates.length > 0 && (
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {onlineCandidates.map((cand) =>
                  cand.kind === 'album' ? (
                    <div
                      key={cand.mbid}
                      className="flex items-center justify-between gap-2.5 rounded-xl border border-[var(--sn-border-subtle)] p-2 bg-[var(--sn-bg-canvas)]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {cand.coverPreviewUrl && (
                          <img
                            src={cand.coverPreviewUrl}
                            alt=""
                            className="w-10 h-10 rounded-lg object-cover shrink-0 bg-[var(--sn-bg-surface)]"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate text-[var(--sn-text-primary)]">
                            {cand.title}
                          </p>
                          <p className="text-[11px] truncate text-[var(--sn-text-muted)]">
                            {[
                              cand.artistName,
                              cand.releaseYear
                                ? String(cand.releaseYear)
                                : null,
                              cand.country,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            if (target.kind === 'album') {
                              setAlbumTitle(cand.title);
                              if (cand.releaseYear) {
                                setAlbumYearStr(String(cand.releaseYear));
                              }
                              if (cand.releaseType) {
                                setAlbumReleaseType(cand.releaseType);
                              }
                              setLockedFields((prev) => {
                                const next = new Set(prev);
                                next.add('title');
                                if (cand.releaseYear) next.add('releaseYear');
                                if (cand.releaseType) next.add('releaseType');
                                return next;
                              });
                            } else if (target.kind === 'track') {
                              setTrackAlbumTitle(cand.title);
                              if (cand.artistName) {
                                setTrackArtistName(cand.artistName);
                              }
                              if (cand.releaseYear) {
                                setTrackYearStr(String(cand.releaseYear));
                              }
                            }
                            pushToast(
                              'Felder übernommen — jetzt „Metadaten speichern“ klicken',
                              'success',
                            );
                          }}
                        >
                          Daten
                        </Button>
                        {target.kind === 'album' && cand.coverPreviewUrl && (
                          <Button
                            type="button"
                            variant="primary"
                            disabled={isUploadingArtwork}
                            onClick={() => {
                              if (!cand.coverPreviewUrl) return;
                              setIsUploadingArtwork(true);
                              void sonoraApi
                                .uploadAlbumArtwork(target.album.id, {
                                  imageUrl: cand.coverPreviewUrl.replace(
                                    '/front-250',
                                    '/front-500',
                                  ),
                                })
                                .then(() => {
                                  bumpCoverCacheVersion(target.album.id);
                                  setLockedFields((prev) =>
                                    new Set(prev).add('coverArtPath'),
                                  );
                                  void queryClient.invalidateQueries({
                                    queryKey: ['catalog'],
                                  });
                                  pushToast(
                                    'Cover aus Cover Art Archive übernommen',
                                    'success',
                                  );
                                  onSaved?.();
                                })
                                .catch(() => {
                                  pushToast(
                                    'Für dieses Release liegt kein Cover im Cover Art Archive vor',
                                    'danger',
                                  );
                                })
                                .finally(() => {
                                  setIsUploadingArtwork(false);
                                });
                            }}
                          >
                            Cover
                          </Button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div
                      key={cand.mbid}
                      className="flex items-center justify-between gap-2.5 rounded-xl border border-[var(--sn-border-subtle)] p-2 bg-[var(--sn-bg-canvas)]"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate text-[var(--sn-text-primary)]">
                          {cand.name}
                        </p>
                        <p className="text-[11px] truncate text-[var(--sn-text-muted)]">
                          {[cand.disambiguation, cand.country]
                            .filter(Boolean)
                            .join(' · ') || 'MusicBrainz Künstler'}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setArtistName(cand.name);
                          if (cand.sortName) setArtistSortName(cand.sortName);
                          if (cand.bio) setArtistBio(cand.bio);
                          setLockedFields((prev) => {
                            const next = new Set(prev);
                            next.add('name');
                            if (cand.sortName) next.add('sortName');
                            if (cand.bio) next.add('bio');
                            return next;
                          });
                          pushToast(
                            'Künstlerdaten übernommen — jetzt „Metadaten speichern“ klicken',
                            'success',
                          );
                        }}
                      >
                        Übernehmen
                      </Button>
                    </div>
                  ),
                )}
              </div>
            )}
          </div>
        </Disclosure>

        <p className="flex items-center gap-2 text-xs text-studio-muted pt-1">
          <ShieldIcon className="w-4 h-4 text-[var(--sn-success)] shrink-0" />
          <span>
            :ro-sicher — Änderungen bleiben nur in der Sonora-Datenbank.
          </span>
        </p>

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-[var(--sn-border-subtle)]">
          <Button variant="secondary" disabled={isSaving} onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" variant="primary" disabled={isSaving}>
            {isSaving ? 'Speichere…' : 'Metadaten speichern'}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
