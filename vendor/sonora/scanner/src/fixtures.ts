import fs from 'node:fs';
import path from 'node:path';

export interface SyntheticAudioFixtureOptions {
  durationMs?: number;
  sampleRateHz?: number;
  channels?: number;
  frequencyHz?: number;
  chordFrequenciesHz?: number[];
  pulseBpm?: number;
  amplitudeScale?: number;
  title?: string;
  artists?: string[];
  albumArtist?: string;
  composer?: string;
  album?: string;
  trackNumber?: number;
  discNumber?: number;
  year?: number;
  genres?: string[];
  compilation?: boolean;
  mbTrackId?: string;
  mbArtistId?: string;
  mbAlbumId?: string;
  mbReleaseGroupId?: string;
  replaygainTrackGainDb?: number;
  replaygainTrackPeak?: number;
  replaygainAlbumGainDb?: number;
  replaygainAlbumPeak?: number;
  pictureBytes?: Uint8Array;
  pictureMimeType?: string;
  lyrics?: string | undefined;
}

function encodeSyncSafeInt(value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf[0] = (value >>> 21) & 0x7f;
  buf[1] = (value >>> 14) & 0x7f;
  buf[2] = (value >>> 7) & 0x7f;
  buf[3] = value & 0x7f;
  return buf;
}

function createId3TextFrame(frameId: string, text: string): Buffer {
  // Encoding 0x03 = UTF-8
  const payload = Buffer.concat([
    Buffer.from([0x03]),
    Buffer.from(text, 'utf8'),
  ]);
  const header = Buffer.alloc(10);
  header.write(frameId, 0, 4, 'ascii');
  header.writeUInt32BE(payload.length, 4);
  header.writeUInt16BE(0, 8);
  return Buffer.concat([header, payload]);
}

function createId3TxxxFrame(description: string, value: string): Buffer {
  // Encoding 0x03 = UTF-8, description + 0x00 + value
  const payload = Buffer.concat([
    Buffer.from([0x03]),
    Buffer.from(description, 'utf8'),
    Buffer.from([0x00]),
    Buffer.from(value, 'utf8'),
  ]);
  const header = Buffer.alloc(10);
  header.write('TXXX', 0, 4, 'ascii');
  header.writeUInt32BE(payload.length, 4);
  header.writeUInt16BE(0, 8);
  return Buffer.concat([header, payload]);
}

function createId3ApicFrame(
  pictureBytes: Uint8Array,
  mimeType = 'image/png',
): Buffer {
  // Encoding 0x00 (ISO-8859-1), mimeType + 0x00, pictureType 0x03 (front cover), description "" + 0x00, data
  const payload = Buffer.concat([
    Buffer.from([0x00]),
    Buffer.from(mimeType, 'ascii'),
    Buffer.from([0x00, 0x03, 0x00]),
    Buffer.from(pictureBytes),
  ]);
  const header = Buffer.alloc(10);
  header.write('APIC', 0, 4, 'ascii');
  header.writeUInt32BE(payload.length, 4);
  header.writeUInt16BE(0, 8);
  return Buffer.concat([header, payload]);
}

function buildId3v2TagBuffer(options: SyntheticAudioFixtureOptions): Buffer {
  const frames: Buffer[] = [];

  if (options.title) {
    frames.push(createId3TextFrame('TIT2', options.title));
  }
  if (options.artists && options.artists.length > 0) {
    frames.push(createId3TextFrame('TPE1', options.artists.join(' / ')));
  }
  if (options.albumArtist) {
    frames.push(createId3TextFrame('TPE2', options.albumArtist));
  }
  if (options.composer) {
    frames.push(createId3TextFrame('TCOM', options.composer));
  }
  if (options.album) {
    frames.push(createId3TextFrame('TALB', options.album));
  }
  if (options.trackNumber !== undefined) {
    frames.push(createId3TextFrame('TRCK', String(options.trackNumber)));
  }
  if (options.discNumber !== undefined) {
    frames.push(createId3TextFrame('TPOS', String(options.discNumber)));
  }
  if (options.year !== undefined) {
    frames.push(createId3TextFrame('TYER', String(options.year)));
  }
  if (options.genres && options.genres.length > 0) {
    frames.push(createId3TextFrame('TCON', options.genres.join(';')));
  }
  if (options.compilation) {
    frames.push(createId3TextFrame('TCMP', '1'));
  }
  if (options.mbTrackId) {
    frames.push(
      createId3TxxxFrame('MusicBrainz Release Track Id', options.mbTrackId),
    );
  }
  if (options.mbArtistId) {
    frames.push(
      createId3TxxxFrame('MusicBrainz Artist Id', options.mbArtistId),
    );
  }
  if (options.mbAlbumId) {
    frames.push(createId3TxxxFrame('MusicBrainz Album Id', options.mbAlbumId));
  }
  if (options.mbReleaseGroupId) {
    frames.push(
      createId3TxxxFrame(
        'MusicBrainz Release Group Id',
        options.mbReleaseGroupId,
      ),
    );
  }
  if (options.replaygainTrackGainDb !== undefined) {
    frames.push(
      createId3TxxxFrame(
        'REPLAYGAIN_TRACK_GAIN',
        `${options.replaygainTrackGainDb.toFixed(2)} dB`,
      ),
    );
  }
  if (options.replaygainTrackPeak !== undefined) {
    frames.push(
      createId3TxxxFrame(
        'REPLAYGAIN_TRACK_PEAK',
        options.replaygainTrackPeak.toFixed(6),
      ),
    );
  }
  if (options.replaygainAlbumGainDb !== undefined) {
    frames.push(
      createId3TxxxFrame(
        'REPLAYGAIN_ALBUM_GAIN',
        `${options.replaygainAlbumGainDb.toFixed(2)} dB`,
      ),
    );
  }
  if (options.replaygainAlbumPeak !== undefined) {
    frames.push(
      createId3TxxxFrame(
        'REPLAYGAIN_ALBUM_PEAK',
        options.replaygainAlbumPeak.toFixed(6),
      ),
    );
  }
  if (options.pictureBytes) {
    frames.push(
      createId3ApicFrame(options.pictureBytes, options.pictureMimeType),
    );
  }
  if (options.lyrics && options.lyrics.trim().length > 0) {
    frames.push(createId3TxxxFrame('LYRICS', options.lyrics));
  }

  const body = Buffer.concat(frames);
  const id3Header = Buffer.concat([
    Buffer.from('ID3', 'ascii'),
    Buffer.from([0x03, 0x00, 0x00]), // ID3v2.3.0
    encodeSyncSafeInt(body.length),
  ]);

  return Buffer.concat([id3Header, body]);
}

/**
 * Generates a valid 1x1 PNG image in memory for synthetic cover art testing.
 */
export function createSyntheticPngBuffer(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
}

/**
 * Generates a valid PCM 16-bit WAV audio buffer with an embedded ID3v2 tag chunk.
 * Contains synthesized sine wave samples (100% code-generated, zero copyrighted content).
 */
export function createSyntheticWavBuffer(
  options: SyntheticAudioFixtureOptions = {},
): Buffer {
  const durationMs = options.durationMs ?? 200;
  const sampleRateHz = options.sampleRateHz ?? 8000;
  const channels = options.channels ?? 1;
  const bitsPerSample = 16;
  const frequencyHz = options.frequencyHz ?? 440;
  const chordFreqs =
    options.chordFrequenciesHz && options.chordFrequenciesHz.length > 0
      ? options.chordFrequenciesHz
      : [frequencyHz];
  const amplitudeScale = Math.max(
    0.02,
    Math.min(0.95, options.amplitudeScale ?? 0.25),
  );
  const maxInt16 = 32767 * amplitudeScale;

  const numSamples = Math.max(
    1,
    Math.floor((sampleRateHz * durationMs) / 1000),
  );
  const bytesPerSample = bitsPerSample / 8;
  const dataSize = numSamples * channels * bytesPerSample;

  const pcmData = Buffer.alloc(dataSize);
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRateHz;
    let waveSum = 0;
    for (const freq of chordFreqs) {
      waveSum += Math.sin(2 * Math.PI * freq * t);
    }
    let normalizedWave = waveSum / chordFreqs.length;

    if (options.pulseBpm && options.pulseBpm > 0) {
      const beatPeriodSec = 60 / options.pulseBpm;
      const phaseInBeat = (t % beatPeriodSec) / beatPeriodSec;
      // Percussive exponential decay envelope per beat
      const env = 0.15 + 0.85 * Math.exp(-phaseInBeat * 6.5);
      normalizedWave *= env;
    }

    const sampleValue = Math.max(
      -32768,
      Math.min(32767, Math.round(normalizedWave * maxInt16)),
    );
    for (let ch = 0; ch < channels; ch++) {
      const offset = (i * channels + ch) * bytesPerSample;
      pcmData.writeInt16LE(sampleValue, offset);
    }
  }

  const fmtChunk = Buffer.alloc(24);
  fmtChunk.write('fmt ', 0, 4, 'ascii');
  fmtChunk.writeUInt32LE(16, 4); // PCM fmt chunk size
  fmtChunk.writeUInt16LE(1, 8); // AudioFormat 1 = PCM
  fmtChunk.writeUInt16LE(channels, 10);
  fmtChunk.writeUInt32LE(sampleRateHz, 12);
  fmtChunk.writeUInt32LE(sampleRateHz * channels * bytesPerSample, 16);
  fmtChunk.writeUInt16LE(channels * bytesPerSample, 20);
  fmtChunk.writeUInt16LE(bitsPerSample, 22);

  const dataHeader = Buffer.alloc(8);
  dataHeader.write('data', 0, 4, 'ascii');
  dataHeader.writeUInt32LE(dataSize, 4);

  const id3Payload = buildId3v2TagBuffer(options);
  const id3Padding =
    id3Payload.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0);
  const id3ChunkHeader = Buffer.alloc(8);
  id3ChunkHeader.write('id3 ', 0, 4, 'ascii');
  id3ChunkHeader.writeUInt32LE(id3Payload.length, 4);

  const riffBody = Buffer.concat([
    Buffer.from('WAVE', 'ascii'),
    fmtChunk,
    dataHeader,
    pcmData,
    id3ChunkHeader,
    id3Payload,
    id3Padding,
  ]);

  const riffHeader = Buffer.alloc(8);
  riffHeader.write('RIFF', 0, 4, 'ascii');
  riffHeader.writeUInt32LE(riffBody.length, 4);

  return Buffer.concat([riffHeader, riffBody]);
}

export function writeSyntheticAudioFile(
  filePath: string,
  options: SyntheticAudioFixtureOptions = {},
): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const wav = createSyntheticWavBuffer(options);
  fs.writeFileSync(filePath, wav);
}
