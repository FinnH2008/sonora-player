import { type FileHandle, open } from 'node:fs/promises';
import { Readable } from 'node:stream';

const READ_CHUNK_BYTES = 64 * 1024;

/**
 * Liest eine Datei, während ein anderer sie noch schreibt. So kann ffmpeg in
 * vollem Tempo fertig werden, auch wenn der Hörer nur langsam abholt.
 */
export class GrowingFileReader extends Readable {
  private handle: FileHandle | null = null;
  private position = 0;
  private written = 0;
  private complete = false;
  private isReading = false;
  private wantsData = false;

  constructor(private readonly filePath: string) {
    super({ highWaterMark: READ_CHUNK_BYTES * 2 });
  }

  /** So viele weitere Bytes liegen jetzt sicher in der Datei. */
  public grow(bytes: number): void {
    this.written += bytes;
    this.pump();
  }

  /** Es kommt nichts mehr dazu. */
  public finish(): void {
    this.complete = true;
    this.pump();
  }

  public override _construct(callback: (error?: Error | null) => void): void {
    open(this.filePath, 'r').then(
      (handle) => {
        this.handle = handle;
        callback();
      },
      (error: unknown) => {
        callback(error instanceof Error ? error : null);
      },
    );
  }

  public override _read(): void {
    this.wantsData = true;
    this.pump();
  }

  public override _destroy(
    error: Error | null,
    callback: (error?: Error | null) => void,
  ): void {
    const handle = this.handle;
    this.handle = null;
    if (!handle) {
      callback(error);
      return;
    }
    handle.close().then(
      () => {
        callback(error);
      },
      () => {
        callback(error);
      },
    );
  }

  private pump(): void {
    const handle = this.handle;
    if (!handle || !this.wantsData || this.isReading) return;
    const available = this.written - this.position;
    if (available <= 0) {
      if (this.complete) {
        this.wantsData = false;
        this.push(null);
      }
      return;
    }
    this.isReading = true;
    const length = Math.min(READ_CHUNK_BYTES, available);
    handle.read(Buffer.allocUnsafe(length), 0, length, this.position).then(
      ({ bytesRead, buffer }) => {
        this.isReading = false;
        if (this.destroyed) return;
        this.position += bytesRead;
        this.wantsData = false;
        this.push(buffer.subarray(0, bytesRead));
        this.pump();
      },
      (error: unknown) => {
        this.isReading = false;
        this.destroy(error instanceof Error ? error : undefined);
      },
    );
  }
}
