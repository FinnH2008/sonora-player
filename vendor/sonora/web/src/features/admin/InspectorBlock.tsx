import type { LibraryInspectorResponse } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  Button,
  ErrorState,
  Skeleton,
} from '../../design-system/components.js';
import { CountUp } from '../../studio/CountUp.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { AdminBlock } from './AdminBlock.js';
import { titles } from './admin-model.js';

type Finding = 'covers' | 'duplicates' | 'fake' | 'unknown';

const LIMIT = 50;

const FINDINGS: readonly { id: Finding; label: string; clean: string }[] = [
  {
    id: 'covers',
    label: 'Alben ohne Cover',
    clean: 'Jedes Album hat ein Cover.',
  },
  {
    id: 'duplicates',
    label: 'Doppelte Titel',
    clean: 'Kein Titel ist doppelt vorhanden.',
  },
  {
    id: 'fake',
    label: 'Falsche Verlustfreie',
    clean: 'Keine hochgerechneten Dateien gefunden.',
  },
  {
    id: 'unknown',
    label: 'Nicht zugeordnet',
    clean: 'Alle Titel sind in MusicBrainz gefunden.',
  },
];

interface FindingRow {
  key: string;
  title: string;
  lines: string[];
  href?: string;
}

function countOf(
  summary: LibraryInspectorResponse['summary'],
  id: Finding,
): number {
  if (id === 'covers') return summary.missingCoverAlbums;
  if (id === 'duplicates') return summary.duplicateGroups;
  if (id === 'fake') return summary.fakeLosslessTracks;
  return summary.unmatchedTracks;
}

function rowsOf(data: LibraryInspectorResponse, id: Finding): FindingRow[] {
  if (id === 'covers') {
    return data.missingCoverAlbums.map((album) => ({
      key: album.id,
      title: album.title,
      lines: [
        [
          album.releaseYear ? String(album.releaseYear) : null,
          titles(album.trackCount),
        ]
          .filter(Boolean)
          .join(', '),
      ],
      href: `#/albums/${encodeURIComponent(album.id)}`,
    }));
  }
  if (id === 'duplicates') {
    return data.duplicateGroups.map((group) => ({
      key: group.key,
      title: `${group.title} (${String(group.count)}×)`,
      lines: group.tracks.map(
        (track) =>
          `${track.filePath} (${track.codec.toUpperCase()}, ${(
            track.fileSizeBytes / 1_048_576
          ).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB)`,
      ),
    }));
  }
  if (id === 'fake') {
    return data.fakeLosslessTracks.map((track) => ({
      key: track.id,
      title: track.title,
      lines: [
        track.cutoffHz
          ? `${track.codec.toUpperCase()}, aber über ${(track.cutoffHz / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} kHz ist nichts zu hören`
          : track.codec.toUpperCase(),
      ],
    }));
  }
  return data.unmatchedTracks.map((track) => ({
    key: track.id,
    title: track.title,
    lines: [track.filePath],
  }));
}

/** Aufräumen: fehlende Cover, Doppeltes, Verdächtiges, Unbekanntes. */
export function InspectorBlock() {
  const [finding, setFinding] = useState<Finding>('covers');
  const query = useQuery({
    queryKey: ['admin', 'inspector'],
    queryFn: () => sonoraApi.getLibraryInspector(LIMIT),
  });
  const data = query.data;
  const rows = data ? rowsOf(data, finding) : [];
  const total = data ? countOf(data.summary, finding) : 0;

  return (
    <AdminBlock
      id="admin-inspector"
      title="Aufräumen"
      hint="Wo in deiner Sammlung etwas fehlt oder nicht stimmt."
    >
      {query.isError ? (
        <ErrorState
          title="Die Sammlung lässt sich gerade nicht prüfen"
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : !data ? (
        <Skeleton variant="row" count={3} />
      ) : (
        <div className="space-y-5">
          <div
            role="group"
            aria-label="Was prüfen?"
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          >
            {FINDINGS.map((item) => {
              const isActive = item.id === finding;
              const value = countOf(data.summary, item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => {
                    setFinding(item.id);
                  }}
                  className="st-focus relative min-h-[92px] cursor-pointer rounded-3xl p-4 text-left"
                >
                  {isActive ? (
                    <motion.span
                      layoutId="inspector-active"
                      aria-hidden="true"
                      transition={SPRING.snappy}
                      className="absolute inset-0 rounded-3xl bg-[var(--st-accent-soft)]"
                    />
                  ) : null}
                  <span
                    className={`relative block text-[30px] font-extrabold leading-none ${value === 0 ? 'text-[var(--st-text-3)]' : ''}`}
                  >
                    <CountUp value={value} />
                  </span>
                  <span className="relative mt-2 block text-[14px] leading-tight">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
          {rows.length === 0 ? (
            <p className="text-[15px] text-[var(--st-text-2)]">
              {FINDINGS.find((item) => item.id === finding)?.clean}
            </p>
          ) : (
            <ul
              key={finding}
              tabIndex={0}
              aria-label="Fundstellen"
              className="st-focus max-h-[420px] overflow-y-auto"
            >
              {rows.map((row, index) => (
                <motion.li
                  key={row.key}
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
                  className="border-b border-[var(--st-hairline)] py-3"
                >
                  {row.href ? (
                    <a
                      href={row.href}
                      className="st-focus text-[16px] font-semibold underline decoration-[var(--st-hairline-strong)] underline-offset-4"
                    >
                      {row.title}
                    </a>
                  ) : (
                    <p className="text-[16px] font-semibold">{row.title}</p>
                  )}
                  {row.lines.map((line) => (
                    <p
                      key={line}
                      className="[overflow-wrap:anywhere] text-[14px] text-[var(--st-text-2)]"
                    >
                      {line}
                    </p>
                  ))}
                </motion.li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              disabled={query.isFetching}
              onClick={() => {
                void query.refetch();
              }}
            >
              {query.isFetching ? 'Prüft' : 'Noch einmal prüfen'}
            </Button>
            {total > rows.length && rows.length > 0 ? (
              <span className="text-[14px] text-[var(--st-text-2)]">
                {`Die ersten ${String(rows.length)} von ${total.toLocaleString('de-DE')}`}
              </span>
            ) : null}
          </div>
        </div>
      )}
    </AdminBlock>
  );
}
