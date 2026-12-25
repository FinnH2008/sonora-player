import {
  type OccasionId,
  occasionOn,
  type OccasionSummary,
} from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { sonoraApi } from '../../client.js';
import { ShelfHeading } from '../../studio/CatalogParts.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { occasionColors, OccasionScene } from './OccasionScene.js';

function useOccasions(
  libraryId: string | undefined,
  isEnabled = true,
): OccasionSummary[] {
  const query = useQuery({
    queryKey: ['catalog', 'occasions', libraryId ?? 'all'],
    queryFn: () => sonoraApi.listOccasions(libraryId),
    staleTime: 5 * 60_000,
    enabled: isEnabled,
  });
  return (query.data?.occasions ?? []).filter((entry) => entry.trackCount > 0);
}

function OccasionCard({
  occasion,
  index = 0,
  isWide = false,
  onOpen,
}: {
  occasion: OccasionSummary;
  index?: number;
  isWide?: boolean;
  onOpen: () => void;
}) {
  return (
    <motion.button
      type="button"
      data-theme="dark"
      onClick={onOpen}
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      whileTap={{ scale: isWide ? 0.98 : 0.96 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
      style={occasionColors(occasion.id)}
      className={`oc-card st-focus ${isWide ? 'oc-card--wide' : ''}`}
    >
      <OccasionScene id={occasion.id} />
      <span
        className={`relative block font-bold leading-tight ${isWide ? 'st-display text-[26px] sm:text-[32px]' : 'text-[17px]'}`}
      >
        {occasion.name}
      </span>
      {isWide ? (
        <span className="relative mt-1 block max-w-[58%] text-[15px] leading-snug text-white/80">
          {occasion.description}
        </span>
      ) : null}
      <span className="st-tabular relative mt-1 block text-[13px] text-white/75">
        {`${String(occasion.trackCount)} Titel`}
      </span>
    </motion.button>
  );
}

/** Alle Feste, zu denen die Mediathek etwas hat. Das nächste steht vorn. */
export function OccasionShelf({
  libraryId,
  onOpen,
}: {
  libraryId?: string | undefined;
  onOpen: (id: OccasionId) => void;
}) {
  const occasions = useOccasions(libraryId);
  if (occasions.length === 0) return null;
  const current = occasionOn(new Date());
  const sorted = [...occasions].sort(
    (a, b) => Number(b.id === current) - Number(a.id === current),
  );
  return (
    <section className="pt-4">
      <ShelfHeading title="Für Feste" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-4">
        {sorted.map((occasion, index) => (
          <OccasionCard
            key={occasion.id}
            occasion={occasion}
            index={index}
            onOpen={() => {
              onOpen(occasion.id);
            }}
          />
        ))}
      </div>
    </section>
  );
}

/** Startseite: nur in den Tagen rund um ein Fest. */
export function OccasionBanner({
  libraryId,
  onOpen,
}: {
  libraryId?: string | undefined;
  onOpen: (id: OccasionId) => void;
}) {
  const current = occasionOn(new Date());
  const occasions = useOccasions(libraryId, current !== null);
  const occasion = occasions.find((entry) => entry.id === current);
  if (!occasion) return null;
  return (
    <OccasionCard
      isWide
      occasion={occasion}
      onOpen={() => {
        onOpen(occasion.id);
      }}
    />
  );
}
