import type { Collection } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { toCollectionCard } from './collection-helpers.js';
import { CollectionFan } from './CollectionFan.js';

export function collectionDetailKey(id: string) {
  return ['collections', 'detail', id] as const;
}

export function describeItemCount(count: number): string {
  if (count === 0) return 'Noch leer';
  return `${String(count)} ${count === 1 ? 'Eintrag' : 'Einträge'}`;
}

/** Kachel einer Sammlung; lädt ihre Cover erst, wenn sie ins Bild kommt. */
export function CollectionTile({
  collection,
  index = 0,
  onOpen,
}: {
  collection: Collection;
  index?: number;
  onOpen: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const detailQuery = useQuery({
    queryKey: collectionDetailKey(collection.id),
    queryFn: () => sonoraApi.getCollection(collection.id),
    enabled: visible && collection.itemCount !== 0,
    staleTime: 60_000,
  });
  const cards =
    detailQuery.data?.items.flatMap((entry) => {
      const card = toCollectionCard(entry);
      return card ? [card] : [];
    }) ?? [];
  const isWaiting = collection.itemCount !== 0 && !detailQuery.data;
  return (
    <motion.button
      type="button"
      onClick={onOpen}
      onViewportEnter={() => {
        setVisible(true);
      }}
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      whileTap={{ scale: 0.95 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
      className="st-focus min-w-0 cursor-pointer rounded-[20px] text-left"
    >
      {isWaiting ? (
        <span aria-hidden="true" className="cl-fan block" />
      ) : (
        <CollectionFan cards={cards} max={5} spread={46} />
      )}
      <span className="mt-1 block truncate text-center text-[16px] font-semibold">
        {collection.name}
      </span>
      <span className="block truncate text-center text-[13px] text-[var(--st-text-2)]">
        {collection.itemCount === undefined
          ? 'Sammlung'
          : describeItemCount(collection.itemCount)}
      </span>
    </motion.button>
  );
}
