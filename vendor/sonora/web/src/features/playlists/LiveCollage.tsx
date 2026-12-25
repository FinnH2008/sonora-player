import type { Track } from '@sonora/core';
import { motion } from 'motion/react';
import { SPRING } from '../../studio/motion.js';
import { pickCollageTracks, trackCoverUrl } from './playlist-helpers.js';
import { PlaylistCollage } from './PlaylistParts.js';

/** Reihenfolge der vier Bilder nach `turns` Drehungen im Uhrzeigersinn. */
export function rotateQuadrants<T>(items: readonly T[], turns: number): T[] {
  // Rasterplätze im Uhrzeigersinn: oben links, oben rechts, unten rechts, unten links.
  const ring = [0, 1, 3, 2];
  const next = [...items];
  ring.forEach((slot, step) => {
    const from = ring[(((step - turns) % 4) + 4) % 4];
    const item = from === undefined ? undefined : items[from];
    if (item !== undefined) next[slot] = item;
  });
  return next;
}

/**
 * Collage der Detailseite. Läuft ein Titel daraus, atmen die Bilder im Bass
 * auseinander und sein Album leuchtet; „Zufall“ lässt die Bilder rotieren.
 */
export function LiveCollage({
  name,
  tracks,
  currentTrack,
  isPlaying,
  turns,
}: {
  name: string;
  tracks: readonly Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  turns: number;
}) {
  const picked = pickCollageTracks(tracks);
  if (picked.length < 4) {
    return <PlaylistCollage name={name} tracks={tracks} size="512" />;
  }
  const isLive =
    isPlaying &&
    currentTrack !== null &&
    tracks.some((track) => track.id === currentTrack.id);
  return (
    <span className={`ps-collage ${isLive ? 'st-pulse ps-collage--live' : ''}`}>
      {rotateQuadrants(picked, turns).map((track, slot) => (
        <motion.span
          key={track.id}
          layout
          transition={SPRING.soft}
          className="ps-collage__tile"
          data-now={isLive && track.albumId === currentTrack.albumId}
          style={{
            ['--ps-x' as string]: slot % 2 === 0 ? -1 : 1,
            ['--ps-y' as string]: slot < 2 ? -1 : 1,
          }}
        >
          <img src={trackCoverUrl(track, '512') ?? ''} alt="" />
        </motion.span>
      ))}
    </span>
  );
}
