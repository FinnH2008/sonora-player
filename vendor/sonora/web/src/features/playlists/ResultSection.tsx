import type { Track } from '@sonora/core';
import { motion } from 'motion/react';
import { type ReactNode, useEffect, useRef } from 'react';
import { PlusIcon } from '../../components/StudioIcons.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { HeroPlayButton } from '../../studio/CatalogParts.js';
import { PlayIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { describeTracks, type PlaylistUi } from './playlist-helpers.js';
import { PlaylistTrackList } from './PlaylistParts.js';

/** Fertige Auswahl: steigt auf, rollt in Sicht, lässt sich spielen und sichern. */
export function ResultSection({
  title,
  tracks,
  badges,
  ui,
  children,
  onSave,
}: {
  title: string;
  tracks: readonly Track[];
  badges?: readonly (string | null)[] | undefined;
  ui: PlaylistUi;
  children?: ReactNode;
  onSave: () => void;
}) {
  const player = usePlayer();
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const reduced = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    ref.current?.scrollIntoView({
      block: 'start',
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [tracks]);

  return (
    <motion.section
      ref={ref}
      aria-label={title}
      initial={{ opacity: 0, y: 36 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING.soft}
      className="scroll-mt-20 border-t border-[var(--st-hairline)] pt-8"
    >
      <h2 className="st-display text-balance text-[26px] font-bold leading-tight sm:text-[32px]">
        {title}
      </h2>
      <p className="st-tabular mt-1 text-[14px] text-[var(--st-text-2)]">
        {tracks.length > 0 ? describeTracks(tracks) : 'Nichts gefunden'}
      </p>
      {children}
      {tracks.length > 0 ? (
        <>
          <div className="mt-5 flex gap-2">
            <HeroPlayButton
              label="Abspielen"
              icon={<PlayIcon size={19} />}
              onClick={() => {
                player.playTrackList([...tracks], 0, ui.buildMeta(tracks));
              }}
            />
            <HeroPlayButton
              label="Sichern"
              tone="soft"
              icon={<PlusIcon className="h-[18px] w-[18px]" />}
              onClick={onSave}
            />
          </div>
          <div className="mt-6">
            <PlaylistTrackList
              label={title}
              tracks={tracks}
              badges={badges}
              ui={ui}
            />
          </div>
        </>
      ) : null}
    </motion.section>
  );
}
