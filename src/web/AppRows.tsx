import { type ComponentType, type ReactNode, useEffect, useState } from 'react';
import type { UpdateState } from './boot.js';

interface RowProps {
  icon: ReactNode;
  label: string;
  trailing?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  index: number;
}

function Icon({ path }: { path: string }) {
  return (
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

const DOWNLOAD = 'M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14';
const REPEAT = 'M20 11a8 8 0 0 0-14.5-4.5L4 8m0-4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16m0 4v-4h-4';
const HOME = 'M4 11l8-7 8 7v8.5a1 1 0 0 1-1 1h-4.5V14h-5v6.5H5a1 1 0 0 1-1-1z';
const PHONE = 'M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3 15h2';

export function describeUpdate(update: UpdateState): {
  label: string;
  status: string;
} {
  const next = update.version ? `Sonora ${update.version}` : 'Update';
  switch (update.status) {
    case 'checking':
      return { label: 'Nach Updates suchen', status: 'Sucht' };
    case 'loading':
      return {
        label: `${next} lädt`,
        status: `${String(Math.round(update.progress * 100))} %`,
      };
    case 'ready':
      return { label: `${next} installieren`, status: 'Bereit' };
    case 'installing':
      return { label: `${next} installieren`, status: 'Läuft' };
    case 'failed':
      return { label: 'Nach Updates suchen', status: update.problem ?? '' };
    default:
      return {
        label: 'Nach Updates suchen',
        status: `${update.current}${update.status === 'current' ? ', aktuell' : ''}`,
      };
  }
}

/** Was es nur in der Android-App gibt: Updates, Startbildschirm und Einstellungen. */
export function AppRows({
  Row,
  onClose,
}: {
  Row: ComponentType<RowProps>;
  onClose: () => void;
}) {
  const native = window.SonoraNative;
  const read = () =>
    JSON.parse(native?.updateState() ?? 'null') as UpdateState | null;
  const [update, setUpdate] = useState(read);
  useEffect(() => {
    const refresh = () => {
      setUpdate(read());
    };
    window.addEventListener('sonora:update', refresh);
    return () => {
      window.removeEventListener('sonora:update', refresh);
    };
  }, []);
  if (!native || !update) return null;
  const { label, status } = describeUpdate(update);
  const value = (text: string) => (
    <span className="text-right text-[13px] text-[var(--st-text-2)]">
      {text}
    </span>
  );
  return (
    <div className="mt-4 rounded-2xl border border-[var(--st-hairline)] bg-white/[0.02] p-1">
      <Row
        index={0}
        icon={<Icon path={DOWNLOAD} />}
        label={label}
        trailing={value(status)}
        onClick={() => {
          if (update.status === 'ready') native.installUpdate();
          else native.lookForUpdate();
        }}
      />
      <Row
        index={1}
        icon={<Icon path={REPEAT} />}
        label="Automatische Updates"
        trailing={value(update.automatic ? 'An' : 'Aus')}
        onClick={() => {
          native.setAutomaticUpdates(!update.automatic);
        }}
      />
      <Row
        index={2}
        icon={<Icon path={HOME} />}
        label="Als Startbildschirm"
        trailing={value(native.isHome() ? 'An' : 'Aus')}
        onClick={() => {
          onClose();
          native.toggleHome();
        }}
      />
      <Row
        index={3}
        icon={<Icon path={PHONE} />}
        label="Android-Einstellungen"
        onClick={() => {
          onClose();
          native.openSettings();
        }}
      />
    </div>
  );
}
