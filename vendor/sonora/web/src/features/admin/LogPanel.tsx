import './admin.css';
import type { AuditLogEntry } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { ErrorState, Input, Skeleton } from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { SPRING } from '../../studio/motion.js';
import { dayLabel, describeLogEntry, type LogTopic } from './admin-model.js';

const TOPICS: readonly { id: LogTopic | 'all'; label: string }[] = [
  { id: 'all', label: 'Alles' },
  { id: 'music', label: 'Musik' },
  { id: 'people', label: 'Personen' },
  { id: 'access', label: 'Zugänge' },
  { id: 'settings', label: 'Einstellungen' },
];

interface LogRow {
  entry: AuditLogEntry;
  text: string;
  topic: LogTopic;
}

function LogLine({ row }: { row: LogRow }) {
  const [isOpen, setIsOpen] = useState(false);
  const { entry } = row;
  return (
    <motion.li layout="position" transition={SPRING.soft}>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => {
          setIsOpen((previous) => !previous);
        }}
        className="log-line"
      >
        <time dateTime={entry.createdAt} className="st-tabular text-[14px]">
          {new Date(entry.createdAt).toLocaleTimeString('de-DE', {
            hour: '2-digit',
            minute: '2-digit',
          })}
        </time>
        <span className="min-w-0">
          <span className="block text-[15px] font-medium">{row.text}</span>
          {isOpen ? (
            <span className="mt-1 block [overflow-wrap:anywhere] text-[13px] opacity-80">
              {[
                entry.ipAddress ? `Von ${entry.ipAddress}` : null,
                entry.action,
                Object.keys(entry.metadata).length > 0
                  ? JSON.stringify(entry.metadata)
                  : null,
              ]
                .filter(Boolean)
                .join(', ')}
            </span>
          ) : null}
        </span>
      </button>
    </motion.li>
  );
}

/** Protokoll: ein Papierstreifen, der aus dem Schlitz läuft. */
export function LogPanel() {
  const [topic, setTopic] = useState<LogTopic | 'all'>('all');
  const [search, setSearch] = useState('');
  const auditQuery = useQuery({
    queryKey: ['admin', 'audit'],
    queryFn: () => sonoraApi.adminListAuditLog(),
  });
  const usersQuery = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => sonoraApi.adminListUsers(),
  });
  const rows = useMemo<LogRow[]>(() => {
    const names = new Map(
      (usersQuery.data?.users ?? []).map((user) => [user.id, user.username]),
    );
    return (auditQuery.data?.auditLog ?? []).map((entry) => ({
      entry,
      ...describeLogEntry(entry, names),
    }));
  }, [auditQuery.data, usersQuery.data]);

  const needle = search.trim().toLowerCase();
  const visible = rows.filter(
    (row) =>
      (topic === 'all' || row.topic === topic) &&
      (!needle ||
        `${row.text} ${row.entry.action} ${row.entry.ipAddress ?? ''}`
          .toLowerCase()
          .includes(needle)),
  );
  const now = new Date();
  const days = new Map<string, LogRow[]>();
  for (const row of visible) {
    const day = dayLabel(row.entry.createdAt, now);
    days.set(day, [...(days.get(day) ?? []), row]);
  }

  return (
    <div className="space-y-6">
      <div className="max-w-[760px] space-y-4">
        <Input
          label="Protokoll durchsuchen"
          hideLabel
          type="search"
          placeholder="Person, Mediathek oder IP-Adresse"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
        <FilterChips
          label="Worum es geht"
          value={topic}
          options={TOPICS}
          onChange={setTopic}
        />
      </div>
      {auditQuery.isError ? (
        <ErrorState
          title="Das Protokoll ist gerade nicht erreichbar"
          onRetry={() => {
            void auditQuery.refetch();
          }}
        />
      ) : auditQuery.isLoading ? (
        <Skeleton variant="row" count={5} />
      ) : (
        <div className="mx-[14px] sm:mx-0 sm:pl-[14px]">
          <div className="log-slot" aria-hidden="true" />
          <div className="-mt-[7px] overflow-hidden">
            <AnimatePresence mode="wait" initial>
              <motion.div
                key={topic}
                initial={{ y: '-100%' }}
                animate={{ y: 0 }}
                exit={{ y: '-100%', transition: { duration: 0.22 } }}
                transition={{ type: 'spring', stiffness: 60, damping: 17 }}
                className="log-paper"
              >
                {visible.length === 0 ? (
                  <p className="py-8 text-[15px]">
                    Dazu steht nichts im Protokoll.
                  </p>
                ) : (
                  [...days].map(([day, dayRows]) => (
                    <section key={day} aria-label={day}>
                      <h2 className="st-display pb-2 pt-7 text-[22px] font-extrabold">
                        {day}
                      </h2>
                      <ul>
                        {dayRows.map((row) => (
                          <LogLine key={row.entry.id} row={row} />
                        ))}
                      </ul>
                    </section>
                  ))
                )}
                {rows.length >= 100 && visible.length > 0 ? (
                  <p className="pt-5 text-[14px]">
                    Hier stehen die letzten 100 Ereignisse.
                  </p>
                ) : null}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      )}
    </div>
  );
}
