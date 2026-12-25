import { motion } from 'motion/react';
import { type ReactNode, useState } from 'react';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { stationInitials, stationTint } from './radio-helpers.js';

export function StationLogo({
  name,
  faviconUrl,
}: {
  name: string;
  faviconUrl: string | null;
}) {
  const [failed, setFailed] = useState(false);
  const src = faviconUrl?.startsWith('https://') && !failed ? faviconUrl : null;
  return (
    <span
      aria-hidden="true"
      className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full text-[15px] font-bold text-[#ffffff]"
      style={{ background: src ? '#ffffff' : stationTint(name) }}
    >
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover"
          onError={() => {
            setFailed(true);
          }}
        />
      ) : (
        stationInitials(name)
      )}
    </span>
  );
}

/** Zeile eines Senders, gespeichert oder aus dem Verzeichnis. */
export function StationRow({
  name,
  faviconUrl,
  hint,
  index,
  isLive,
  disabled = false,
  onPlay,
  trailing,
}: {
  name: string;
  faviconUrl: string | null;
  hint: string;
  index: number;
  isLive: boolean;
  disabled?: boolean;
  onPlay: () => void;
  trailing: ReactNode;
}) {
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.9 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
      className="flex min-w-0 items-center"
    >
      <motion.button
        type="button"
        disabled={disabled}
        aria-label={isLive ? `${name} läuft` : `${name} hören`}
        onClick={onPlay}
        whileTap={{ scale: 0.97 }}
        transition={SPRING.snappy}
        className="st-focus flex min-h-[68px] min-w-0 flex-1 cursor-pointer items-center gap-3.5 rounded-2xl px-2 text-left disabled:cursor-default disabled:opacity-60"
      >
        <StationLogo name={name} faviconUrl={faviconUrl} />
        <span className="min-w-0 flex-1">
          <span
            className={`block truncate text-[16px] font-semibold ${
              isLive ? 'text-[var(--st-accent)]' : ''
            }`}
          >
            {name}
          </span>
          <span className="block truncate text-[13px] text-[var(--st-text-2)]">
            {hint}
          </span>
        </span>
      </motion.button>
      {trailing}
    </motion.li>
  );
}
