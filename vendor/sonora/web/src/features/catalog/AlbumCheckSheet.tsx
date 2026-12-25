import type { OnlineTrackCandidate, Track } from '@sonora/core';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { bumpCoverCacheVersion, sonoraApi } from '../../client.js';
import { CheckIcon, DiscIcon } from '../../components/StudioIcons.js';
import {
  Button,
  Input,
  Sheet,
  useToast,
} from '../../design-system/components.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import {
  type AlbumChoice,
  isSameAlbum,
  looksMixedUp,
  pickCandidate,
  toChoice,
  toTrackUpdate,
} from './album-check.js';

interface Finding {
  candidates: OnlineTrackCandidate[];
  choice: AlbumChoice | null;
  isSelected: boolean;
}

function countTitles(count: number): string {
  return `${String(count)} Titel`;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/** Hinweis über der Titelliste, wenn das Album zusammengewürfelt aussieht. */
export function AlbumCheckNotice({
  albumTitle,
  tracks,
  onCheck,
}: {
  albumTitle: string;
  tracks: readonly Track[];
  onCheck: () => void;
}) {
  if (!looksMixedUp(albumTitle, tracks)) return null;
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: 0.15 }}
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-[var(--st-fill)] py-3.5 pl-4 pr-3.5"
    >
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-[15px] font-semibold">
          Diese Titel gehören wohl nicht zusammen
        </p>
        <p className="text-[13px] text-[var(--st-text-2)]">
          Sonora kann ihre richtigen Alben suchen.
        </p>
      </div>
      <Button onClick={onCheck}>Prüfen</Button>
    </motion.div>
  );
}

function CoverThumb({ url }: { url: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--st-fill)] text-[var(--st-text-3)]">
      <DiscIcon className="h-5 w-5" />
      {url && failedUrl !== url ? (
        <motion.img
          key={url}
          src={url}
          alt=""
          loading="lazy"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          onError={() => {
            setFailedUrl(url);
          }}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : null}
    </span>
  );
}

/** Andere Funde, eigene Suche oder ein selbst getippter Albumname. */
function ChoiceEditor({
  track,
  finding,
  onFound,
  onChoose,
}: {
  track: Track;
  finding: Finding;
  onFound: (candidates: OnlineTrackCandidate[]) => void;
  onChoose: (choice: AlbumChoice) => void;
}) {
  const { pushToast } = useToast();
  const [query, setQuery] = useState(track.title);
  const [artist, setArtist] = useState('');
  const [ownTitle, setOwnTitle] = useState('');
  const [isSearching, setIsSearching] = useState(false);

  async function search(event: FormEvent) {
    event.preventDefault();
    if (!query.trim()) return;
    setIsSearching(true);
    try {
      const { candidates } = await sonoraApi.searchOnlineMetadata({
        kind: 'track',
        query: query.trim(),
        trackId: track.id,
        ...(artist.trim() ? { artist: artist.trim() } : {}),
        limit: 8,
      });
      const found = candidates.filter((entry) => entry.kind === 'track');
      onFound(found);
      if (found.length === 0) pushToast('Dazu gibt es keinen Treffer', 'info');
    } catch (error) {
      pushToast(messageOf(error, 'Die Suche hat nicht geklappt'), 'danger');
    } finally {
      setIsSearching(false);
    }
  }

  return (
    <div className="space-y-4 pb-4 pl-14 pr-1 pt-1">
      {finding.candidates.length > 0 ? (
        <ul className="-mx-2">
          {finding.candidates.map((candidate, index) => {
            const isChosen =
              finding.choice?.releaseGroupId === candidate.releaseGroupId &&
              finding.choice.albumTitle === candidate.albumTitle;
            return (
              <motion.li
                key={`${candidate.mbid}-${candidate.albumMbid}`}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
              >
                <button
                  type="button"
                  aria-pressed={isChosen}
                  onClick={() => {
                    onChoose(toChoice(candidate));
                  }}
                  className={`st-focus flex min-h-[52px] w-full cursor-pointer items-center gap-3 rounded-xl px-2 text-left hover:bg-[var(--st-fill)] ${isChosen ? 'bg-[var(--st-fill)]' : ''}`}
                >
                  <CoverThumb url={candidate.coverPreviewUrl} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">
                      {candidate.albumTitle}
                    </span>
                    <span className="block truncate text-[13px] text-[var(--st-text-2)]">
                      {[
                        candidate.title,
                        candidate.artistName,
                        candidate.releaseYear,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                  </span>
                  {isChosen ? <CheckIcon className="h-4 w-4 shrink-0" /> : null}
                </button>
              </motion.li>
            );
          })}
        </ul>
      ) : null}
      <form
        onSubmit={(event) => {
          void search(event);
        }}
        className="space-y-2.5"
      >
        <Input
          label="Selbst suchen"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
        <Input
          label="Künstler"
          hideLabel
          placeholder="Anderer Künstler (optional)"
          value={artist}
          onChange={(event) => {
            setArtist(event.target.value);
          }}
        />
        <Button
          type="submit"
          variant="secondary"
          disabled={isSearching || !query.trim()}
        >
          {isSearching ? 'Sucht …' : 'Suchen'}
        </Button>
      </form>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!ownTitle.trim()) return;
          onChoose({
            albumTitle: ownTitle.trim(),
            releaseYear: null,
            trackNumber: null,
            discNumber: null,
            releaseGroupId: null,
            coverUrl: null,
          });
        }}
        className="flex items-end gap-2"
      >
        <Input
          label="Oder Album selbst eintragen"
          wrapperClassName="min-w-0 flex-1"
          placeholder="Name des Albums"
          maxLength={300}
          value={ownTitle}
          onChange={(event) => {
            setOwnTitle(event.target.value);
          }}
        />
        <Button type="submit" variant="secondary" disabled={!ownTitle.trim()}>
          Nehmen
        </Button>
      </form>
    </div>
  );
}

function describeFinding(
  finding: Finding | undefined,
  isSearching: boolean,
  albumTitle: string,
): string {
  if (!finding) return isSearching ? 'Wird gesucht …' : 'Wartet';
  if (!finding.choice) return 'Nichts gefunden. Tippe, um selbst zu suchen.';
  if (isSameAlbum(finding.choice, albumTitle)) return 'Ist hier richtig';
  return [finding.choice.albumTitle, finding.choice.releaseYear]
    .filter(Boolean)
    .join(', ');
}

/**
 * Schlägt für jeden Titel das Album nach, auf dem er wirklich erschienen ist.
 * Geändert wird erst auf Knopfdruck und nur in Sonora, nie an den Dateien.
 */
export function AlbumCheckSheet({
  open,
  albumId,
  albumTitle,
  tracks,
  onClose,
}: {
  open: boolean;
  albumId: string;
  albumTitle: string;
  tracks: readonly Track[];
  onClose: () => void;
}) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [findings, setFindings] = useState<ReadonlyMap<string, Finding>>(
    () => new Map(),
  );
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState<number | null>(null);

  const nextTrack = tracks.find((track) => !findings.has(track.id)) ?? null;
  const checkedCount = tracks.filter((track) => findings.has(track.id)).length;
  const isSaving = savedCount !== null;
  const searchingId =
    open && !searchError && !isSaving ? (nextTrack?.id ?? null) : null;
  const searchingTitle = nextTrack?.title ?? '';

  const updateFinding = (trackId: string, patch: Partial<Finding>) => {
    setFindings((previous) => {
      const next = new Map(previous);
      const current = next.get(trackId) ?? {
        candidates: [],
        choice: null,
        isSelected: false,
      };
      next.set(trackId, { ...current, ...patch });
      return next;
    });
  };

  // Ein Titel nach dem anderen: MusicBrainz erlaubt eine Anfrage pro Sekunde.
  useEffect(() => {
    if (!searchingId) return;
    let isCurrent = true;
    sonoraApi
      .searchOnlineMetadata({
        kind: 'track',
        query: searchingTitle.slice(0, 200),
        trackId: searchingId,
        limit: 8,
      })
      .then(({ candidates }) => {
        if (!isCurrent) return;
        const found = candidates.filter((entry) => entry.kind === 'track');
        const best = pickCandidate(found, albumTitle);
        const choice = best ? toChoice(best) : null;
        updateFinding(searchingId, {
          candidates: found,
          choice,
          isSelected:
            best !== null &&
            best.isConfident &&
            choice !== null &&
            !isSameAlbum(choice, albumTitle),
        });
      })
      .catch((error: unknown) => {
        if (isCurrent) {
          setSearchError(messageOf(error, 'Die Suche hat nicht geklappt'));
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [albumTitle, searchingId, searchingTitle]);

  // Nach dem Schließen soll ein neuer Versuch möglich sein.
  const wasOpenRef = useRef(open);
  useEffect(() => {
    if (open && !wasOpenRef.current) setSearchError(null);
    wasOpenRef.current = open;
  }, [open]);

  const selected = tracks.flatMap((track) => {
    const finding = findings.get(track.id);
    return finding?.isSelected && finding.choice
      ? [{ track, choice: finding.choice }]
      : [];
  });

  /** Das echte Cover ersetzt höchstens das Bild, das ein Titel mitbrachte. */
  async function addCovers(coverByAlbum: ReadonlyMap<string, string>) {
    const trackCovers = new Set(tracks.map((track) => track.coverArtPath));
    for (const [targetId, imageUrl] of coverByAlbum) {
      try {
        const { album } = await sonoraApi.getAlbum(targetId);
        const isOwnCover =
          album.metadataLockedFields?.includes('coverArtPath') ||
          (album.coverArtPath !== null && !trackCovers.has(album.coverArtPath));
        if (isOwnCover) continue;
        await sonoraApi.uploadAlbumArtwork(targetId, { imageUrl });
        bumpCoverCacheVersion(targetId);
      } catch {
        // Nicht jedes Album hat dort ein Cover.
      }
    }
    await queryClient.invalidateQueries({ queryKey: ['catalog'] });
  }

  async function save() {
    const moved = new Set<string>();
    const targets = new Set<string>();
    const coverByAlbum = new Map<string, string>();
    setExpandedId(null);
    setSavedCount(0);
    let failure: unknown = null;
    for (const { track, choice } of selected) {
      try {
        const detail = await sonoraApi.updateTrackMetadata(
          track.id,
          toTrackUpdate(choice),
        );
        moved.add(track.id);
        setSavedCount(moved.size);
        const targetId = detail.track.albumId;
        if (targetId) {
          targets.add(targetId);
          if (choice.coverUrl) {
            coverByAlbum.set(
              targetId,
              choice.coverUrl.replace('/front-250', '/front-500'),
            );
          }
        }
      } catch (error) {
        failure = error;
        break;
      }
    }
    setSavedCount(null);
    if (failure) {
      pushToast(
        messageOf(failure, 'Einige Titel ließen sich nicht einsortieren'),
        'danger',
      );
    } else {
      pushToast(`${countTitles(moved.size)} einsortiert`, 'success');
      onClose();
    }
    const isEmptied = tracks.every((track) => moved.has(track.id));
    if (isEmptied && !targets.has(albumId)) {
      const [onlyTarget] = targets;
      window.location.hash =
        targets.size === 1 && onlyTarget
          ? `#/albums/${encodeURIComponent(onlyTarget)}`
          : '#/albums';
    }
    await queryClient.invalidateQueries({ queryKey: ['catalog'] });
    void addCovers(coverByAlbum);
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Album prüfen"
      subtitle="Sucht Titel und Künstler bei MusicBrainz"
      size="lg"
      footer={
        <div className="px-5 pb-[max(1rem,var(--sn-safe-bottom))] pt-3 sm:px-6">
          <Button
            fullWidth
            disabled={selected.length === 0 || isSaving}
            onClick={() => {
              void save();
            }}
          >
            {isSaving
              ? `${String(savedCount)} von ${String(selected.length)} einsortiert`
              : selected.length === 0
                ? 'Nichts ausgewählt'
                : `${countTitles(selected.length)} einsortieren`}
          </Button>
          <p className="pt-2 text-center text-[13px] text-[var(--st-text-2)]">
            Deine Musikdateien bleiben unverändert.
          </p>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <p role="status" className="text-[14px] text-[var(--st-text-2)]">
            {searchError
              ? searchError
              : nextTrack
                ? `${String(checkedCount)} von ${String(tracks.length)} geprüft`
                : 'Alles geprüft. Tippe auf einen Titel, um ihn zu ändern.'}
          </p>
          <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-[var(--st-fill)]">
            <motion.div
              className="h-full origin-left rounded-full bg-[var(--st-accent)]"
              initial={false}
              animate={{ scaleX: checkedCount / Math.max(1, tracks.length) }}
              transition={SPRING.soft}
            />
          </div>
          {searchError ? (
            <div className="pt-3">
              <Button
                variant="secondary"
                onClick={() => {
                  setSearchError(null);
                }}
              >
                Weiter suchen
              </Button>
            </div>
          ) : null}
        </div>

        <ul>
          {tracks.map((track) => {
            const finding = findings.get(track.id);
            const isExpanded = expandedId === track.id;
            const isMovable =
              finding?.choice != null &&
              !isSameAlbum(finding.choice, albumTitle);
            return (
              <li
                key={track.id}
                className="border-b border-[var(--st-hairline)] last:border-b-0"
              >
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    disabled={!finding || isSaving}
                    onClick={() => {
                      setExpandedId(isExpanded ? null : track.id);
                    }}
                    className="st-focus flex min-h-[60px] min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl text-left disabled:cursor-default"
                  >
                    <CoverThumb url={finding?.choice?.coverUrl ?? null} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">
                        {track.title}
                      </span>
                      <motion.span
                        key={finding ? 'fertig' : 'offen'}
                        initial={{ opacity: 0, y: 5 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={SPRING.soft}
                        className={`block truncate text-[13px] ${isMovable ? 'text-[var(--st-text)]' : 'text-[var(--st-text-2)]'}`}
                      >
                        {describeFinding(
                          finding,
                          searchingId === track.id,
                          albumTitle,
                        )}
                      </motion.span>
                    </span>
                  </button>
                  {isMovable ? (
                    <motion.button
                      type="button"
                      role="checkbox"
                      aria-checked={finding.isSelected}
                      aria-label={`${track.title} einsortieren`}
                      disabled={isSaving}
                      initial={{ opacity: 0, scale: 0.6 }}
                      animate={{ opacity: 1, scale: 1 }}
                      whileTap={{ scale: 0.86 }}
                      transition={SPRING.bouncy}
                      onClick={() => {
                        updateFinding(track.id, {
                          isSelected: !finding.isSelected,
                        });
                      }}
                      className="st-focus flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full"
                    >
                      <span
                        className={`flex h-6 w-6 items-center justify-center rounded-full ${finding.isSelected ? 'bg-[var(--st-text)] text-[var(--st-bg)]' : 'border-2 border-[var(--st-hairline-strong)]'}`}
                      >
                        {finding.isSelected ? (
                          <CheckIcon className="h-3.5 w-3.5" />
                        ) : null}
                      </span>
                    </motion.button>
                  ) : null}
                </div>
                <AnimatePresence initial={false}>
                  {isExpanded && finding ? (
                    <motion.div
                      key="editor"
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, transition: { duration: 0.1 } }}
                      transition={SPRING.soft}
                    >
                      <ChoiceEditor
                        track={track}
                        finding={finding}
                        onFound={(candidates) => {
                          updateFinding(track.id, { candidates });
                        }}
                        onChoose={(choice) => {
                          updateFinding(track.id, {
                            choice,
                            isSelected: !isSameAlbum(choice, albumTitle),
                          });
                          setExpandedId(null);
                        }}
                      />
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet>
  );
}
