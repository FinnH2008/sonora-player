import { describe, expect, it } from 'vitest';
import {
  compare,
  DateTimeFormat,
  normalize,
  SafeTextDecoder,
} from '../src/engine/without-icu.js';

/** Der PC hat ICU. Der Ersatz muss auf dieselben Ergebnisse kommen. */
describe('Ersatz für ICU', () => {
  it('setzt Buchstaben zusammen und zerlegt sie', () => {
    for (const text of ['Björk', 'Bjo\u0308rk', 'Sigur Rós', 'ﬁn ½', '한국어', 'plain']) {
      for (const form of ['NFC', 'NFD', 'NFKC', 'NFKD'] as const) {
        expect(normalize(text, form)).toBe(text.normalize(form));
      }
    }
  });

  it('sortiert wie im Wörterbuch', () => {
    const names = ['Zebra', 'Ähre', 'apfel', 'Öl', 'ohne', 'Apfel', 'Straße', 'strasse', 'Bär'];
    expect([...names].sort(compare)).toEqual(
      [...names].sort((a, b) => a.localeCompare(b, 'de')),
    );
    expect(compare('gleich', 'gleich')).toBe(0);
  });

  it('kennt die Ortszeit samt Zeitumstellung', () => {
    const before = process.env.TZ;
    const options = {
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    } as const;
    for (const timeZone of ['Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'UTC']) {
      for (const at of ['2026-03-29T00:59:59Z', '2026-03-29T01:00:00Z', '2026-12-25T06:00:00Z']) {
        const read = (format: Pick<Intl.DateTimeFormat, 'formatToParts'> | DateTimeFormat) =>
          Object.fromEntries(
            format
              .formatToParts(new Date(at))
              .filter(({ type }) => type !== 'literal')
              .map(({ type, value }) => [type, Number(value)]),
          );
        expect(read(new DateTimeFormat('en-US', { timeZone }))).toEqual(
          read(new Intl.DateTimeFormat('en-US', { ...options, timeZone })),
        );
      }
    }
    expect(process.env.TZ).toBe(before);
    for (const timeZone of ['Mars/Basis', 'quatsch', '../etc/passwd']) {
      expect(() => new DateTimeFormat('en-US', { timeZone })).toThrow(RangeError);
    }
  });

  it('liest alte Kodierungen, ohne abzustürzen', () => {
    expect(new SafeTextDecoder('latin1').decode(new Uint8Array([228]))).toBe('ä');
    const strict = new SafeTextDecoder('utf-8', { fatal: true });
    expect(strict.decode(new Uint8Array([195, 164]))).toBe('ä');
    expect(() => strict.decode(new Uint8Array([228]))).toThrow(TypeError);
  });
});
