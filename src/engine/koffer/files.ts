import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const NAME_BYTES = 120;
/** Zusammen mit den Codecs FLAC und WAV alles, was der Server ungekürzt hat. */
const LOSSLESS = new Set([
  'AIFF',
  'ALAC',
  'APE',
  'DFF',
  'DSD',
  'DSF',
  'WAVPACK',
]);
const ENDINGS: Record<string, string> = { aac: 'm4a', vorbis: 'ogg' };

/** Ein Name, den auch eine SD-Karte mit FAT annimmt. */
export function safeName(text: string, fallback: string): string {
  let name = text
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  while (Buffer.byteLength(name) > NAME_BYTES) {
    name = [...name].slice(0, -1).join('');
  }
  name = name.replace(/^\.+|[. ]+$/g, '');
  return name || fallback;
}

export function isLossless(codec: string, container: string): boolean {
  return (
    codec === 'flac' || codec === 'wav' || LOSSLESS.has(container.toUpperCase())
  );
}

export function endingOf(filePath: string, codec: string): string {
  const own = /\.([a-z0-9]{2,5})$/i.exec(filePath)?.[1];
  return own?.toLowerCase() ?? ENDINGS[codec] ?? codec;
}

/**
 * Spielzeit einer Ogg-Datei mit Opus. Bricht der Server beim Umwandeln ab, endet
 * die Antwort wie eine fertige; erst hier fällt auf, dass die Hälfte fehlt.
 */
export async function opusLength(file: string): Promise<number> {
  const handle = await fs.promises.open(file);
  try {
    const { size } = await handle.stat();
    const tail = Buffer.alloc(Math.min(size, 131_072));
    await handle.read(tail, 0, tail.length, size - tail.length);
    const page = tail.lastIndexOf('OggS');
    return page < 0 || page + 14 > tail.length
      ? 0
      : Number(tail.readBigInt64LE(page + 6)) / 48;
  } finally {
    await handle.close();
  }
}

/** Umgewandelte Titel kommen ohne Angaben. Der Ton selbst bleibt dabei unberührt. */
export function writeTags(
  from: string,
  to: string,
  tags: Record<string, string | number | null | undefined>,
): Promise<void> {
  const values = Object.entries(tags)
    .filter(([, value]) => value !== null && value !== undefined)
    .flatMap(([name, value]) => [
      '-metadata:s:a:0',
      `${name}=${String(value)}`,
    ]);
  return new Promise((resolve, reject) => {
    const child = spawn(
      'ffmpeg',
      ['-loglevel', 'error', '-nostdin', '-y', '-i', from, '-map', '0:a', '-c', 'copy', ...values, '-f', 'ogg', to],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg endete mit ${String(code)}`));
    });
  });
}

/** Löscht einen Titel samt Songtext und räumt leere Ordner bis `root` weg. */
export async function removeSong(file: string, root: string): Promise<void> {
  const stem = file.slice(0, -path.extname(file).length);
  await Promise.all(
    [file, `${stem}.lrc`, `${stem}.txt`].map((name) =>
      fs.promises.rm(name, { force: true }),
    ),
  );
  let folder = path.dirname(file);
  while (folder.startsWith(root + path.sep)) {
    const left = await fs.promises.readdir(folder).catch(() => []);
    if (left.some((name) => !/^cover\.(?:jpg|png|webp)$/.test(name))) return;
    await fs.promises.rm(folder, { recursive: true, force: true });
    folder = path.dirname(folder);
  }
}
