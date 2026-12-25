import {
  AnimatePresence,
  motion,
  Reorder,
  useDragControls,
  useMotionValue,
  useTransform,
} from 'motion/react';
import { memo, type ReactNode, useRef, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { CloseIcon, QueueListIcon } from '../../components/StudioIcons.js';
import {
  Button,
  ConfirmDialog,
  Cover,
  EmptyState,
  useToast,
} from '../../design-system/components.js';
import { formatDurationSeconds } from '../../design-system/theme.js';
import type { QueueItem, QueueState } from '../../player/queue.js';
import { GripIcon, RepeatIcon, ShuffleIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';

export interface QueuePanelProps {
  queue: QueueState;
  nextItem: QueueItem | null;
  crossfadeSeconds: number;
  onSelectIndex: (index: number) => void;
  onMoveItem: (fromIndex: number, toIndex: number) => void;
  onRemoveItem: (queueItemId: string) => void;
  onClearQueue: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
}

function QueueModeButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
      whileTap={{ scale: 0.86 }}
      transition={SPRING.bouncy}
      className="st-focus flex h-11 w-11 cursor-pointer items-center justify-center rounded-full"
      style={{
        color: active ? 'var(--st-bg)' : 'var(--st-text)',
        background: active ? 'var(--st-text)' : 'var(--st-fill)',
        transition: 'background 240ms ease, color 240ms ease',
      }}
    >
      {children}
    </motion.button>
  );
}

function QueueItemButton({
  item,
  active = false,
  isNext = false,
  onPlay,
}: {
  item: QueueItem;
  active?: boolean;
  isNext?: boolean;
  onPlay: () => void;
}) {
  const artist = item.artistCredit ?? 'Unbekannter Künstler';
  return (
    <button
      type="button"
      onClick={onPlay}
      aria-label={`${item.track.title} von ${artist} abspielen${isNext ? ' (nächster Titel)' : ''}`}
      className="st-focus flex min-h-[60px] w-full min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl px-2 text-left"
    >
      <Cover
        title={item.track.title}
        subtitle={artist}
        src={
          item.track.coverArtPath
            ? sonoraApi.getCoverUrl(item.track.id, '128')
            : null
        }
        size="sm"
        className="h-11 w-11 rounded-lg"
      />
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-[15px] font-medium ${
            active ? 'text-[var(--st-accent)]' : ''
          }`}
        >
          {item.track.title}
        </span>
        <span className="block truncate text-[13px] text-[var(--st-text-2)]">
          {artist}
        </span>
      </span>
    </button>
  );
}

/** Zeile: am Griff ziehen sortiert, nach links wischen entfernt. */
function QueueRow({
  item,
  isNext,
  onPlay,
  onRemove,
  onMove,
  onDragEnd,
}: {
  item: QueueItem;
  isNext: boolean;
  onPlay: () => void;
  onRemove: () => void;
  onMove: (delta: -1 | 1) => void;
  onDragEnd: () => void;
}) {
  const controls = useDragControls();
  const swipeX = useMotionValue(0);
  // Loslassen nach dem Wischen darf den Titel nicht zusätzlich abspielen.
  const swipedAtRef = useRef(0);
  const removeOpacity = useTransform(swipeX, [-90, -20], [1, 0]);

  return (
    <Reorder.Item
      value={item}
      dragListener={false}
      dragControls={controls}
      onDragEnd={onDragEnd}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -80, transition: { duration: 0.18 } }}
      whileDrag={{
        scale: 1.03,
        zIndex: 5,
        backgroundColor: 'rgba(70, 70, 76, 0.92)',
        boxShadow: '0 18px 40px -12px rgba(0,0,0,0.6)',
      }}
      transition={SPRING.snappy}
      className="relative rounded-xl"
    >
      <motion.span
        aria-hidden="true"
        style={{ opacity: removeOpacity }}
        className="absolute inset-y-1 right-0 flex items-center rounded-xl px-4 text-[13px] font-semibold text-[var(--sn-danger)]"
      >
        Entfernen
      </motion.span>
      <motion.div
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: 0.7, right: 0 }}
        style={{ x: swipeX }}
        onDrag={(_, info) => {
          if (Math.abs(info.offset.x) > 6) swipedAtRef.current = Date.now();
        }}
        onClickCapture={(event) => {
          if (Date.now() - swipedAtRef.current < 350) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onDragEnd={(_, info) => {
          if (info.offset.x < -90 || info.velocity.x < -600) {
            triggerHapticFeedback(12);
            onRemove();
          }
        }}
        className="relative flex touch-pan-y items-center"
      >
        <QueueItemButton item={item} isNext={isNext} onPlay={onPlay} />
        <button
          type="button"
          onClick={onRemove}
          aria-label={`${item.track.title} entfernen`}
          className="st-focus hidden h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--st-text-2)] [@media(hover:hover)]:flex"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label={`${item.track.title} verschieben. Pfeiltasten hoch und runter, Entfernen löscht.`}
          onPointerDown={(event) => {
            event.stopPropagation();
            controls.start(event);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault();
              onMove(event.key === 'ArrowUp' ? -1 : 1);
            } else if (event.key === 'Delete' || event.key === 'Backspace') {
              event.preventDefault();
              onRemove();
            }
          }}
          data-queue-grip="true"
          className="st-focus flex h-12 w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-full text-[var(--st-text-2)]"
        >
          <GripIcon size={20} />
        </button>
      </motion.div>
    </Reorder.Item>
  );
}

export const QueuePanel = memo(function QueuePanel({
  queue,
  nextItem,
  crossfadeSeconds,
  onSelectIndex,
  onMoveItem,
  onRemoveItem,
  onClearQueue,
  onToggleShuffle,
  onCycleRepeat,
}: QueuePanelProps) {
  const { pushToast } = useToast();
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [isSavingPlaylist, setIsSavingPlaylist] = useState(false);

  const upcomingItems =
    queue.currentIndex >= 0 ? queue.items.slice(queue.currentIndex + 1) : [];

  async function handleSaveQueueAsPlaylist() {
    if (queue.items.length === 0 || isSavingPlaylist) return;
    setIsSavingPlaylist(true);
    try {
      const dateLabel = new Date().toLocaleDateString('de-DE');
      const name = `Warteschlange · ${dateLabel}`;
      const { playlist } = await sonoraApi.createPlaylist({
        name,
        isPublic: false,
      });
      const seen = new Set<string>();
      let added = 0;
      for (const item of queue.items) {
        if (seen.has(item.track.id)) continue;
        seen.add(item.track.id);
        await sonoraApi.addPlaylistTrack(playlist.id, item.track.id);
        added += 1;
      }
      pushToast(
        `Playlist „${playlist.name}“ gespeichert (${String(added)} Titel)`,
        'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Warteschlange konnte nicht als Playlist gespeichert werden',
        'danger',
      );
    } finally {
      setIsSavingPlaylist(false);
    }
  }

  function handleClearUpcoming() {
    for (const item of upcomingItems) {
      onRemoveItem(item.queueItemId);
    }
    pushToast(
      `${String(upcomingItems.length)} kommende Titel aus der Warteschlange entfernt`,
      'info',
    );
  }

  const [draft, setDraft] = useState<QueueItem[] | null>(null);
  const orderedUpcoming = draft ?? upcomingItems;
  const currentItem = queue.items[queue.currentIndex] ?? null;
  const playedItems = queue.items.slice(0, Math.max(0, queue.currentIndex));

  // Erst beim Loslassen übernehmen, damit die Warteschlange nicht flackert.
  function commitDrag(queueItemId: string) {
    if (!draft) return;
    const from = queue.items.findIndex((i) => i.queueItemId === queueItemId);
    const target = draft.findIndex((i) => i.queueItemId === queueItemId);
    setDraft(null);
    const to = queue.currentIndex + 1 + target;
    if (from >= 0 && target >= 0 && from !== to) {
      triggerHapticFeedback(8);
      onMoveItem(from, to);
    }
  }

  const upcomingSec = upcomingItems.reduce(
    (sum, item) => sum + item.track.durationMs / 1000,
    0,
  );

  return (
    <div className="pb-4">
      <div className="mb-3 flex items-center justify-between gap-2 px-2">
        <div className="min-w-0">
          <h3 className="st-display text-[22px] font-bold">Als Nächstes</h3>
          <p className="st-tabular text-[13px] text-[var(--st-text-2)]">
            {String(upcomingItems.length)} Titel,{' '}
            {formatDurationSeconds(Math.round(upcomingSec))}
            {crossfadeSeconds > 0
              ? `, ${String(crossfadeSeconds)} s Überblendung`
              : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <QueueModeButton
            label="Zufallswiedergabe umschalten"
            active={queue.shuffle}
            onClick={onToggleShuffle}
          >
            <ShuffleIcon size={19} />
          </QueueModeButton>
          <QueueModeButton
            label={`Wiederholen: ${
              queue.repeat === 'one'
                ? 'ein Titel'
                : queue.repeat === 'all'
                  ? 'alle'
                  : 'aus'
            }`}
            active={queue.repeat !== 'off'}
            onClick={onCycleRepeat}
          >
            <RepeatIcon size={19} />
          </QueueModeButton>
        </div>
      </div>

      {queue.items.length === 0 ? (
        <EmptyState
          title="Warteschlange ist leer"
          description="Wähle ein Album, einen Titel oder einen Radiosender aus, um die Wiedergabe zu starten."
          icon={<QueueListIcon className="w-5 h-5" />}
        />
      ) : (
        <>
          {upcomingItems.length === 0 ? (
            <p className="px-2 py-6 text-[15px] text-[var(--st-text-2)]">
              Danach kommt nichts mehr. Füge Titel über „Als Nächstes“ hinzu.
            </p>
          ) : (
            <Reorder.Group
              axis="y"
              values={orderedUpcoming}
              onReorder={setDraft}
              aria-label="Kommende Titel"
            >
              <AnimatePresence initial={false}>
                {orderedUpcoming.map((item) => {
                  const index = queue.items.findIndex(
                    (i) => i.queueItemId === item.queueItemId,
                  );
                  return (
                    <QueueRow
                      key={item.queueItemId}
                      item={item}
                      isNext={nextItem?.queueItemId === item.queueItemId}
                      onPlay={() => {
                        onSelectIndex(index);
                      }}
                      onRemove={() => {
                        onRemoveItem(item.queueItemId);
                      }}
                      onMove={(delta) => {
                        const to = index + delta;
                        if (to > queue.currentIndex && to < queue.items.length)
                          onMoveItem(index, to);
                      }}
                      onDragEnd={() => {
                        commitDrag(item.queueItemId);
                      }}
                    />
                  );
                })}
              </AnimatePresence>
            </Reorder.Group>
          )}

          <div className="mt-4 flex flex-wrap gap-2 px-2">
            <Button
              variant="secondary"
              disabled={isSavingPlaylist}
              onClick={() => {
                void handleSaveQueueAsPlaylist();
              }}
            >
              {isSavingPlaylist ? 'Speichere …' : 'Als Playlist sichern'}
            </Button>
            {upcomingItems.length > 0 ? (
              <Button variant="ghost" onClick={handleClearUpcoming}>
                Kommende entfernen
              </Button>
            ) : null}
            <Button
              variant="ghost"
              onClick={() => {
                setConfirmClearOpen(true);
              }}
            >
              Alles leeren
            </Button>
          </div>

          {playedItems.length > 0 || currentItem ? (
            <section className="mt-7">
              <h4 className="mb-1 px-2 text-[15px] font-semibold">
                Zuletzt aus dieser Liste
              </h4>
              <ul className="opacity-70">
                {[...playedItems, ...(currentItem ? [currentItem] : [])]
                  .map((item, idx) => ({ item, idx }))
                  .reverse()
                  .map(({ item, idx }) => (
                    <li key={item.queueItemId}>
                      <QueueItemButton
                        item={item}
                        active={idx === queue.currentIndex}
                        onPlay={() => {
                          onSelectIndex(idx);
                        }}
                      />
                    </li>
                  ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      <ConfirmDialog
        open={confirmClearOpen}
        title="Warteschlange wirklich leeren?"
        description={`Dadurch werden alle ${String(queue.items.length)} Titel aus der aktuellen Wiedergabeliste entfernt.`}
        confirmLabel="Warteschlange leeren"
        variant="danger"
        onConfirm={() => {
          setConfirmClearOpen(false);
          onClearQueue();
        }}
        onCancel={() => {
          setConfirmClearOpen(false);
        }}
      />
    </div>
  );
});
