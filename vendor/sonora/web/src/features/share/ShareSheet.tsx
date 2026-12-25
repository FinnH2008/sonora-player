import type { ListeningStatsResponse, Track } from '@sonora/core';
import { lazy, Suspense } from 'react';
import { Sheet } from '../../design-system/Sheet.js';

const ShareBody = lazy(async () => ({
  default: (await import('./ShareBody.js')).ShareBody,
}));

export type ShareSubject =
  | {
      kind: 'track';
      track: Track;
      artist: string;
      /** Zeile, die beim Öffnen gerade gesungen wird. */
      lineIndex?: number;
    }
  | { kind: 'year'; review: ListeningStatsResponse['yearInReview'] };

/** Macht aus einem Lied oder dem Musikjahr eine Karte zum Verschicken. */
export function ShareSheet({
  subject,
  onClose,
}: {
  subject: ShareSubject | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={subject !== null} title="Teilen" onClose={onClose}>
      {subject ? (
        <Suspense fallback={<div className="h-[min(72dvh,660px)]" />}>
          <ShareBody subject={subject} />
        </Suspense>
      ) : null}
    </Sheet>
  );
}
