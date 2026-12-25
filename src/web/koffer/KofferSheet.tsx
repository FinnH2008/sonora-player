import type { Album, SearchResponse, Playlist } from '@sonora/core';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import type {
  KofferView,
  PackKind,
  PackView,
} from '../../engine/koffer/view.js';
import {
  Button,
  FormAlert,
  Input,
  SegmentedControl,
  Switch,
} from '../../../vendor/sonora/web/src/design-system/components.js';
import {
  Select,
  Sheet,
} from '../../../vendor/sonora/web/src/design-system/Sheet.js';
import {
  browse,
  callKoffer,
  discover,
  onOpenKoffer,
  readKoffer,
  serverCover,
} from './api.js';
import {
  countSongs,
  describePack,
  describeStatus,
  formatBytes,
  progressOf,
} from './describe.js';
import { CaseIcon } from './CaseIcon.js';

const STATE = ['koffer', 'state'];
const PAGE = 60;

type Run = (work: () => Promise<KofferView>) => Promise<boolean>;

function useKoffer(isOpen: boolean) {
  const queries = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);
  const { data, error } = useQuery({
    queryKey: STATE,
    queryFn: readKoffer,
    enabled: isOpen,
    refetchInterval: 1000,
  });
  const run: Run = async (work) => {
    setProblem(null);
    try {
      queries.setQueryData(STATE, await work());
      return true;
    } catch (reason) {
      setProblem(reason instanceof Error ? reason.message : String(reason));
      return false;
    }
  };
  return { view: data, problem: problem ?? error?.message ?? null, run };
}

function CoverImage({ source }: { source: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--st-fill)] text-[var(--st-text-3)]">
      {source && failed !== source ? (
        <img
          src={source}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover"
          onError={() => {
            setFailed(source);
          }}
        />
      ) : (
        <CaseIcon size={20} />
      )}
    </span>
  );
}

const RING = 2 * Math.PI * 15;

/** Einpacken, Fortschritt und Auspacken in einem Knopf. */
function PackButton({
  title,
  pack,
  isBusy,
  onClick,
}: {
  title: string;
  pack: PackView | undefined;
  isBusy: boolean;
  onClick: () => void;
}) {
  const progress = pack ? progressOf(pack) : 0;
  const isDone = progress === 1;
  return (
    <button
      type="button"
      disabled={isBusy}
      aria-label={pack ? `${title} auspacken` : `${title} einpacken`}
      onClick={onClick}
      className="st-focus relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-45"
    >
      <svg
        viewBox="0 0 36 36"
        aria-hidden="true"
        className="h-9 w-9"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
      >
        <circle
          cx={18}
          cy={18}
          r={15}
          stroke="var(--st-hairline-strong)"
          fill={isDone ? 'var(--st-accent)' : 'none'}
        />
        {pack && !isDone ? (
          <circle
            cx={18}
            cy={18}
            r={15}
            stroke="var(--st-accent)"
            strokeDasharray={`${String(RING * progress)} ${String(RING)}`}
            transform="rotate(-90 18 18)"
            style={{ transition: 'stroke-dasharray 600ms ease' }}
          />
        ) : null}
        <path
          d={
            isDone
              ? 'M12.5 18.5l3.7 3.7 7.3-8'
              : pack
                ? 'M14 14l8 8m0-8l-8 8'
                : 'M18 12v12m-6-6h12'
          }
          stroke={isDone ? 'var(--st-bg)' : 'currentColor'}
        />
      </svg>
    </button>
  );
}

interface Entry {
  kind: PackKind;
  id: string;
  title: string;
  hint: string;
  cover: string | null;
}

function EntryRow({
  entry,
  pack,
  run,
}: {
  entry: Entry;
  pack: PackView | undefined;
  run: Run;
}) {
  const [isBusy, setIsBusy] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const { kind, id, title } = entry;
  const change = async (name: 'pack' | 'unpack') => {
    setIsAsking(false);
    setIsBusy(true);
    await run(() => callKoffer(name, { kind, id }));
    setIsBusy(false);
  };
  return (
    <li>
      <div className="flex min-h-[64px] items-center gap-3">
        <CoverImage source={entry.cover} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium">
            {title}
          </span>
          <span className="block truncate text-[13px] text-[var(--st-text-2)]">
            {pack ? describePack(pack) : entry.hint}
          </span>
        </span>
        <PackButton
          title={title}
          pack={pack}
          isBusy={isBusy}
          onClick={() => {
            if (!pack) void change('pack');
            else setIsAsking(!isAsking);
          }}
        />
      </div>
      {isAsking && pack ? (
        <div className="flex items-center gap-2 pb-3">
          <Button
            variant="danger"
            onClick={() => {
              void change('unpack');
            }}
          >
            Vom Handy löschen
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setIsAsking(false);
            }}
          >
            Behalten
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function Entries({
  entries,
  view,
  run,
  empty,
}: {
  entries: readonly Entry[];
  view: KofferView;
  run: Run;
  empty: string;
}) {
  if (entries.length === 0) return <Note>{empty}</Note>;
  return (
    <ul className="divide-y divide-[var(--st-hairline)]">
      {entries.map((entry) => (
        <EntryRow
          key={`${entry.kind}:${entry.id}`}
          entry={entry}
          run={run}
          pack={view.packs.find(
            ({ kind, id }) => kind === entry.kind && id === entry.id,
          )}
        />
      ))}
    </ul>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="py-8 text-center text-[14px] text-[var(--st-text-2)]">
      {children}
    </p>
  );
}

function SignIn({ view, run }: { view: KofferView; run: Run }) {
  const [address, setAddress] = useState(view.login?.origin ?? '');
  const [username, setUsername] = useState(view.login?.username ?? '');
  const [password, setPassword] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const search = useQuery({
    queryKey: ['koffer', 'discover'],
    queryFn: discover,
    enabled: !view.login,
    staleTime: Infinity,
  });
  const servers = search.data?.servers ?? [];
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    const isIn = await run(() =>
      callKoffer('sign-in', { address, username, password }),
    );
    setIsBusy(false);
    if (isIn) setPassword('');
  };
  return (
    <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      <p className="text-[15px] leading-relaxed text-[var(--st-text-2)]">
        {view.login
          ? 'Dein Zugang gilt nicht mehr. Melde dich noch einmal an, dann geht es weiter.'
          : 'Lade Musik von deinem Sonora-Server auf dieses Handy. Sie bleibt hier und spielt auch ohne Netz.'}
      </p>
      {!view.login ? (
        <div className="flex min-h-11 flex-wrap items-center gap-2">
          {search.isFetching ? (
            <span className="text-[14px] text-[var(--st-text-2)]">
              Suche deinen Server im WLAN …
            </span>
          ) : (
            <>
              {servers.map(({ origin, name }) => (
                <Button
                  key={origin}
                  variant={address === origin ? 'primary' : 'secondary'}
                  onClick={() => {
                    setAddress(origin);
                  }}
                >
                  {name} · {new URL(origin).hostname}
                </Button>
              ))}
              {servers.length === 0 ? (
                <span className="text-[14px] text-[var(--st-text-2)]">
                  Im WLAN war kein Server zu finden.
                </span>
              ) : null}
              <Button
                variant="ghost"
                onClick={() => {
                  void search.refetch();
                }}
              >
                Noch einmal suchen
              </Button>
            </>
          )}
        </div>
      ) : null}
      <Input
        label="Adresse"
        placeholder="192.168.1.20:3000"
        inputMode="url"
        autoCapitalize="none"
        autoCorrect="off"
        value={address}
        onChange={(event) => {
          setAddress(event.target.value);
        }}
      />
      <Input
        label="Name"
        autoCapitalize="none"
        autoComplete="username"
        value={username}
        onChange={(event) => {
          setUsername(event.target.value);
        }}
      />
      <Input
        label="Passwort"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => {
          setPassword(event.target.value);
        }}
      />
      <Button
        type="submit"
        fullWidth
        disabled={isBusy || !address || !username || !password}
      >
        {isBusy ? 'Meldet an …' : 'Anmelden'}
      </Button>
    </form>
  );
}

function StatusCard({ view, run }: { view: KofferView; run: Run }) {
  const failed = view.packs.reduce((sum, pack) => sum + pack.failed, 0);
  const canPause = view.status === 'loading' || view.status === 'paused';
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-[var(--st-hairline)] bg-[var(--st-fill)] p-3.5">
      <span className="text-[var(--st-accent)]">
        <CaseIcon size={28} />
      </span>
      <span className="min-w-0 flex-1" role="status">
        <span className="block text-[15px] font-semibold">
          {describeStatus(view)}
        </span>
        <span className="block text-[13px] text-[var(--st-text-2)]">
          {formatBytes(view.bytes)} im Koffer
          {view.free === null ? '' : `, ${formatBytes(view.free)} frei`}
          {failed > 0 ? `, ${countSongs(failed)} fehlgeschlagen` : ''}
        </span>
      </span>
      {canPause ? (
        <Button
          variant="secondary"
          onClick={() => {
            void run(() => callKoffer('options', { isPaused: !view.isPaused }));
          }}
        >
          {view.isPaused ? 'Weiter' : 'Anhalten'}
        </Button>
      ) : view.status === 'offline' || view.status === 'full' || failed > 0 ? (
        <Button
          variant="secondary"
          onClick={() => {
            void run(() => callKoffer('retry', {}));
          }}
        >
          Nochmal
        </Button>
      ) : null}
    </div>
  );
}

function Options({ view, run }: { view: KofferView; run: Run }) {
  return (
    <div className="mt-6 space-y-5 border-t border-[var(--st-hairline)] pt-5">
      <Switch
        label="Platz sparen"
        description="Verlustfreie Musik kommt als Opus mit 192 kbit/s und braucht etwa ein Fünftel. Gilt für neue Titel."
        checked={view.isCompact}
        onChange={(isCompact) => {
          void run(() => callKoffer('options', { isCompact }));
        }}
      />
      {view.places.length > 1 ? (
        <Select
          label="Neue Titel speichern auf"
          value={view.place ?? ''}
          options={view.places.map(({ path, name }) => ({
            value: path,
            label: name,
          }))}
          onChange={(place) => {
            void run(() => callKoffer('options', { place }));
          }}
        />
      ) : null}
      {view.login && view.status !== 'signed-out' ? (
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--st-text-2)]">
            {view.login.username} auf {new URL(view.login.origin).host}
          </span>
          <Button
            variant="ghost"
            onClick={() => {
              void run(() => callKoffer('sign-out', {}));
            }}
          >
            Abmelden
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function packEntry(pack: PackView): Entry {
  return {
    kind: pack.kind,
    id: pack.id,
    title: pack.title,
    hint: pack.subtitle,
    cover: pack.localCoverId
      ? `/api/v1/cover/${encodeURIComponent(pack.localCoverId)}?size=128`
      : pack.coverId && serverCover(pack.coverId),
  };
}

function Packed({ view, run }: { view: KofferView; run: Run }) {
  return (
    <Entries
      entries={view.packs.map(packEntry)}
      view={view}
      run={run}
      empty="Such dir unter „Alben“ oder „Playlists“ aus, was mit soll."
    />
  );
}

function albumEntry({ id, title, releaseYear }: Album): Entry {
  return {
    kind: 'album',
    id,
    title,
    hint: releaseYear ? `Album · ${String(releaseYear)}` : 'Album',
    cover: serverCover(id),
  };
}

function Albums({ view, run }: { view: KofferView; run: Run }) {
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTerm(text.trim());
    }, 300);
    return () => {
      window.clearTimeout(timer);
    };
  }, [text]);
  const albums = useInfiniteQuery({
    queryKey: ['koffer', 'albums'],
    queryFn: ({ pageParam }) =>
      browse<{ items: Album[]; nextCursor: string | null }>(
        `albums?limit=${String(PAGE)}${pageParam && `&cursor=${encodeURIComponent(pageParam)}`}`,
      ),
    initialPageParam: '',
    getNextPageParam: ({ nextCursor }) => nextCursor,
  });
  const search = useQuery({
    queryKey: ['koffer', 'search', term],
    queryFn: () =>
      browse<SearchResponse>(`search?limit=40&q=${encodeURIComponent(term)}`),
    enabled: term !== '',
  });
  const { isPending, error } = term ? search : albums;
  const entries = term
    ? [
        ...(search.data?.albums ?? []).map(albumEntry),
        ...(search.data?.tracks ?? []).map(
          ({ id, title, artistName, albumId }): Entry => ({
            kind: 'track',
            id,
            title,
            hint: `Titel · ${artistName ?? 'Unbekannt'}`,
            cover: albumId && serverCover(albumId),
          }),
        ),
      ]
    : (albums.data?.pages ?? []).flatMap(({ items }) => items.map(albumEntry));
  return (
    <>
      <Input
        label="Auf dem Server suchen"
        hideLabel
        type="search"
        placeholder="Album oder Titel suchen"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      <div className="mt-2">
        {error ? (
          <Note>{error.message}</Note>
        ) : isPending ? (
          <Note>Lädt …</Note>
        ) : (
          <Entries
            entries={entries}
            view={view}
            run={run}
            empty={
              term ? 'Dazu gibt es nichts.' : 'Auf dem Server ist noch keine Musik.'
            }
          />
        )}
      </div>
      {!term && albums.hasNextPage ? (
        <Button
          variant="secondary"
          fullWidth
          disabled={albums.isFetchingNextPage}
          onClick={() => {
            void albums.fetchNextPage();
          }}
        >
          Mehr Alben zeigen
        </Button>
      ) : null}
    </>
  );
}

function Playlists({ view, run }: { view: KofferView; run: Run }) {
  const { data, error, isPending } = useQuery({
    queryKey: ['koffer', 'playlists'],
    queryFn: () => browse<{ playlists: Playlist[] }>('playlists'),
  });
  if (error) return <Note>{error.message}</Note>;
  if (isPending) return <Note>Lädt …</Note>;
  return (
    <>
      <p className="pb-1 text-[13px] text-[var(--st-text-2)]">
        Was auf dem Server dazukommt, kommt von selbst mit.
      </p>
      <Entries
        entries={[
          {
            kind: 'favorites',
            id: 'favorites',
            title: 'Favoriten',
            hint: 'Deine Lieblingstitel',
            cover: null,
          },
          ...data.playlists.map(
            ({ id, name, description }): Entry => ({
              kind: 'playlist',
              id,
              title: name,
              hint: description || 'Playlist',
              cover: null,
            }),
          ),
        ]}
        view={view}
        run={run}
        empty=""
      />
    </>
  );
}

type Tab = 'packed' | 'albums' | 'playlists';

function Content({ view, run }: { view: KofferView; run: Run }) {
  const [tab, setTab] = useState<Tab>(
    view.packs.length > 0 ? 'packed' : 'albums',
  );
  if (view.status === 'signed-out') {
    return (
      <>
        <SignIn view={view} run={run} />
        {view.packs.length > 0 ? (
          <div className="mt-6">
            <Packed view={view} run={run} />
            <Options view={view} run={run} />
          </div>
        ) : null}
      </>
    );
  }
  return (
    <>
      <StatusCard view={view} run={run} />
      <SegmentedControl<Tab>
        ariaLabel="Koffer"
        className="my-4"
        fullWidth
        value={tab}
        onChange={setTab}
        options={[
          { value: 'packed', label: 'Dabei' },
          { value: 'albums', label: 'Alben' },
          { value: 'playlists', label: 'Playlists' },
        ]}
      />
      {tab === 'albums' ? (
        <Albums view={view} run={run} />
      ) : tab === 'playlists' ? (
        <Playlists view={view} run={run} />
      ) : (
        <>
          <Packed view={view} run={run} />
          <Options view={view} run={run} />
        </>
      )}
    </>
  );
}

/** Musik vom eigenen Server aufs Handy holen. Öffnet sich über `openKoffer`. */
export function KofferSheet() {
  const [isOpen, setIsOpen] = useState(false);
  useEffect(
    () =>
      onOpenKoffer(() => {
        setIsOpen(true);
      }),
    [],
  );
  const { view, problem, run } = useKoffer(isOpen);
  return (
    <Sheet
      open={isOpen}
      onClose={() => {
        setIsOpen(false);
      }}
      title="Koffer"
      subtitle={view?.login?.name}
      size="lg"
    >
      {problem ? <FormAlert className="mb-4" message={problem} /> : null}
      {view ? <Content view={view} run={run} /> : null}
    </Sheet>
  );
}
