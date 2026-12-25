import fs from 'node:fs';
import { PassThrough, type Readable } from 'node:stream';
import { ValidationError } from '@sonora/core';

export const MAX_ZIP_FILES = 200;
// Reserve 64 MiB below the 4 GiB 32-bit ZIP offset ceiling for local/central headers
export const MAX_ZIP_TOTAL_BYTES = (4 * 1024 - 64) * 1024 * 1024;

export interface ZipFileEntry {
  /** Clean filename inside the ZIP archive (UTF-8, no path traversal). */
  archiveName: string;
  /** Canonical, verified absolute path on disk. */
  filePath: string;
  /** Exact file size in bytes (from fs.stat). */
  sizeBytes: number;
  /** File modification time. */
  mtime: Date;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function updateCrc32(crc: number, chunk: Buffer): number {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < chunk.length; i += 1) {
    const byte = chunk[i] ?? 0;
    const tableVal = CRC32_TABLE[(c ^ byte) & 0xff] ?? 0;
    c = tableVal ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

export function sanitizeArchiveFilename(raw: string): string {
  const withoutControls = Array.from(raw)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f;
    })
    .join('');
  const cleaned = withoutControls.replace(/[/\\:*?"<>|]/g, '_').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 180) : 'track';
}

export function buildContentDispositionAttachment(filename: string): string {
  const safeUtf8 = sanitizeArchiveFilename(filename);
  const asciiFallback =
    safeUtf8.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'") || 'download';
  const encoded = encodeURIComponent(safeUtf8).replace(
    /['()*!]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

async function writeChunk(stream: PassThrough, chunk: Buffer): Promise<void> {
  if (stream.destroyed) return;
  if (!stream.write(chunk)) {
    await new Promise<void>((resolve) => {
      const onDrain = () => {
        stream.off('close', onClose);
        resolve();
      };
      const onClose = () => {
        stream.off('drain', onDrain);
        resolve();
      };
      stream.once('drain', onDrain);
      stream.once('close', onClose);
    });
  }
}

/**
 * Zero-dependency streaming STORE (method 0) ZIP archive builder.
 * Streams audio files directly from disk with data descriptors and UTF-8 flags,
 * avoiding full-archive RAM buffering or CPU-heavy recompression of audio files.
 */
export function createStreamingZipArchive(entries: ZipFileEntry[]): Readable {
  if (entries.length === 0) {
    throw new ValidationError('Keine herunterladbaren Dateien vorhanden');
  }
  if (entries.length > MAX_ZIP_FILES) {
    throw new ValidationError(
      `Maximal ${String(MAX_ZIP_FILES)} Dateien pro ZIP-Download erlaubt`,
    );
  }

  let totalUncompressed = 0;
  for (const entry of entries) {
    totalUncompressed += entry.sizeBytes;
    if (totalUncompressed > MAX_ZIP_TOTAL_BYTES) {
      throw new ValidationError(
        'Gesamtgröße überschreitet das 4-GB-Limit für ZIP-Downloads',
      );
    }
  }

  const out = new PassThrough();

  void (async () => {
    try {
      const centralHeaders: Buffer[] = [];
      let offset = 0;

      for (const entry of entries) {
        if (out.destroyed) return;
        const nameBuf = Buffer.from(entry.archiveName, 'utf8');
        const { dosTime, dosDate } = toDosTimeDate(entry.mtime);
        const localHeaderOffset = offset;

        // Local File Header (30 bytes + filename)
        // Flag 0x0808 = bit 3 (data descriptor) + bit 11 (UTF-8 filename)
        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4); // version needed: 2.0
        localHeader.writeUInt16LE(0x0808, 6); // flags
        localHeader.writeUInt16LE(0, 8); // method: 0 (STORE)
        localHeader.writeUInt16LE(dosTime, 10);
        localHeader.writeUInt16LE(dosDate, 12);
        localHeader.writeUInt32LE(0, 14); // crc32 in data descriptor
        localHeader.writeUInt32LE(0, 18); // compressed size in data descriptor
        localHeader.writeUInt32LE(0, 22); // uncompressed size in data descriptor
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28); // extra length

        await writeChunk(out, localHeader);
        await writeChunk(out, nameBuf);
        offset += localHeader.length + nameBuf.length;

        let crc = 0;
        let actualSize = 0;
        const fileStream = fs.createReadStream(entry.filePath);
        for await (const rawChunk of fileStream) {
          if (out.destroyed) {
            fileStream.destroy();
            return;
          }
          const chunk = Buffer.isBuffer(rawChunk)
            ? rawChunk
            : Buffer.from(rawChunk as Uint8Array);
          crc = updateCrc32(crc, chunk);
          actualSize += chunk.length;
          await writeChunk(out, chunk);
        }
        offset += actualSize;

        // Data Descriptor (16 bytes with signature 0x08074b50)
        const descriptor = Buffer.alloc(16);
        descriptor.writeUInt32LE(0x08074b50, 0);
        descriptor.writeUInt32LE(crc >>> 0, 4);
        descriptor.writeUInt32LE(actualSize >>> 0, 8);
        descriptor.writeUInt32LE(actualSize >>> 0, 12);
        await writeChunk(out, descriptor);
        offset += descriptor.length;

        // Central Directory File Header (46 bytes + filename)
        const cdHeader = Buffer.alloc(46 + nameBuf.length);
        cdHeader.writeUInt32LE(0x02014b50, 0);
        cdHeader.writeUInt16LE(20, 4); // version made by
        cdHeader.writeUInt16LE(20, 6); // version needed
        cdHeader.writeUInt16LE(0x0808, 8); // flags
        cdHeader.writeUInt16LE(0, 10); // method: STORE
        cdHeader.writeUInt16LE(dosTime, 12);
        cdHeader.writeUInt16LE(dosDate, 14);
        cdHeader.writeUInt32LE(crc >>> 0, 16);
        cdHeader.writeUInt32LE(actualSize >>> 0, 20);
        cdHeader.writeUInt32LE(actualSize >>> 0, 24);
        cdHeader.writeUInt16LE(nameBuf.length, 28);
        cdHeader.writeUInt16LE(0, 30); // extra length
        cdHeader.writeUInt16LE(0, 32); // comment length
        cdHeader.writeUInt16LE(0, 34); // disk number start
        cdHeader.writeUInt16LE(0, 36); // internal attrs
        cdHeader.writeUInt32LE(0, 38); // external attrs
        cdHeader.writeUInt32LE(localHeaderOffset >>> 0, 42);
        nameBuf.copy(cdHeader, 46);
        centralHeaders.push(cdHeader);
      }

      const cdStartOffset = offset;
      let cdSize = 0;
      for (const cd of centralHeaders) {
        await writeChunk(out, cd);
        cdSize += cd.length;
      }

      // End of Central Directory Record (22 bytes)
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(0, 4); // disk number
      eocd.writeUInt16LE(0, 6); // disk with central dir
      eocd.writeUInt16LE(centralHeaders.length, 8);
      eocd.writeUInt16LE(centralHeaders.length, 10);
      eocd.writeUInt32LE(cdSize >>> 0, 12);
      eocd.writeUInt32LE(cdStartOffset >>> 0, 16);
      eocd.writeUInt16LE(0, 20); // comment length
      await writeChunk(out, eocd);
      out.end();
    } catch (err) {
      out.destroy(err instanceof Error ? err : new Error(String(err)));
    }
  })();

  return out;
}
