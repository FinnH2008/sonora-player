import { LOOP_SECONDS } from './share-cards.js';

const VIDEO_TYPES = [
  'video/mp4;codecs=avc1.42E01F',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm',
] as const;

/** Bestes Videoformat dieses Browsers. MP4 zuerst, das nimmt jede App an. */
export function resolveVideoType(
  isSupported: (type: string) => boolean,
): string | null {
  return VIDEO_TYPES.find((type) => isSupported(type)) ?? null;
}

export function supportedVideoType(): string | null {
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof HTMLCanvasElement.prototype.captureStream !== 'function'
  ) {
    return null;
  }
  return resolveVideoType((type) => MediaRecorder.isTypeSupported(type));
}

/** Nimmt genau einen Durchlauf der Bewegung auf. `null`, wenn es nicht klappt. */
export function recordCard(
  canvas: HTMLCanvasElement,
  type: string,
  signal: AbortSignal,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    const stream = canvas.captureStream(30);
    const stopTracks = () => {
      for (const track of stream.getTracks()) track.stop();
    };
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: type,
        videoBitsPerSecond: 8_000_000,
      });
    } catch {
      stopTracks();
      resolve(null);
      return;
    }
    const parts: Blob[] = [];
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop();
    };
    const timer = window.setTimeout(stop, LOOP_SECONDS * 1000);
    signal.addEventListener('abort', stop, { once: true });
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) parts.push(event.data);
    };
    const finish = (isGood: boolean) => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      stopTracks();
      resolve(
        isGood && !signal.aborted && parts.length > 0
          ? new Blob(parts, { type: type.split(';')[0] ?? type })
          : null,
      );
    };
    recorder.onstop = () => {
      finish(true);
    };
    recorder.onerror = () => {
      finish(false);
    };
    recorder.start(500);
  });
}

export type ShareOutcome = 'shared' | 'saved' | 'cancelled';

export function canShareFile(file: File): boolean {
  return (
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  );
}

/**
 * Öffnet das Teilen-Menü des Geräts. Das gibt es nur über HTTPS; sonst wird
 * die Datei heruntergeladen.
 */
export async function shareOrSave(file: File): Promise<ShareOutcome> {
  if (canShareFile(file)) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
  return 'saved';
}
