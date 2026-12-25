import type { JobProgress, LibraryPublicSummary } from '@sonora/core';

/** Einlese-Status, wie ihn die Kopfleiste als Fortschritt zeigt. */
export interface LiveIngestStatusPillInfo {
  running: boolean;
  scanRunning: boolean;
  discoveredCount: number;
  enrichedCount: number;
  totalActiveTracks: number;
  currentTrackTitle?: string | null | undefined;
  progress?: JobProgress | null | undefined;
}

/* ==========================================================================
   Mediathek-Umschalter (bei mehreren Mediatheken)
   ========================================================================== */
export function LibrarySwitcherBar({
  libraries,
  selectedLibraryId,
  onSelectLibrary,
}: {
  libraries: readonly LibraryPublicSummary[];
  selectedLibraryId: string | undefined;
  onSelectLibrary: (libraryId: string | undefined) => void;
}) {
  return (
    <div
      role="region"
      aria-label="Mediathek-Filter"
      className="mb-5 flex items-center gap-1.5 overflow-x-auto pb-1"
    >
      <button
        type="button"
        aria-pressed={selectedLibraryId === undefined}
        onClick={() => {
          onSelectLibrary(undefined);
        }}
        className={`sn-filter-pill ${
          selectedLibraryId === undefined ? 'sn-filter-pill--active' : ''
        }`}
      >
        Alle Mediatheken
      </button>
      {libraries.map((lib) => {
        const isSelected = selectedLibraryId === lib.id;
        return (
          <button
            key={lib.id}
            type="button"
            aria-pressed={isSelected}
            title={lib.name}
            onClick={() => {
              onSelectLibrary(lib.id);
            }}
            className={`sn-filter-pill ${
              isSelected ? 'sn-filter-pill--active' : ''
            }`}
          >
            <span className="truncate max-w-[12rem]">{lib.name}</span>
            <span className="sn-tabular opacity-70">
              {String(lib.trackCount)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
