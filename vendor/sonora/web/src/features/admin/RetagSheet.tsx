import type { EnrichmentStatus } from '@sonora/core';
import { Button, Sheet } from '../../design-system/components.js';

type RetagStatus = Pick<EnrichmentStatus, 'albums'>;

const STEPS = [
  {
    title: 'Dateien lesen',
    text: 'Titel, Künstler, Cover und Kennungen kommen frisch aus deinen Dateien.',
  },
  {
    title: 'Alben zusammenführen',
    text: 'Was in Teile zerfallen ist, wird wieder ein Album. Sampler erkennt Sonora an ihren Künstlern.',
  },
  {
    title: 'Mit MusicBrainz vergleichen',
    text: 'Name, Reihenfolge und Länge aller Titel müssen passen. Im Zweifel ändert Sonora nichts.',
  },
] as const;

/** Erklärt vor dem Start, was beim Neu-Taggen passiert. */
export function RetagSheet({
  open,
  enrichment,
  onClose,
  onRetag,
  onReadFiles,
}: {
  open: boolean;
  enrichment: RetagStatus | undefined;
  onClose: () => void;
  onRetag: () => void;
  onReadFiles: () => void;
}) {
  const albums = enrichment?.albums;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Alles neu taggen"
      subtitle={
        albums && albums.matched > 0
          ? `${albums.matched.toLocaleString('de-DE')} von ${albums.total.toLocaleString('de-DE')} Alben sind bestätigt`
          : 'Einmal durch die ganze Mediathek'
      }
      footer={
        <div className="space-y-2 px-5 pb-[max(1rem,var(--sn-safe-bottom))] pt-3 sm:px-6">
          <Button fullWidth onClick={onRetag}>
            Neu taggen
          </Button>
          <Button fullWidth variant="ghost" onClick={onReadFiles}>
            Nur die Dateien neu lesen
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {albums?.problem ? (
          <p role="status" className="text-[15px] font-semibold">
            {`Beim letzten Mal abgebrochen: ${albums.problem}`}
          </p>
        ) : null}
        <ol className="space-y-4">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex gap-4">
              <span
                aria-hidden="true"
                className="st-display st-tabular w-6 shrink-0 text-[26px] leading-none text-[var(--st-text-2)]"
              >
                {index + 1}
              </span>
              <span className="block">
                <span className="block text-[17px] font-semibold leading-tight">
                  {step.title}
                </span>
                <span className="mt-1 block text-[15px] leading-snug text-[var(--st-text-2)]">
                  {step.text}
                </span>
              </span>
            </li>
          ))}
        </ol>
        <p className="text-[15px] leading-relaxed text-[var(--st-text-2)]">
          Was du von Hand geändert hast, bleibt. Deine Dateien rührt Sonora
          nicht an. MusicBrainz erlaubt eine Anfrage pro Sekunde, 100 Alben
          dauern deshalb etwa 10 Minuten. Du kannst dabei weiter Musik hören.
        </p>
      </div>
    </Sheet>
  );
}
