import { DEFAULT_APP_NAME } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { fetchHealth } from '../../api.js';
import { sonoraApi } from '../../client.js';
import {
  Button,
  SegmentedControl,
  useToast,
} from '../../design-system/components.js';
import { useCoverPalette } from '../../studio/CatalogParts.js';
import { BackIcon, ForwardIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { formatListeningDurationHuman } from '../history/stats-helpers.js';
import { shareFileName } from './card-text.js';
import type { ShareSubject } from './ShareSheet.js';
import {
  CARD_SIZES,
  drawShareCard,
  LOOP_SECONDS,
  type ShareCardModel,
  type ShareLook,
} from './share-cards.js';
import {
  canShareFile,
  recordCard,
  shareOrSave,
  supportedVideoType,
} from './share-export.js';

const TRACK_LOOKS: readonly { id: ShareLook; label: string }[] = [
  { id: 'vinyl', label: 'Platte' },
  { id: 'sound', label: 'Klang' },
  { id: 'strips', label: 'Wellen' },
  { id: 'line', label: 'Zeile' },
];
const YEAR_LOOKS: readonly { id: ShareLook; label: string }[] = [
  { id: 'year', label: 'Mein Jahr' },
];
const PREVIEW_WIDTH = 720;
/** So lange zählt die Platte beim Stillstand, damit das Bild gut aussieht. */
const STILL_SECOND = 4.4;
const MAX_COVER_PX = 1400;

type Format = keyof typeof CARD_SIZES;

/** Lädt das Cover als Bild für die Zeichenfläche. */
function useCoverImage(src: string | null): HTMLCanvasElement | null {
  const [image, setImage] = useState<{
    src: string;
    canvas: HTMLCanvasElement;
  } | null>(null);
  useEffect(() => {
    if (!src) return undefined;
    let isGone = false;
    const loader = new Image();
    loader.onload = () => {
      if (isGone) return;
      // Quadratisch zugeschnitten, große Scans kommen verkleinert an.
      const crop = Math.min(loader.naturalWidth, loader.naturalHeight);
      const side = Math.min(MAX_COVER_PX, crop);
      const canvas = document.createElement('canvas');
      canvas.width = side;
      canvas.height = side;
      canvas
        .getContext('2d')
        ?.drawImage(
          loader,
          (loader.naturalWidth - crop) / 2,
          (loader.naturalHeight - crop) / 2,
          crop,
          crop,
          0,
          0,
          side,
          side,
        );
      setImage({ src, canvas });
    };
    loader.src = src;
    return () => {
      isGone = true;
    };
  }, [src]);
  return image?.src === src ? image.canvas : null;
}

function useCardFonts(): boolean {
  const [isReady, setIsReady] = useState(false);
  useEffect(() => {
    let isGone = false;
    const done = () => {
      if (!isGone) setIsReady(true);
    };
    Promise.all([
      document.fonts.load("800 60px 'Inter Tight Variable'"),
      document.fonts.load("500 40px 'Inter Variable'"),
    ]).then(done, done);
    return () => {
      isGone = true;
    };
  }, []);
  return isReady;
}

export function ShareBody({ subject }: { subject: ShareSubject }) {
  const { pushToast } = useToast();
  const reduceMotion = useReducedMotion() ?? false;
  const looks = subject.kind === 'year' ? YEAR_LOOKS : TRACK_LOOKS;
  const [lookIndex, setLookIndex] = useState(0);
  const [format, setFormat] = useState<Format>('story');
  const [lineShift, setLineShift] = useState(0);
  const [recording, setRecording] = useState(false);
  const [video, setVideo] = useState<{ key: string; file: File } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const clockRef = useRef(0);
  const recordingRef = useRef<AbortController | null>(null);
  const look = looks[lookIndex]?.id ?? looks[0]?.id ?? 'vinyl';
  const size = CARD_SIZES[format];

  const top = subject.kind === 'year' ? subject.review.topTrack : null;
  const track = subject.kind === 'track' ? subject.track : (top?.track ?? null);
  const artist =
    subject.kind === 'track' ? subject.artist : (top?.artistName ?? '');
  const title = track?.title ?? 'Mein Musikjahr';
  const coverId = track?.coverArtPath ? (track.albumId ?? track.id) : null;
  const palette = useCoverPalette(
    coverId ? sonoraApi.getCoverUrl(coverId, '256') : null,
    title,
  );
  const cover = useCoverImage(
    coverId ? sonoraApi.getCoverUrl(coverId, 'original') : null,
  );
  const areFontsReady = useCardFonts();

  const lyricsQuery = useQuery({
    queryKey: ['lyrics', track?.id],
    queryFn: () => sonoraApi.getTrackLyrics(track?.id ?? ''),
    enabled: subject.kind === 'track' && track !== null,
  });
  const lyrics = lyricsQuery.data?.lyrics;
  const { lines, startLine } = useMemo(() => {
    const source = lyrics?.isSynced
      ? lyrics.lines.map((line) => line.text)
      : (lyrics?.rawLyrics ?? '').split(/\r?\n/);
    const wanted =
      subject.kind === 'track' ? Math.max(0, subject.lineIndex ?? 0) : 0;
    const texts: string[] = [];
    let start = 0;
    source.forEach((text, index) => {
      if (!text.trim()) return;
      if (index <= wanted) start = texts.length;
      texts.push(text.trim());
    });
    return { lines: texts, startLine: start };
  }, [lyrics, subject]);
  const lineIndex =
    lines.length > 0
      ? (((startLine + lineShift) % lines.length) + lines.length) % lines.length
      : 0;
  const line = lines[lineIndex] ?? null;

  const model = useMemo<ShareCardModel>(
    () => ({
      title,
      artist,
      cover,
      palette,
      peaks: track?.waveformPeaks ?? [],
      line,
      year:
        subject.kind === 'year'
          ? {
              year: subject.review.year,
              minutes: Math.max(
                1,
                Math.round(subject.review.totalListenMs / 60_000),
              ),
              rows: [
                {
                  label: 'Künstler des Jahres',
                  value: subject.review.topArtist?.artist.name ?? '',
                },
                { label: 'Titel des Jahres', value: top?.track.title ?? '' },
                { label: 'Genre', value: subject.review.topGenre ?? '' },
                {
                  label: 'Entdeckt',
                  value: `${String(subject.review.uniqueTracks)} Titel`,
                },
                {
                  label: 'Hörzeit',
                  value: formatListeningDurationHuman(
                    subject.review.totalListenMs,
                  ),
                },
              ].filter((row) => row.value !== ''),
            }
          : null,
    }),
    [title, artist, cover, palette, track, line, subject, top],
  );

  const healthQuery = useQuery({
    queryKey: ['healthz'],
    queryFn: fetchHealth,
    staleTime: Infinity,
  });
  const sender = healthQuery.data?.appName ?? DEFAULT_APP_NAME;
  const cardKey = `${look}-${format}-${line ?? ''}`;

  useEffect(() => {
    const canvas = canvasRef.current;
    const pen = canvas?.getContext('2d');
    if (!canvas || !pen) return undefined;
    canvas.width = PREVIEW_WIDTH;
    canvas.height = Math.round((PREVIEW_WIDTH * size.height) / size.width);
    const view = { width: canvas.width, height: canvas.height };
    let frame = 0;
    let last = performance.now();
    const paint = (now: number) => {
      clockRef.current += Math.min(0.1, (now - last) / 1000);
      last = now;
      drawShareCard(
        pen,
        view,
        look,
        model,
        reduceMotion && !recordingRef.current ? STILL_SECOND : clockRef.current,
        sender,
      );
      if (!reduceMotion || recordingRef.current) {
        frame = window.requestAnimationFrame(paint);
      }
    };
    frame = window.requestAnimationFrame(paint);
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [look, model, size, reduceMotion, sender, areFontsReady, recording]);

  useEffect(
    () => () => {
      recordingRef.current?.abort();
    },
    [cardKey],
  );

  const dragX = useMotionValue(0);
  const turn = useTransform(dragX, [-180, 0, 180], [-34, 0, 34]);
  function showLook(next: number, direction: number) {
    const wrapped = (next + looks.length) % looks.length;
    if (wrapped === lookIndex) return;
    triggerHapticFeedback(8);
    if (!reduceMotion) {
      dragX.set(direction * 180);
      animate(dragX, 0, SPRING.soft);
    }
    setLookIndex(wrapped);
  }

  async function deliver(file: File) {
    const outcome = await shareOrSave(file);
    if (outcome === 'saved')
      pushToast('Gespeichert unter Downloads', 'success');
  }

  async function shareImage() {
    setIsBusy(true);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const pen = canvas.getContext('2d');
    if (pen) drawShareCard(pen, size, look, model, STILL_SECOND, sender);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/png');
    });
    if (blob) {
      await deliver(
        new File([blob], shareFileName(title, 'png'), { type: 'image/png' }),
      );
    } else {
      pushToast('Das Bild konnte nicht erstellt werden', 'danger');
    }
    setIsBusy(false);
  }

  const videoType = useMemo(() => supportedVideoType(), []);
  const readyVideo = video?.key === cardKey ? video.file : null;

  async function makeVideo() {
    const canvas = canvasRef.current;
    if (!canvas || !videoType) return;
    const controller = new AbortController();
    recordingRef.current = controller;
    clockRef.current = 0;
    setRecording(true);
    const blob = await recordCard(canvas, videoType, controller.signal);
    recordingRef.current = null;
    setRecording(false);
    if (blob) {
      const extension = blob.type.includes('mp4') ? 'mp4' : 'webm';
      setVideo({
        key: cardKey,
        file: new File([blob], shareFileName(title, extension), {
          type: blob.type,
        }),
      });
      triggerHapticFeedback(14);
    } else if (!controller.signal.aborted) {
      pushToast('Das Video konnte nicht aufgenommen werden', 'danger');
    }
  }

  return (
    <div className="flex flex-col items-center gap-4 pb-1">
      <div
        className="relative flex w-full items-center justify-center"
        style={{ perspective: 1100 }}
      >
        <motion.div
          drag={looks.length > 1 && !recording ? 'x' : false}
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.55}
          onDragEnd={(_, info) => {
            const reach = info.offset.x + info.velocity.x * 0.12;
            if (Math.abs(reach) > 70) {
              showLook(lookIndex + (reach < 0 ? 1 : -1), reach < 0 ? 1 : -1);
            }
          }}
          style={{ x: dragX, rotateY: turn, touchAction: 'pan-y' }}
          initial={{ opacity: 0, scale: 0.7, rotateZ: -7 }}
          animate={{ opacity: 1, scale: 1, rotateZ: 0 }}
          transition={SPRING.bouncy}
          className="relative cursor-grab overflow-hidden rounded-[22px] shadow-[var(--st-shadow-hero)] active:cursor-grabbing"
        >
          <motion.canvas
            ref={canvasRef}
            role="img"
            aria-label={`Vorschau: ${title}`}
            initial={false}
            animate={{
              aspectRatio: `${String(size.width)} / ${String(size.height)}`,
            }}
            className="block h-[min(48dvh,470px)] w-auto max-w-full"
          />
          <AnimatePresence>
            {recording ? (
              <motion.span
                key="recording"
                aria-hidden="true"
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: LOOP_SECONDS, ease: 'linear' }}
                className="absolute inset-x-0 bottom-0 h-1 origin-left bg-[#f4f4f2]"
              />
            ) : null}
          </AnimatePresence>
        </motion.div>
      </div>

      {looks.length > 1 ? (
        <SegmentedControl
          ariaLabel="Aussehen der Karte"
          value={look}
          fullWidth
          onChange={(next) => {
            const index = looks.findIndex((item) => item.id === next);
            showLook(index, index > lookIndex ? 1 : -1);
          }}
          options={looks.map((item) => ({ value: item.id, label: item.label }))}
        />
      ) : null}

      {look === 'line' ? (
        lines.length > 0 ? (
          <div className="flex w-full items-center gap-2">
            <LineButton
              label="Vorherige Zeile"
              onClick={() => {
                setLineShift((shift) => shift - 1);
              }}
            >
              <BackIcon size={20} />
            </LineButton>
            <p className="min-w-0 flex-1 truncate text-center text-[15px]">
              {line}
            </p>
            <LineButton
              label="Nächste Zeile"
              onClick={() => {
                setLineShift((shift) => shift + 1);
              }}
            >
              <ForwardIcon size={20} />
            </LineButton>
          </div>
        ) : (
          <p className="text-[14px] text-[var(--st-text-2)]" role="status">
            {lyricsQuery.isLoading
              ? 'Songtext wird gesucht'
              : 'Kein Songtext gefunden, daher steht hier der Titel.'}
          </p>
        )
      ) : null}

      <SegmentedControl
        ariaLabel="Format"
        value={format}
        fullWidth
        onChange={setFormat}
        options={[
          { value: 'story', label: 'Hochformat' },
          { value: 'square', label: 'Quadrat' },
        ]}
      />

      <div className="flex w-full gap-2.5">
        <Button
          fullWidth
          disabled={isBusy || recording}
          onClick={() => {
            void shareImage();
          }}
        >
          Als Bild
        </Button>
        {videoType ? (
          <Button
            variant="secondary"
            fullWidth
            disabled={isBusy || recording}
            onClick={() => {
              if (readyVideo) void deliver(readyVideo);
              else void makeVideo();
            }}
          >
            {recording
              ? 'Wird aufgenommen'
              : readyVideo
                ? canShareFile(readyVideo)
                  ? 'Video teilen'
                  : 'Video sichern'
                : 'Als Video'}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function LineButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      onClick={onClick}
      whileTap={{ scale: 0.86 }}
      transition={SPRING.snappy}
      className="st-focus flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--st-fill)]"
    >
      {children}
    </motion.button>
  );
}
