import fs from 'node:fs';
import path from 'node:path';

export interface FixtureTags {
  TIT2?: string;
  TPE1?: string;
  TPE2?: string;
  TALB?: string;
  TRCK?: string;
  TPOS?: string;
  TYER?: string;
  TCON?: string;
}

/** Ein Pixel, damit es ein echtes PNG ist. */
export const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function frame(id: string, data: Buffer): Buffer {
  const head = Buffer.alloc(10);
  head.write(id, 'latin1');
  head.writeUInt32BE(data.length, 4);
  return Buffer.concat([head, data]);
}

function id3(tags: FixtureTags, withPicture: boolean): Buffer {
  const frames = Object.entries(tags).map(([id, value]) =>
    frame(
      id,
      Buffer.concat([
        Buffer.from([1, 0xff, 0xfe]),
        Buffer.from(String(value), 'utf16le'),
      ]),
    ),
  );
  if (withPicture) {
    frames.push(
      frame(
        'APIC',
        Buffer.concat([Buffer.from('\0image/png\0\x03\0', 'latin1'), PIXEL]),
      ),
    );
  }
  const body = Buffer.concat(frames);
  const head = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]);
  for (let index = 0; index < 4; index += 1) {
    head[6 + index] = (body.length >> (7 * (3 - index))) & 0x7f;
  }
  return Buffer.concat([head, body]);
}

function chunk(id: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(id, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
}

/** Ein selbst erzeugter Ton als WAV mit ID3-Angaben. */
export function makeSong(
  tags: FixtureTags,
  { seconds = 1, picture = false, hertz = 440 } = {},
): Buffer {
  const rate = 8000;
  const samples = Buffer.alloc(Math.round(rate * seconds) * 2);
  for (let index = 0; index < samples.length / 2; index += 1) {
    samples.writeInt16LE(
      Math.round(Math.sin((index / rate) * Math.PI * 2 * hertz) * 9000),
      index * 2,
    );
  }
  const format = Buffer.alloc(16);
  format.writeUInt16LE(1, 0);
  format.writeUInt16LE(1, 2);
  format.writeUInt32LE(rate, 4);
  format.writeUInt32LE(rate * 2, 8);
  format.writeUInt16LE(2, 12);
  format.writeUInt16LE(16, 14);
  const content = Buffer.concat([
    Buffer.from('WAVE'),
    chunk('fmt ', format),
    chunk('id3 ', id3(tags, picture)),
    chunk('data', samples),
  ]);
  return chunk('RIFF', content);
}

export function writeSong(
  file: string,
  tags: FixtureTags,
  options?: Parameters<typeof makeSong>[1],
): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, makeSong(tags, options));
}

/** Eine kleine AIFF-Datei mit einem Ton: Chromium spielt so etwas nicht. */
export function writeAiff(file: string, seconds: number): void {
  const rate = 44_100;
  const frames = rate * seconds;
  const sound = Buffer.alloc(8 + frames * 2);
  for (let i = 0; i < frames; i += 1) {
    sound.writeInt16BE(
      Math.round(9000 * Math.sin((2 * Math.PI * 330 * i) / rate)),
      8 + i * 2,
    );
  }
  const common = Buffer.alloc(18);
  common.writeInt16BE(1, 0);
  common.writeUInt32BE(frames, 2);
  common.writeInt16BE(16, 6);
  // 44 100 als Gleitkommazahl mit 80 Bit.
  common.writeUInt16BE(16_383 + 15, 8);
  common.writeUInt32BE(rate * 2 ** 16, 10);
  const chunk = (name: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.write(name, 0, 'latin1');
    head.writeUInt32BE(body.length, 4);
    return Buffer.concat([head, body]);
  };
  const body = Buffer.concat([
    Buffer.from('AIFF', 'latin1'),
    chunk('COMM', common),
    chunk('SSND', sound),
  ]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, chunk('FORM', body));
}
