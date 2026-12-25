import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { Input, SegmentedControl } from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { SPRING } from '../../studio/motion.js';
import { CopyButton } from '../account/SecretParts.js';
import {
  cleanHostPath,
  examplePath,
  hostPathProblem,
  musicPathLine,
  SERVER_SYSTEMS,
  type ServerSystem,
} from './folder-guide.js';

const VARIABLE = 'MUSIC_HOST_PATH';
const RESTART_COMMAND = 'docker compose up -d';

function Step({ number, children }: { number: number; children: ReactNode }) {
  return (
    <p className="flex gap-3 text-[15px] leading-relaxed">
      <span
        aria-hidden="true"
        className="st-display w-4 shrink-0 text-[20px] font-bold leading-tight text-[var(--st-accent)]"
      >
        {number}
      </span>
      <span>{children}</span>
    </p>
  );
}

function Line({
  label,
  text,
  ariaLabel,
}: {
  label?: string;
  text: string;
  ariaLabel: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--st-bg)] py-2 pl-4 pr-2">
      {label ? (
        <span className="w-12 shrink-0 text-[14px] text-[var(--st-text-2)]">
          {label}
        </span>
      ) : null}
      <code className="min-w-0 flex-1 select-all text-[14px] [overflow-wrap:anywhere]">
        {text}
      </code>
      <CopyButton text={text} ariaLabel={ariaLabel} />
    </div>
  );
}

/** Was gerade eingetragen ist und ob dort Musik liegt. */
function CurrentPath() {
  const { data } = useQuery({
    queryKey: ['admin', 'fs-roots'],
    queryFn: () => sonoraApi.adminDiscoverFsRoots(),
  });
  const hostPath = data?.musicHostPath;
  if (!data || !hostPath) return null;
  const main = data.roots.find((root) => root.source === 'media_root');
  const count = main?.audioFileCount ?? 0;
  return (
    <div className="text-[15px] leading-relaxed">
      <p>
        Gerade eingetragen:{' '}
        <code className="text-[14px] font-semibold [overflow-wrap:anywhere]">
          {hostPath}
        </code>
      </p>
      <p
        className={
          count > 0 ? 'text-[var(--st-text-2)]' : 'text-[var(--sn-danger)]'
        }
      >
        {count > 0
          ? `Dort liegt Musik: ${count.toLocaleString('de-DE')} Titel.`
          : (hostPathProblem(hostPath) ??
            (main?.exists && !main.readable
              ? 'Sonora darf diesen Ordner nicht lesen. Prüfe die Rechte auf dem Server.'
              : 'Dort ist keine Musik zu sehen. Gibt es den Ordner nicht, legt Docker ihn leer an. Prüfe also die Schreibweise.'))}
      </p>
    </div>
  );
}

/** Hilft, den Musikordner als Umgebungsvariable einzutragen. */
export function FolderGuide() {
  const [path, setPath] = useState('');
  const [system, setSystem] = useState<ServerSystem>('linux');
  const [place, setPlace] = useState<'portainer' | 'compose'>('portainer');
  const example = examplePath(system);
  const problem = hostPathProblem(path);
  const value = cleanHostPath(path) || example;
  return (
    <div className="space-y-5">
      <CurrentPath />
      <FilterChips
        label="Worauf läuft dein Server?"
        value={system}
        onChange={setSystem}
        options={SERVER_SYSTEMS.map(({ id, label }) => ({ id, label }))}
      />
      <Input
        label="Dein Musikordner auf dem Server"
        placeholder={example}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        value={path}
        error={problem ?? undefined}
        hint={`Format: der vollständige Pfad, zum Beispiel ${example}. Groß- und Kleinschreibung zählt. Den Ordner /music gibt es nur innerhalb von Sonora.`}
        onChange={(event) => {
          setPath(event.target.value);
        }}
      />
      <SegmentedControl
        ariaLabel="Wo trägst du den Ordner ein?"
        fullWidth
        value={place}
        onChange={setPlace}
        options={[
          { value: 'portainer', label: 'Portainer' },
          { value: 'compose', label: 'docker-compose' },
        ]}
      />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={place}
          className="space-y-3"
          initial={{ opacity: 0, x: place === 'portainer' ? -24 : 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0 }}
          transition={SPRING.snappy}
        >
          {place === 'portainer' ? (
            <>
              <Step number={1}>
                Öffne in Portainer deinen Stack und dort „Editor“. Unter
                „Environment variables“ fügst du diese Variable hinzu, ohne
                Anführungszeichen:
              </Step>
              <Line
                label="Name"
                text={VARIABLE}
                ariaLabel="Name der Variable kopieren"
              />
              <Line label="Wert" text={value} ariaLabel="Pfad kopieren" />
              <Step number={2}>
                Klick auf „Update the stack“ und lade diese Seite noch einmal.
              </Step>
            </>
          ) : (
            <>
              <Step number={1}>
                Schreib diese Zeile in die Datei „.env“ neben deiner
                docker-compose.yml.
              </Step>
              <Line
                text={musicPathLine(path, example)}
                ariaLabel="Zeile für .env kopieren"
              />
              <Step number={2}>
                Starte Sonora neu und lade diese Seite noch einmal.
              </Step>
              <Line text={RESTART_COMMAND} ariaLabel="Befehl kopieren" />
            </>
          )}
        </motion.div>
      </AnimatePresence>
      <p className="text-[14px] text-[var(--st-text-2)]">
        Dein Konto und deine Playlists bleiben beim Neustart erhalten. Sonora
        liest den Ordner nur und ändert nichts darin.
      </p>
    </div>
  );
}
