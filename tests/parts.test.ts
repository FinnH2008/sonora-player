import { describe, expect, it } from 'vitest';
import { isOpenAtHome } from '../src/engine/home-network.js';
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
