import { useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  DownloadIcon,
  PlusIcon,
  SlidersIcon,
} from '../../components/StudioIcons.js';
import {
  Button,
  Input,
  Sheet,
  useToast,
} from '../../design-system/components.js';
import { DiscIcon, SoundIcon, SparkIcon } from '../../studio/icons.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import type { PlaylistRoute } from './playlist-routes.js';
import { VisibilitySwitch } from './VisibilitySwitch.js';

type CreateStep = 'choose' | 'empty' | 'import';

interface CreateWay {
  id: string;
  label: string;
  hint: string;
  icon: ReactNode;
  base: string;
  glow: string;
  target: CreateStep | PlaylistRoute;
}

const CREATE_WAYS: readonly CreateWay[] = [
  {
    id: 'empty',
    label: 'Leere Playlist',
    hint: 'Titel selbst aussuchen',
    icon: <PlusIcon className="h-5 w-5" />,
    base: '#26262b',
    glow: '#8a8a94',
    target: 'empty',
  },
  {
    id: 'mix',
    label: 'Mix',
    hint: 'Aus Künstlern und Alben, die du magst',
    icon: <DiscIcon size={20} />,
    base: '#7a2414',
    glow: '#f07a3c',
    target: { kind: 'mix' },
  },
  {
    id: 'journey',
    label: 'Klangreise',
    hint: 'Fließend von einem Titel zum anderen',
    icon: <SoundIcon size={20} />,
    base: '#123c44',
    glow: '#5fb7b0',
    target: { kind: 'journey' },
  },
  {
    id: 'rules',
    label: 'Automatisch',
    hint: 'Füllt sich nach deinen Regeln',
    icon: <SlidersIcon className="h-5 w-5" />,
    base: '#231f4d',
    glow: '#7d7fe0',
    target: { kind: 'rules', id: null },
  },
  {
    id: 'describe',
    label: 'Beschreiben',
    hint: 'In eigenen Worten, die KI sucht aus',
    icon: <SparkIcon size={20} />,
    base: '#4a1a36',
    glow: '#d96f98',
    target: { kind: 'describe' },
  },
  {
    id: 'import',
    label: 'Importieren',
    hint: 'Aus einer M3U-Datei',
    icon: <DownloadIcon className="h-5 w-5" />,
    base: '#4a3a12',
    glow: '#d9b45a',
    target: 'import',
  },
];

function CreateWayTile({
  way,
  index,
  onClick,
}: {
  way: CreateWay;
  index: number;
  onClick: () => void;
}) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      initial="rest"
      animate="shown"
      whileTap="pressed"
      variants={{
        rest: { opacity: 0, y: 18 },
        shown: { opacity: 1, y: 0, scale: 1 },
        pressed: { scale: 0.96 },
      }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
      className="st-focus relative flex min-h-[124px] min-w-0 cursor-pointer flex-col justify-between overflow-hidden rounded-[20px] p-3.5 text-left"
      style={{ background: way.base, color: '#f4f4f2' }}
    >
      <motion.span
        aria-hidden="true"
        variants={{
          rest: { x: '18%', y: '-40%', scale: 0.8 },
          shown: { x: '36%', y: '-36%', scale: 1 },
          pressed: { x: '0%', y: '-4%', scale: 1.5 },
        }}
        transition={SPRING.soft}
        className="absolute inset-0 rounded-full opacity-80"
        style={{
          background: `radial-gradient(closest-side, ${way.glow}, transparent)`,
        }}
      />
      <span className="relative">{way.icon}</span>
      <span className="relative">
        <span className="block text-[16px] font-semibold leading-tight">
          {way.label}
        </span>
        <span className="mt-1 block text-[13px] leading-snug opacity-85">
          {way.hint}
        </span>
      </span>
    </motion.button>
  );
}

/** Blatt „Neue Playlist“: sechs Wege, die beiden kurzen direkt im Blatt. */
export function CreatePlaylistSheet({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (route: PlaylistRoute) => void;
}) {
  const [step, setStep] = useState<CreateStep>('choose');

  function close() {
    setStep('choose');
    onClose();
  }

  function go(route: PlaylistRoute) {
    close();
    onNavigate(route);
  }

  return (
    <Sheet
      open={open}
      onClose={close}
      title={
        step === 'empty'
          ? 'Leere Playlist'
          : step === 'import'
            ? 'Playlist importieren'
            : 'Neue Playlist'
      }
    >
      {step === 'choose' ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {CREATE_WAYS.map((way, index) => (
            <CreateWayTile
              key={way.id}
              way={way}
              index={index}
              onClick={() => {
                if (typeof way.target === 'string') setStep(way.target);
                else go(way.target);
              }}
            />
          ))}
        </div>
      ) : step === 'empty' ? (
        <EmptyPlaylistForm
          onCreated={(id) => {
            go({ kind: 'playlist', id });
          }}
        />
      ) : (
        <ImportPlaylistForm
          onCreated={(id) => {
            go({ kind: 'playlist', id });
          }}
        />
      )}
    </Sheet>
  );
}

function EmptyPlaylistForm({ onCreated }: { onCreated: (id: string) => void }) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Gib der Playlist einen Namen.');
      return;
    }
    setBusy(true);
    try {
      const { playlist } = await sonoraApi.createPlaylist({
        name: trimmed,
        description: description.trim() || null,
        isPublic,
      });
      await queryClient.invalidateQueries({ queryKey: ['playlists'] });
      onCreated(playlist.id);
    } catch {
      pushToast('Die Playlist konnte nicht erstellt werden', 'danger');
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
        placeholder="Sonntagmorgen"
        autoFocus
        value={name}
        error={error}
        onChange={(event) => {
          setName(event.target.value);
          setError(undefined);
        }}
      />
      <Input
        label="Beschreibung (freiwillig)"
        value={description}
        onChange={(event) => {
          setDescription(event.target.value);
        }}
      />
      <VisibilitySwitch checked={isPublic} onChange={setIsPublic} />
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? 'Wird erstellt …' : 'Erstellen'}
      </Button>
    </form>
  );
}

function ImportPlaylistForm({
  onCreated,
}: {
  onCreated: (id: string) => void;
}) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [isPublic, setIsPublic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function readFile(file: File) {
    try {
      setContent(await file.text());
      setFileName(file.name);
      setError(null);
      setName(
        (prev) => prev || file.name.replace(/\.(m3u8?|txt)$/i, '').trim(),
      );
    } catch {
      setError('Die Datei konnte nicht gelesen werden.');
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!content.trim()) {
      setError('Wähle eine Datei aus oder füge ihren Inhalt ein.');
      return;
    }
    if (!name.trim()) {
      setError('Gib der Playlist einen Namen.');
      return;
    }
    setBusy(true);
    try {
      const imported = await sonoraApi.importM3uPlaylist({
        name: name.trim(),
        m3uContent: content.trim(),
        description: null,
        isPublic,
      });
      await queryClient.invalidateQueries({ queryKey: ['playlists'] });
      const missing = imported.unmatchedLines.length;
      pushToast(
        missing > 0
          ? `${String(imported.matchedCount)} Titel gefunden, ${String(missing)} ${missing === 1 ? 'fehlt' : 'fehlen'} in deiner Mediathek`
          : `${String(imported.matchedCount)} Titel importiert`,
        missing > 0 ? 'info' : 'success',
      );
      onCreated(imported.playlist.id);
    } catch {
      setError('Der Import hat nicht geklappt. Ist das eine M3U-Datei?');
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
      <label className="relative flex min-h-[96px] cursor-pointer flex-col items-center justify-center gap-1 rounded-[20px] border border-dashed border-[var(--st-hairline-strong)] px-4 text-center focus-within:outline-2 focus-within:outline-[var(--st-accent)]">
        <span className="text-[15px] font-semibold">
          {fileName ?? 'M3U- oder M3U8-Datei auswählen'}
        </span>
        <span className="text-[13px] text-[var(--st-text-2)]">
          Sonora sucht die Titel in deiner Mediathek.
        </span>
        <input
          type="file"
          aria-label="M3U-Datei auswählen"
          accept=".m3u,.m3u8,audio/x-mpegurl,application/vnd.apple.mpegurl"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void readFile(file);
          }}
          className="absolute inset-0 cursor-pointer opacity-0"
        />
      </label>
      {pasteOpen ? (
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-[var(--st-text-2)]">
            Inhalt der Datei
          </span>
          <textarea
            rows={5}
            value={content}
            onChange={(event) => {
              setContent(event.target.value);
              setFileName(null);
              setError(null);
            }}
            placeholder={'#EXTM3U\nAlbum/01 Titel.flac'}
            className="sn-input h-auto w-full py-3 font-mono text-[16px] sm:text-[13px]"
          />
        </label>
      ) : (
        <Button
          variant="ghost"
          onClick={() => {
            setPasteOpen(true);
          }}
        >
          Lieber Text einfügen
        </Button>
      )}
      <Input
        label="Name"
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <VisibilitySwitch checked={isPublic} onChange={setIsPublic} />
      {error ? (
        <p role="alert" className="sn-text-danger text-[14px]">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? 'Wird importiert …' : 'Importieren'}
      </Button>
    </form>
  );
}
