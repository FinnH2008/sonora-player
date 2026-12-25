import {
  type Album,
  type Artist,
  BUILT_IN_AUDIO_PRESETS,
  type Track,
} from '@sonora/core';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { SheetShell } from '../../design-system/Sheet.js';
import type { StudioNavSection } from '../../App.js';
import { sonoraApi } from '../../client.js';
import {
  CloseIcon,
  FolderIcon,
  HeadphonesIcon,
  KeyboardIcon,
  MoonIcon,
  MusicNoteIcon,
  PlayIcon,
  QrCodeIcon,
  SearchIcon,
  SettingsIcon,
  SlidersIcon,
  SparklesIcon,
  UsersIcon,
  WaveIcon,
} from '../../components/StudioIcons.js';
import { Cover } from '../../design-system/components.js';
import {
  formatDurationSeconds,
  type ThemeMode,
} from '../../design-system/theme.js';
import { useUpnpCast } from '../remote/UpnpCastContext.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { getLocalizedAudioPresetMeta } from '../../utils/i18n.js';

export type CommandPaletteCategory =
  'party' | 'action' | 'nav' | 'preset' | 'track' | 'album' | 'artist';

export interface CommandPaletteItem {
  id: string;
  category: CommandPaletteCategory;
  categoryLabel: string;
  label: string;
  subtitle?: string | undefined;
  keywords?: string | undefined;
  badge?: string | undefined;
  coverSrc?: string | null | undefined;
  onSelect: () => void;
}

/**
 * Extracts a Party invite code when the user types/pastes `?party=CODE`,
 * `party:CODE`, or a standalone 6–12 character alphanumeric invite code.
 */
export function parsePartyCodeCandidate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const queryMatch = /(?:^|[?&/])party=([A-Za-z0-9]{4,16})(?:[&#\s]|$)/i.exec(
    trimmed,
  );
  if (queryMatch?.[1]) {
    return queryMatch[1].toUpperCase();
  }

  const prefixMatch = /^party:\s*([A-Za-z0-9]{4,16})$/i.exec(trimmed);
  if (prefixMatch?.[1]) {
    return prefixMatch[1].toUpperCase();
  }

  if (/^[A-Za-z0-9]{6,12}$/.test(trimmed)) {
    const hasDigit = /\d/.test(trimmed);
    const isAllUppercase =
      trimmed === trimmed.toUpperCase() && /[A-Z]/.test(trimmed);
    if (hasDigit || isAllUppercase) {
      return trimmed.toUpperCase();
    }
  }

  return null;
}

/**
 * Filters and scores command palette items across label, subtitle, and keywords.
 */
export function filterCommandPaletteItems<
  T extends {
    label: string;
    subtitle?: string | undefined;
    keywords?: string | undefined;
  },
>(items: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [...items];
  }
  const terms = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: T; score: number }> = [];

  for (const item of items) {
    const labelLower = item.label.toLowerCase();
    const subtitleLower = (item.subtitle ?? '').toLowerCase();
    const keywordsLower = (item.keywords ?? '').toLowerCase();
    const haystack = `${labelLower} ${subtitleLower} ${keywordsLower}`;

    if (!terms.every((term) => haystack.includes(term))) {
      continue;
    }

    let score = 3;
    if (labelLower.startsWith(q)) score = 0;
    else if (labelLower.includes(q)) score = 1;
    else if (subtitleLower.includes(q)) score = 2;

    scored.push({ item, score });
  }

  scored.sort((a, b) => a.score - b.score);
  return scored.map((entry) => entry.item);
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  brandName: string;
  libraryId?: string | undefined;
  isAdmin: boolean;
  theme: ThemeMode;
  localTracks: readonly Track[];
  localAlbums: readonly Album[];
  localArtists: readonly Artist[];
  metaByTrackId: Record<string, { artistCredit?: string; albumTitle?: string }>;
  onNavigate: (nav: StudioNavSection) => void;
  onSelectAlbum: (albumId: string) => void;
  onSelectArtist: (artistId: string) => void;
  onJoinPartyCode: (code: string) => void;
  onToggleTheme: () => void;
  onOpenShortcutsHelp: () => void;
}

export function CommandPalette({
  open,
  onClose,
  brandName,
  libraryId,
  isAdmin,
  theme,
  localTracks,
  localAlbums,
  localArtists,
  metaByTrackId,
  onNavigate,
  onSelectAlbum,
  onSelectArtist,
  onJoinPartyCode,
  onToggleTheme,
  onOpenShortcutsHelp,
}: CommandPaletteProps) {
  const player = usePlayer();
  const { openCastDrawer } = useUpnpCast();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [remoteResult, setRemoteResult] = useState<{
    tracks: Track[];
    albums: Album[];
    artists: Artist[];
  } | null>(null);
  const [isSearchingRemote, setIsSearchingRemote] = useState(false);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setDebouncedQuery('');
      setRemoteResult(null);
      setActiveIndex(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2 || parsePartyCodeCandidate(trimmed) !== null) {
      setDebouncedQuery('');
      setRemoteResult(null);
      setIsSearchingRemote(false);
      return;
    }

    setIsSearchingRemote(true);
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 160);
    return () => {
      window.clearTimeout(timer);
    };
  }, [open, query]);

  useEffect(() => {
    if (!open || debouncedQuery.length < 2) return;
    let cancelled = false;
    void sonoraApi
      .search(debouncedQuery, 8, libraryId)
      .then((res) => {
        if (!cancelled) {
          setRemoteResult({
            tracks: res.tracks,
            albums: res.albums,
            artists: res.artists,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRemoteResult(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsSearchingRemote(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, libraryId, open]);

  const items = useMemo<CommandPaletteItem[]>(() => {
    if (!open) return [];
    const trimmed = query.trim();
    const partyCode = parsePartyCodeCandidate(trimmed);
    const result: CommandPaletteItem[] = [];

    if (partyCode) {
      result.push({
        id: `party-join-${partyCode}`,
        category: 'party',
        categoryLabel: 'Party-Beitritt',
        label: `Party mit Code „${partyCode}“ beitreten`,
        subtitle: 'Direkt in die mobile Party-Gastansicht wechseln',
        badge: 'QR / Code',
        onSelect: () => {
          onClose();
          onJoinPartyCode(partyCode);
        },
      });
    }

    const staticNavActions: CommandPaletteItem[] = [
      {
        id: 'nav-overview',
        category: 'nav',
        categoryLabel: 'Bereich',
        label: 'Startseite',
        subtitle: `${brandName} Übersicht & Empfehlungen`,
        keywords: 'home start discover entdecken',
        onSelect: () => {
          onNavigate('overview');
          onClose();
        },
      },
      {
        id: 'nav-albums',
        category: 'nav',
        categoryLabel: 'Bereich',
        label: 'Alben',
        subtitle: 'Alle Alben und Cover-Ansicht',
        keywords: 'medien alben releases',
        onSelect: () => {
          onNavigate('albums');
          onClose();
        },
      },
      {
        id: 'nav-artists',
        category: 'nav',
        categoryLabel: 'Bereich',
        label: 'Künstler',
        subtitle: 'Diskografien & Interpreten',
        keywords: 'interpreten artists bands',
        onSelect: () => {
          onNavigate('artists');
          onClose();
        },
      },
      {
        id: 'nav-collections',
        category: 'nav',
        categoryLabel: 'Bereich',
        label: 'Sammlungen',
        subtitle: 'Kuratierte Alben-, Künstler- & Titel-Kollektionen',
        keywords: 'sammlungen collections kollektionen boxsets',
        onSelect: () => {
          onNavigate('collections');
          onClose();
        },
      },
      {
        id: 'nav-folders',
        category: 'nav',
        categoryLabel: 'Bereich',
        label: 'Ordnerbrowser',
        subtitle: 'Dateisystem & gemountete Volumes durchsuchen',
        keywords: 'folders verzeichnis volume',
        onSelect: () => {
          onNavigate('folders');
          onClose();
        },
      },
      {
        id: 'nav-favorites',
        category: 'nav',
        categoryLabel: 'Bereich',
        label: 'Titel & Favoriten',
        subtitle: 'Alle Titel und gespeicherte Lieblingssongs',
        keywords: 'songs tracks favoriten',
        onSelect: () => {
          onNavigate('favorites');
          onClose();
        },
      },
      {
        id: 'nav-playlists',
        category: 'nav',
        categoryLabel: 'Bereich',
        label: 'Playlists',
        subtitle: 'Eigene, automatische und gemischte',
        keywords: 'playlists smart mix dj',
        onSelect: () => {
          onNavigate('playlists');
          onClose();
        },
      },
      {
        id: 'nav-history',
        category: 'nav',
        categoryLabel: 'Bereich',
        label: 'Hörverlauf & Rückblick',
        subtitle: '24h-Aktivität, Jahresrückblick & Scrobbling',
        keywords: 'verlauf statistik heatmap listenbrainz',
        onSelect: () => {
          onNavigate('history');
          onClose();
        },
      },
      {
        id: 'nav-jam',
        category: 'nav',
        categoryLabel: 'Live',
        label: 'Party & Remote',
        subtitle: 'QR-Gästeliste, Wünsche, Session & Studio-Fernbedienung',
        keywords: 'party jam qr gäste remote steuerung deck',
        onSelect: () => {
          onNavigate('jam');
          onClose();
        },
      },
      {
        id: 'nav-alarm',
        category: 'nav',
        categoryLabel: 'Live',
        label: 'Wecker',
        subtitle: 'Mit Musik aus dem Lautsprecher aufwachen',
        keywords: 'wecker alarm aufwachen aufstehen morgen schlummern snooze',
        onSelect: () => {
          onNavigate('alarm');
          onClose();
        },
      },
      {
        id: 'nav-speakers',
        category: 'nav',
        categoryLabel: 'Live',
        label: 'Lautsprecher wählen',
        subtitle: 'Musik auf Lautsprecher und Receiver im Haus schicken',
        keywords: 'upnp dlna remote fernbedienung lautsprecher receiver cast',
        onSelect: () => {
          openCastDrawer();
          onClose();
        },
      },
      {
        id: 'nav-search',
        category: 'nav',
        categoryLabel: 'Bereich',
        label: 'Katalogsuche öffnen',
        subtitle: 'Vollansicht für Titel-, Album- und Künstlersuche',
        keywords: 'search suche filter',
        onSelect: () => {
          onNavigate('search');
          onClose();
        },
      },
      {
        id: 'nav-radio',
        category: 'nav',
        categoryLabel: 'Entdecken',
        label: 'Internet-Radio',
        subtitle: 'Live-Sender, Radio Browser & UPnP-Radio-Kategorie',
        keywords: 'radio internet webradio live flac upnp dlna sender',
        onSelect: () => {
          onNavigate('radio');
          onClose();
        },
      },
      {
        id: 'nav-account',
        category: 'nav',
        categoryLabel: 'Konto',
        label: 'Konto & API-Schlüssel',
        subtitle: 'Subsonic-Zugang & Sitzungssicherheit',
        keywords: 'konto profil api subsonic schlüssel',
        onSelect: () => {
          onNavigate('account');
          onClose();
        },
      },
    ];

    if (isAdmin) {
      staticNavActions.push({
        id: 'nav-admin',
        category: 'nav',
        categoryLabel: 'System',
        label: 'Verwaltung',
        subtitle: 'Mediatheken, Scanner, Audioanalyse & Einstellungen',
        keywords: 'admin server einstellungen scan volume',
        onSelect: () => {
          onNavigate('admin');
          onClose();
        },
      });
    }

    const quickActions: CommandPaletteItem[] = [];
    if (player.activeRadioStation || player.currentItem) {
      const playingLabel =
        player.activeRadioStation?.name ?? player.currentItem?.track.title;
      quickActions.push({
        id: 'action-play-pause',
        category: 'action',
        categoryLabel: 'Aktion',
        label: player.isPlaying ? 'Wiedergabe pausieren' : 'Wiedergabe starten',
        subtitle: playingLabel,
        keywords: 'play pause wiedergabe stop radio',
        badge: 'Leertaste',
        onSelect: () => {
          player.togglePlayPause();
          onClose();
        },
      });
    }
    if (player.currentItem && !player.activeRadioStation) {
      quickActions.push({
        id: 'action-fullscreen',
        category: 'action',
        categoryLabel: 'Aktion',
        label: 'Vollbildplayer öffnen',
        subtitle: 'Cover, Plattenspieler, Live-Spektrum & Lyrics',
        keywords: 'vollbild player plattenspieler vinyl spektrum lyrics',
        onSelect: () => {
          player.setPlayerSheetOpen(true);
          onClose();
        },
      });
    }

    quickActions.push(
      {
        id: 'action-signal-path',
        category: 'action',
        categoryLabel: 'Aktion',
        label: 'Signalweg, Qualität & Schlaf-Timer öffnen',
        subtitle: 'Lossless/Opus, Audio-DNA, Crossfade & Schlaf-Timer',
        keywords: 'signalpfad lossless opus mp3 crossfade schlaf timer bpm',
        onSelect: () => {
          player.setSignalPathOpen(true);
          onClose();
        },
      },
      {
        id: 'action-bypass',
        category: 'action',
        categoryLabel: 'Aktion',
        label: player.isEffectBypassed
          ? 'Klang-Effekte wieder aktivieren (A/B)'
          : 'Klang-Effekte vorübergehend umgehen (A/B-Vergleich)',
        subtitle: `Aktuell: ${
          getLocalizedAudioPresetMeta(player.activePreset.presetId).name
        }`,
        keywords: 'eq dsp bypass effekt vergleich direkt',
        onSelect: () => {
          player.toggleEffectBypass();
          onClose();
        },
      },
      {
        id: 'action-theme',
        category: 'action',
        categoryLabel: 'Aktion',
        label:
          theme === 'dark'
            ? 'Helles Design verwenden'
            : 'Dunkles Design verwenden',
        subtitle: 'Darstellung & Kontrast anpassen',
        keywords: 'theme dark light hell dunkel design',
        onSelect: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: 'action-shortcuts',
        category: 'action',
        categoryLabel: 'Hilfe',
        label: 'Tastenkürzel anzeigen',
        subtitle: 'Alle verfügbaren Tastenkürzel im Studio',
        keywords: 'shortcuts tastatur hilfe hotkeys tastenkürzel',
        badge: '?',
        onSelect: () => {
          onClose();
          onOpenShortcutsHelp();
        },
      },
    );

    const presetItems: CommandPaletteItem[] = BUILT_IN_AUDIO_PRESETS.map(
      (entry) => {
        const localized = getLocalizedAudioPresetMeta(entry.presetId);
        const isCurrent =
          player.activePreset.presetId === entry.presetId &&
          !player.activeCustomPresetId;
        return {
          id: `preset-${entry.presetId}`,
          category: 'preset',
          categoryLabel: 'Klangprofil',
          label: `Klang: ${localized.name}`,
          subtitle: localized.subtitle,
          keywords: `eq dsp preset ${entry.presetId} ${localized.description}`,
          badge: isCurrent ? 'Aktiv' : localized.badge,
          onSelect: () => {
            player.selectBuiltInPreset(entry.presetId);
            onClose();
          },
        };
      },
    );

    const filteredStatic = filterCommandPaletteItems(
      [
        ...quickActions.filter(
          ({ id }) => !player.speaker || id !== 'action-bypass',
        ),
        ...staticNavActions,
        ...(player.speaker ? [] : presetItems),
      ],
      trimmed,
    );

    // Merge remote catalog search + local catalog matches when user types >= 2 chars
    const catalogItems: CommandPaletteItem[] = [];
    if (trimmed.length >= 2 && !partyCode) {
      const qLower = trimmed.toLowerCase();
      const matchedArtists = (
        remoteResult?.artists ??
        localArtists.filter((a) => a.name.toLowerCase().includes(qLower))
      ).slice(0, 4);
      const matchedAlbums = (
        remoteResult?.albums ??
        localAlbums.filter((a) => a.title.toLowerCase().includes(qLower))
      ).slice(0, 5);
      const matchedTracks = (
        remoteResult?.tracks ??
        localTracks.filter((t) => {
          const meta = metaByTrackId[t.id];
          return (
            t.title.toLowerCase().includes(qLower) ||
            (meta?.artistCredit ?? '').toLowerCase().includes(qLower)
          );
        })
      ).slice(0, 6);

      for (const track of matchedTracks) {
        const meta = metaByTrackId[track.id];
        catalogItems.push({
          id: `track-${track.id}`,
          category: 'track',
          categoryLabel: 'Titel',
          label: track.title,
          subtitle: `${meta?.artistCredit ?? 'Unbekannter Künstler'} · ${formatDurationSeconds(
            Math.round(track.durationMs / 1000),
          )}`,
          coverSrc: track.coverArtPath
            ? sonoraApi.getCoverUrl(track.id, '128')
            : null,
          badge: 'Abspielen',
          onSelect: () => {
            player.playTrack(track, meta);
            onClose();
          },
        });
      }

      for (const album of matchedAlbums) {
        catalogItems.push({
          id: `album-${album.id}`,
          category: 'album',
          categoryLabel: 'Album',
          label: album.title,
          subtitle: album.releaseYear
            ? `Erschienen ${String(album.releaseYear)}`
            : 'Album öffnen',
          badge: 'Album',
          onSelect: () => {
            onSelectAlbum(album.id);
            onClose();
          },
        });
      }

      for (const artist of matchedArtists) {
        catalogItems.push({
          id: `artist-${artist.id}`,
          category: 'artist',
          categoryLabel: 'Künstler',
          label: artist.name,
          subtitle: 'Künstlerseite öffnen',
          badge: 'Künstler',
          onSelect: () => {
            onSelectArtist(artist.id);
            onClose();
          },
        });
      }
    }

    if (trimmed.length === 0) {
      return [...result, ...quickActions, ...staticNavActions.slice(0, 8)];
    }

    return [...result, ...catalogItems, ...filteredStatic].slice(0, 18);
  }, [
    brandName,
    isAdmin,
    localAlbums,
    localArtists,
    localTracks,
    metaByTrackId,
    onClose,
    onJoinPartyCode,
    onNavigate,
    onOpenShortcutsHelp,
    onSelectAlbum,
    onSelectArtist,
    onToggleTheme,
    open,
    player,
    query,
    remoteResult,
    theme,
  ]);

  const activeOptionRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setActiveIndex(0);
  }, [items.length, query]);

  useEffect(() => {
    if (!open) return;
    activeOptionRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  function renderCategoryIcon(item: CommandPaletteItem) {
    if (item.category === 'track' && item.coverSrc) {
      return (
        <Cover
          title={item.label}
          src={item.coverSrc}
          size="sm"
          className="!w-9 !h-9 rounded-lg"
        />
      );
    }
    let inner: ReactNode;
    switch (item.category) {
      case 'party':
        inner = <QrCodeIcon className="w-4 h-4 text-brand" />;
        break;
      case 'preset':
        inner = <WaveIcon className="w-4 h-4 text-brand" />;
        break;
      case 'action':
        if (item.id === 'action-play-pause') {
          inner = <PlayIcon className="w-4 h-4 text-brand" />;
        } else if (item.id === 'action-theme') {
          inner = <MoonIcon className="w-4 h-4 text-brand" />;
        } else if (item.id === 'action-shortcuts') {
          inner = <KeyboardIcon className="w-4 h-4 text-brand" />;
        } else if (item.id === 'action-bypass') {
          inner = <HeadphonesIcon className="w-4 h-4 text-brand" />;
        } else {
          inner = <SlidersIcon className="w-4 h-4 text-brand" />;
        }
        break;
      case 'track':
        inner = <MusicNoteIcon className="w-4 h-4 text-brand" />;
        break;
      case 'album':
        inner = <SparklesIcon className="w-4 h-4 text-brand" />;
        break;
      case 'artist':
        inner = <UsersIcon className="w-4 h-4 text-brand" />;
        break;
      case 'nav':
        if (item.id === 'nav-folders') {
          inner = <FolderIcon className="w-4 h-4 text-brand" />;
        } else if (item.id === 'nav-admin') {
          inner = <SettingsIcon className="w-4 h-4 text-brand" />;
        } else {
          inner = <SearchIcon className="w-4 h-4 sn-text-muted" />;
        }
        break;
    }
    return (
      <span className="inline-flex w-9 h-9 rounded-lg bg-[var(--sn-bg-grouped)] border border-[var(--sn-border-subtle)] items-center justify-center shrink-0">
        {inner}
      </span>
    );
  }

  function handleInputKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length > 0) {
        setActiveIndex((prev) => (prev + 1) % items.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length > 0) {
        setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveIndex(Math.max(0, items.length - 1));
    } else if (e.key === 'Enter') {
      const selected = items[activeIndex] ?? items[0];
      if (selected) {
        e.preventDefault();
        selected.onSelect();
      }
    }
  }

  return (
    <SheetShell
      open={open}
      onClose={onClose}
      label="Befehlspalette"
      placement="top"
      size="lg"
      header={
        <div className="flex items-center gap-3 border-b border-[var(--st-hairline)] px-5 py-3.5">
          <SearchIcon className="h-5 w-5 shrink-0 text-[var(--st-text-2)]" />
          <input
            ref={inputRef}
            data-autofocus=""
            type="text"
            aria-label="Befehl, Titel, Klangprofil oder Party-Code eingeben"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Suche Titel, Alben, Klangprofile (z. B. Lo-Fi) oder ?party=CODE…"
            className="w-full bg-transparent text-base sm:text-sm text-[var(--sn-text-primary)] placeholder:text-[var(--sn-text-muted)] focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              aria-label="Eingabe leeren"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-xl text-[var(--sn-text-muted)] hover:text-[var(--sn-text-primary)] hover:bg-[var(--sn-bg-interactive)] cursor-pointer"
            >
              <CloseIcon className="w-4 h-4" />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Befehlspalette schließen"
            onClick={onClose}
            className="min-h-9 rounded-lg border border-[var(--sn-border-subtle)] bg-[var(--sn-bg-interactive)] px-2.5 py-1 text-[11px] font-semibold text-[var(--sn-text-muted)] hover:text-[var(--sn-text-primary)] cursor-pointer"
          >
            Esc
          </button>
        </div>
      }
      footer={
        <div className="border-t border-[var(--st-hairline)] hidden sm:flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-[11px] text-[var(--sn-text-muted)]">
          <span>↑ ↓ Navigieren · Eingabe Ausführen · Esc Schließen</span>
          <span>⌘K / Strg+K</span>
        </div>
      }
    >
      <div className="-mx-3 pt-3">
        {items.length === 0 ? (
          <div className="py-10 text-center space-y-1.5">
            <p className="text-sm font-semibold text-[var(--sn-text-primary)]">
              {isSearchingRemote
                ? 'Durchsuche Katalog…'
                : 'Keine passenden Befehle oder Treffer'}
            </p>
            <p className="text-xs text-[var(--sn-text-muted)]">
              Tippe einen Titel, ein Klangprofil wie „Konzertsaal“ oder einen
              Party-Code wie „party:AB12CD“.
            </p>
          </div>
        ) : (
          <ul role="listbox" aria-label="Trefferliste" className="space-y-1">
            {items.map((item, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <li key={item.id} role="option" aria-selected={isSelected}>
                  <button
                    ref={isSelected ? activeOptionRef : undefined}
                    type="button"
                    onMouseEnter={() => {
                      setActiveIndex(idx);
                    }}
                    onClick={item.onSelect}
                    className={`w-full flex items-center justify-between gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--st-fill)]'
                        : 'hover:bg-[var(--st-fill)]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      {renderCategoryIcon(item)}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-[var(--sn-text-primary)]">
                          {item.label}
                        </p>
                        {item.subtitle ? (
                          <p className="truncate text-xs text-[var(--sn-text-secondary)]">
                            {item.subtitle}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] font-medium text-[var(--sn-text-muted)]">
                        {item.categoryLabel}
                      </span>
                      {item.badge ? (
                        <span className="sn-chip sn-chip--accent">
                          {item.badge}
                        </span>
                      ) : null}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </SheetShell>
  );
}
