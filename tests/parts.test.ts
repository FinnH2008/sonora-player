import http from 'node:http';
import type { FastifyInstance } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { HomeNetwork, isOpenAtHome } from '../src/engine/home-network.js';
import { endingOf, isLossless, safeName } from '../src/engine/koffer/files.js';
import { candidateOrigins, neighbours } from '../src/engine/koffer/server.js';
import { playable } from '../src/engine/playable.js';
import { describeUpdate } from '../src/web/AppRows.js';

describe('playable', () => {
  it('verlangt Umwandlung, wo die WebView nicht weiterkommt', () => {
    expect(playable('/api/stream/a?format=raw')).toBe(
      '/api/stream/a?format=mp3&maxBitrate=320',
    );
    expect(playable('/api/stream/a')).toBe(
      '/api/stream/a?format=mp3&maxBitrate=320',
    );
  });

  it('lässt gewünschte Formate in Ruhe', () => {
    expect(playable('/api/stream/a?format=opus&maxBitrate=96')).toBe(
      '/api/stream/a?format=opus&maxBitrate=96',
    );
  });
});

describe('isOpenAtHome', () => {
  it('sperrt alles außer Party und Lautsprecher', () => {
    expect(isOpenAtHome('/dlna/stream/1.mp3')).toBe(true);
    expect(isOpenAtHome('/api/v1/tracks')).toBe(false);
    expect(isOpenAtHome('/dlna/../api/v1/tracks')).toBe(false);
    expect(isOpenAtHome('/dlna/%2e%2e/api/v1/tracks')).toBe(false);
  });
});

describe('describeUpdate', () => {
  const state = {
    status: 'idle',
    current: '0.3.0',
    version: null,
    progress: 0,
    problem: null,
    automatic: true,
  } as const;

  it('sagt, was gerade passiert', () => {
    expect(describeUpdate({ ...state, status: 'current' }).status).toBe(
      '0.3.0, aktuell',
    );
    expect(
      describeUpdate({
        ...state,
        status: 'loading',
        version: '0.4.0',
        progress: 0.426,
      }),
    ).toEqual({ label: 'Sonora 0.4.0 lädt', status: '43 %' });
    expect(
      describeUpdate({ ...state, status: 'ready', version: '0.4.0' }).label,
    ).toBe('Sonora 0.4.0 installieren');
  });
});

describe('HomeNetwork', () => {
  it('übersteht, dass Android bei verlorenem WLAN mehrfach Fehler meldet', async () => {
    const create = vi.spyOn(http, 'createServer');
    const app = {
      server: { address: () => ({ port: 0 }) },
      routing: () => undefined,
    } as unknown as FastifyInstance;
    const home = new HomeNetwork(app, () => ['127.0.0.1']);
    await home.open();
    const lost = create.mock.results[0]?.value as http.Server;
    const error = new Error('accept EINVAL');
    lost.emit('error', error);
    lost.emit('error', error);
    expect(lost.listening).toBe(false);

    await home.open();
    const next = create.mock.results[1]?.value as http.Server;
    expect(next.listening).toBe(true);
    home.close();
    create.mockRestore();
  });
});

describe('Koffer', () => {
  it('rät aus einer Eingabe die passenden Adressen', () => {
    expect(candidateOrigins('192.168.1.20')).toEqual([
      'http://192.168.1.20:3000',
      'http://192.168.1.20',
      'https://192.168.1.20',
    ]);
    expect(candidateOrigins('musik.example.de/')).toEqual([
      'https://musik.example.de',
      'http://musik.example.de',
    ]);
    // Wer https schreibt, landet nie auf der ungeschützten Adresse.
    expect(candidateOrigins('https://nas.local:8443/a')).toEqual([
      'https://nas.local:8443',
    ]);
    expect(candidateOrigins('ftp://nas')).toEqual([]);
  });

  it('sucht nur im eigenen Heimnetz', () => {
    const entry = { family: 'IPv4', internal: false } as const;
    const hosts = neighbours({
      wlan0: [{ ...entry, address: '192.168.7.5' }],
      mobil: [{ ...entry, address: '100.80.1.2' }],
    } as unknown as Parameters<typeof neighbours>[0]);
    expect(hosts).toHaveLength(254);
    expect(hosts[0]).toBe('192.168.7.1');
  });

  it('macht aus Titeln sichere Dateinamen', () => {
    expect(safeName('../../etc/passwd', 'x')).toBe('_.._etc_passwd');
    expect(safeName('AC/DC: Live?', 'x')).toBe('AC_DC_ Live_');
    expect(safeName('...', 'Titel')).toBe('Titel');
    expect(Buffer.byteLength(safeName('ä🎵'.repeat(90), 'x'))).toBeLessThan(121);
    expect(endingOf('A/b.FLAC', 'flac')).toBe('flac');
    expect(endingOf('A/b.fl/ac', 'vorbis')).toBe('ogg');
    expect(isLossless('aac', 'ALAC')).toBe(true);
    expect(isLossless('mp3', 'MPEG')).toBe(false);
  });
});
