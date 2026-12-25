import {
  AnimatePresence,
  motion,
  Reorder,
  useDragControls,
} from 'motion/react';
import { useState } from 'react';
import { Cover } from '../design-system/components.js';
import { moveItem } from '../features/playlists/playlist-helpers.js';
import { triggerHapticFeedback } from '../utils/gestures.js';
import { GripIcon } from './icons.js';
import { SPRING } from './motion.js';

export interface EditableRow {
  id: string;
  title: string;
  subtitle: string;
  src: string | null;
  round?: boolean | undefined;
}

/** Bringt Einträge in die Reihenfolge der IDs aus `onReorder`. */
export function sortByIds<T>(
  items: readonly T[],
  ids: readonly string[],
  idOf: (item: T) => string,
): T[] {
  const byId = new Map(items.map((item) => [idOf(item), item]));
  return ids.flatMap((id) => {
    const item = byId.get(id);
    return item === undefined ? [] : [item];
  });
}

/** Zeile im Bearbeiten-Modus: links entfernen, rechts am Griff verschieben. */
function EditRow({
  row,
  onRemove,
  onMove,
  onDragEnd,
}: {
  row: EditableRow;
  onRemove: () => void;
  onMove: (delta: -1 | 1) => void;
  onDragEnd: () => void;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={row.id}
      dragListener={false}
      dragControls={controls}
      onDragEnd={onDragEnd}
      exit={{ opacity: 0, x: -60, transition: { duration: 0.18 } }}
      whileDrag={{
        scale: 1.02,
        zIndex: 5,
        backgroundColor: 'var(--st-raised)',
        boxShadow: '0 18px 40px -12px rgba(0,0,0,0.5)',
      }}
      transition={SPRING.snappy}
      className="relative flex min-h-[60px] items-center gap-1 rounded-xl"
    >
      <motion.button
        type="button"
        onClick={onRemove}
        aria-label={`${row.title} entfernen`}
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        whileTap={{ scale: 0.8 }}
        transition={SPRING.bouncy}
        className="st-focus flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full"
      >
        <span
          aria-hidden="true"
          className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--sn-danger)]"
        >
          <span className="h-[2.5px] w-2.5 rounded-full bg-[#ffffff]" />
        </span>
      </motion.button>
      <Cover
        title={row.title}
        subtitle={row.subtitle}
        src={row.src}
        size="sm"
        className={`h-11 w-11 ${row.round ? 'rounded-full' : 'rounded-lg'}`}
      />
      <span className="ml-2 min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium">
          {row.title}
        </span>
        <span className="block truncate text-[13px] text-[var(--st-text-2)]">
          {row.subtitle}
        </span>
      </span>
      <button
        type="button"
        aria-label={`${row.title} verschieben. Pfeiltasten hoch und runter.`}
        onPointerDown={(event) => {
          controls.start(event);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            onMove(event.key === 'ArrowUp' ? -1 : 1);
          }
        }}
        data-playlist-grip="true"
        className="st-focus flex h-12 w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-full text-[var(--st-text-2)]"
      >
        <GripIcon size={20} />
      </button>
    </Reorder.Item>
  );
}

/** Liste zum Sortieren und Entfernen, für Playlists und Sammlungen. */
export function EditableList({
  label,
  rows,
  onRemove,
  onReorder,
}: {
  label: string;
  rows: readonly EditableRow[];
  onRemove: (id: string) => void;
  onReorder: (ids: string[]) => void;
}) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const savedIds = rows.map((row) => row.id);
  const ids = draft ?? savedIds;
  if (rows.length === 0) return null;
  return (
    <Reorder.Group
      axis="y"
      values={ids}
      onReorder={setDraft}
      aria-label={label}
    >
      <AnimatePresence initial={false}>
        {sortByIds(rows, ids, (row) => row.id).map((row, index) => (
          <EditRow
            key={row.id}
            row={row}
            onRemove={() => {
              onRemove(row.id);
            }}
            onMove={(delta) => {
              const to = index + delta;
              if (to >= 0 && to < savedIds.length) {
                onReorder(moveItem(savedIds, index, to));
              }
            }}
            onDragEnd={() => {
              if (!draft) return;
              setDraft(null);
              if (draft.some((id, i) => id !== savedIds[i])) {
                triggerHapticFeedback(8);
                onReorder(draft);
              }
            }}
          />
        ))}
      </AnimatePresence>
    </Reorder.Group>
  );
}
